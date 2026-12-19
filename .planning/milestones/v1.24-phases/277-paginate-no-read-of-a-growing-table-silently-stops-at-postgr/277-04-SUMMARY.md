---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 04
subsystem: testing
tags: [debt-04, postgrest-max-rows, census, ledger, vitest]
requires:
  - phase: 277-01
    provides: scripts/unbounded-select-census scanner, judge, policy (scanTree, listScannedFiles, judgeAll, checkVacuity)
provides:
  - "src/__tests__/unbounded-select-census.test.ts: live-tree TS gate (scan, judge, vacuity fence, residual report)"
  - "scripts/unbounded-select-census/ledger-ts.txt: 84 itemised bounded-by-construction src/ rows, ENTRY_COUNT 84"
  - "scripts/unbounded-select-census/pending/277-08, 277-09, 277-10, 277-11, 277-12, 277-15: 25 transitional TS defect rows"
affects: [277-08, 277-09, 277-10, 277-11, 277-12, 277-13, 277-15, DEBT-04]
tech-stack:
  added: []
  patterns: ["live gate calls judgeAll(findings, ledger, pending.map(tsOnly), 'ts')", "absent pending/ directory reads as zero rows"]
key-files:
  created:
    - src/__tests__/unbounded-select-census.test.ts
    - scripts/unbounded-select-census/ledger-ts.txt
    - scripts/unbounded-select-census/pending/277-08.txt
    - scripts/unbounded-select-census/pending/277-09.txt
    - scripts/unbounded-select-census/pending/277-10.txt
    - scripts/unbounded-select-census/pending/277-11.txt
    - scripts/unbounded-select-census/pending/277-12.txt
    - scripts/unbounded-select-census/pending/277-15.txt
  modified: []
key-decisions:
  - "Python pending rows (277-05..07) are parsed for format and filtered out before the TS judge, because judge() reports a row of the other layer as MALFORMED"
  - "Vacuity floors are 90% of the measured values rounded down: 691 files, 351 candidates"
  - "SCAN_ROOT in policy.ts is left unwired (scan.ts walks the literal src); not this plan's file"
status: complete
estimate:
  tokens: 88000
  tasks: 2
actuals:
  tokens: 7350   # chars/4 over the 8 files created (29412 chars)
  tasks: 2
  commits: 2
plan_head_before: 1070ad0e3cda36eafb13cff975af921422713a18
plan_head_after: 684208cf14a611762ac081f009e4c086710e9def
requirements-completed: []  # DEBT-04 stays open: plans 277-05..15 fix the pending defects
completed: 2026-12-07
---

# Phase 277 Plan 04: Live src/ census gate Summary

**The TS half of the DEBT-04 gate runs on the live tree: 109 findings are fully accounted for by 84 reviewed ledger rows and 25 pending defect rows pinned to their owning plans, and the gate was seen RED on every arm and GREEN after each byte-identical restore.**

## What was built

- `src/__tests__/unbounded-select-census.test.ts` (`// @vitest-environment node`, imports only `scripts/unbounded-select-census/{scan,policy,judge}`, never `@/`). Two tests: the accounting test (`judgeAll` over the live scan, the ledger and every `pending/*.txt`) and `the scan saw the tree` (`checkVacuity` floors, three anchor files in the walked set, and a printed residual line).
- `scripts/unbounded-select-census/ledger-ts.txt`: dated header (2026-12-07, HEAD `1070ad0e3`), the nine class meanings with `PS` defined as bounded by human usage and refused for a time-driven writer, scope, omissions with reasons, the `.rpc()` residual named as unmeasured (14 names upper bound), the limit residual, the `allocator/scenario/commit` verdict with its evidence, `ENTRY_COUNT: 84`, then 84 rows.
- Six pending files with the plan's header, 25 rows in all (20 UNBOUNDED, 5 LIMIT_OVER_CAP): 277-08 (4), 277-09 (3), 277-10 (5), 277-11 (8), 277-12 (2), 277-15 (3).

## Measured census (HEAD `1070ad0e3`)

Printed by the live test (`--reporter=verbose`):

```
unbounded-select-census: files=768 candidates=390 findings=109 ledgerRows=84 pendingRows=25
unbounded-select-census residual (accepted, not gated): limit-at-cap=6 limit-unresolved=6 paginator=2
```

| Quantity | Measured | RESEARCH |
|---|---|---|
| files scanned | 768 | 768 |
| select candidates | 390 | 390 chains |
| findings | 109 (104 UNBOUNDED + 5 LIMIT_OVER_CAP) | 104 unbounded + 5 limit-over-cap |
| ledger rows | 84 | 104 - 20 defects |
| pending rows | 25 (20 UNBOUNDED + 5 LIMIT_OVER_CAP) | 20 TS chain defects + 5 |
| vacuity floors | files 691, candidates 351 | |

Every live finding was in the RESEARCH appendix or the plan's pending table: no census delta. The 20 UNBOUNDED pending rows are the appendix rows DEF-T1 (9), DEF-T2 (4), DEF-T3 (7). Five of the six named candidates are pending rows (`sync-funding`, `reconcile-strategies`, `cleanup-ack-tokens`, the marketing AUM sum in 277-08; the `queries.ts` discovery aggregates in 277-09 and 277-15). `allocator/scenario/commit` is recorded in the ledger header as closed at HEAD with its evidence (no `.from(` chain, reads through `fetchLatestHoldingsPerKey`, `.limit(HOLDINGS_ROW_CAP)` plus a `>=` fail-loud check, first commit `a953d5b5b` confirmed with `git log --reverse -S`).

## The `[ASSUMED]` rows (T-277-07): what was read, and the bound now written

| Row | Source read | Bound written in the note | Holds? |
|---|---|---|---|
| `admin/match/eval/route.ts` profiles and strategies | `analytics-service/services/match_eval.py:377` `"missed": missed[:50]` | id lists come from the eval's `missed` rows, capped at 50; both read by primary key | Yes |
| `lib/queries.ts` `getDecks` decks (REF) | `baseline.sql`: `decks_read ... USING (true)` is the only policy on `decks`; `decks_slug_key` is unique; no file under `src/` or `supabase/migrations` writes `decks` | rows arrive only through the service role: founder-curated | Yes (the GRANTs allow INSERT, but RLS has no INSERT policy, so a user write is refused) |
| `admin/partner-import/route.ts` profiles by email | `MAX_IMPORT_ROWS = 500`; `baseline.sql`: `profiles.email` has NO unique index, but `handle_new_user` and `sync_profile_email_from_auth` derive it from `auth.users.email` | at most 500 listed emails, one profile per email; reaching 1000 would need on average two profiles per listed email | Yes in practice; the "unique" in RESEARCH was wrong at the schema level and the note says so |
| `admin/usage/page.tsx` profiles | `lib/admin/usage-metrics.ts` `sessionHeatmap`: a HogQL query grouped by (distinct_id, day) with NO `LIMIT` | id list = distinct_ids of that PostHog read; bounded only by PostHog's own default row limit, which this repo does not pin | Not pinned in-repo (see Open items) |

Two other notes were checked against source because the appendix left the bound implicit: `getPortfolioAlerts` and the `getMyAllocationDashboard` alerts read are `UIS` through `portfolio_alerts_dedup_unacked` (excludes `rebalance_drift`) plus `portfolio_alerts_rebalance_drift_weekly`; the weekly rebalance_drift stream is time-driven with no retention, so the note states it needs about 1000 unacknowledged weeks (the generator fires one strategy per compute). The `UIS` index names and the composite primary keys named in notes were confirmed present in `baseline.sql`. The remaining `PS`, `IN`, `UK`, `MUT` notes follow the RESEARCH appendix classes; they were not each re-derived from source.

## PROOF-01 on the real tree (neuter, RED, restore by `cp`, `cmp`, GREEN)

Command each time: `npx vitest run src/__tests__/unbounded-select-census.test.ts`, filtered with `grep -a` to the problem lines. Byte backups with `cp` into a private `bak277-04/` scratch directory before editing; `cmp <backup> <file>` printed nothing (`cmp exit 0`) every time; no `git checkout`, `restore` or `stash`. The pending file `277-12.txt` was backed up late (I appended to it before copying), so its backup was produced with `git show HEAD:<path>` into the scratch directory and restored from that copy; the file had no other uncommitted change. After all ten, `git status --porcelain` printed nothing. GREEN is `Tests  2 passed (2)`.

1. **A1, delete one real ledger row** (`src/lib/venue-identity.ts` `api_keys` `readLiveSameLoginKeys#1`; `ENTRY_COUNT` lowered to 83 in the same edit to isolate the arm).
   RED: `Tests  1 failed | 1 passed (2)`: `UNACCOUNTED src/lib/venue-identity.ts:145 api_keys readLiveSameLoginKeys#1 UNBOUNDED — remedies: (1) COUNT with `head: true`; (2) `.range()` or keyset pagination that reads every page; (3) an explicit `.limit(N)` that detects reaching its cap`. Restore + `cmp` exit 0. GREEN `Tests  2 passed (2)`.
2. **A2, append a row for a function that does not exist** (`venue-identity.ts` `api_keys` `no_such_function`; `ENTRY_COUNT` raised to 85).
   RED: `STALE ledger row src/lib/venue-identity.ts api_keys no_such_function#1 PS (line 150)`. Restore + `cmp` exit 0. GREEN `2 passed`.
3. **A3, change one row's class to `ZZ`** (the same `readLiveSameLoginKeys` row).
   RED: `UNKNOWN CLASS ZZ (line 149): src/lib/venue-identity.ts api_keys readLiveSameLoginKeys#1` and `UNACCOUNTED src/lib/venue-identity.ts:145 api_keys readLiveSameLoginKeys#1 UNBOUNDED — remedies: ...` (an unknown class excuses nothing). Restore + `cmp` exit 0. GREEN `2 passed`.
4. **A4, delete `"range"` from `BOUND` in `policy.ts`.**
   RED: `Tests  1 failed | 1 passed (2)`, five `UNACCOUNTED ... UNBOUNDED` lines: `src/app/(dashboard)/compare/lib/holding-compare-adapter.ts:663 allocator_holdings fetchHoldingCompareItem#1`, `src/app/api/admin/compute-jobs/route.ts:100 compute_jobs_admin GET#2`, `src/app/api/portfolio-alerts/route.ts:42 portfolio_alerts GET#1`, `src/lib/discovery/shared-account-partners.ts:162 strategies getSharedAccountPartners#1`, `src/lib/portfolio-exposure.ts:325 allocator_holdings fetchHoldings#1`. Restore + `cmp` exit 0. GREEN `2 passed`.
5. **A5, empty `WRAPPERS` in `policy.ts`** (`new Set<string>()`).
   RED: two lines: `UNACCOUNTED src/app/api/strategies/browse/route.ts:179 strategies GET#1 UNBOUNDED` and `UNACCOUNTED src/lib/discovery/shared-account-partners.ts:162 strategies getSharedAccountPartners#1 UNBOUNDED`. The plan also expected the factsheet reads to turn RED; they do not (see Deviations). Restore + `cmp` exit 0. GREEN `2 passed`; `git status --porcelain scripts/unbounded-select-census/policy.ts` printed nothing.
6. **A6, delete the audit-log export row from `pending/277-10.txt`.**
   RED: `UNACCOUNTED src/app/api/me/audit-log/export/route.ts:92 audit_log GET#1 LIMIT_OVER_CAP — remedies: ...`. The message names the kind but not the resolved `10000` (see Deviations). Restore + `cmp` exit 0. GREEN `2 passed`.
7. **A7, point the walk at an empty directory** (`listScannedFiles` and `scanTree` given an empty scratch directory in `beforeAll`; the ledger is still read from the repo).
   RED: `Tests  2 failed (2)`: `VACUOUS scanned 0 files, floor 691` and `VACUOUS found 0 select candidates, floor 351`, and the anchor assertion `... must be in the walked set` fails. Restore of the test file + `cmp` exit 0. GREEN `2 passed`.
8. **A8, remove one TAB from a ledger row** (`readLiveSameLoginKeys`, `1<TAB>PS` became `1PS`).
   RED: `MALFORMED line 149: expected exactly 7 TAB-separated fields, found 6` and `UNACCOUNTED src/lib/venue-identity.ts:145 api_keys readLiveSameLoginKeys#1 UNBOUNDED — remedies: ...`. Restore + `cmp` exit 0. GREEN `2 passed`.
9. **A8b, set `ENTRY_COUNT` one higher** (85 over 84 rows).
   RED: `ENTRY_COUNT 85 != 84 rows`. Restore + `cmp` exit 0. GREEN `2 passed`.
10. **A10, append a pending row for a non-existent site** (`pending/277-12.txt`, `venue-identity.ts` `api_keys` `no_such_site#1 UNBOUNDED`).
    RED: `STALE pending row src/lib/venue-identity.ts api_keys no_such_site#1 UNBOUNDED (line 4)`. Restore from the `git show` copy + `cmp` exit 0. GREEN `2 passed`.

Final run of the plan's verify command: `npx vitest run src/__tests__/unbounded-select-census.test.ts scripts/unbounded-select-census` -> `Test Files  2 passed (2)`, `Tests  76 passed (76)` (74 fixture tests untouched, plus the 2 live tests). `npx tsc --noEmit` and `npx eslint src/__tests__/unbounded-select-census.test.ts scripts/unbounded-select-census`: no output, exit 0. Tracer gate: the Task 1 `<verify>` passed (`1 passed`) before Task 2 expanded it.

## Deviations from Plan

**1. [Process] PROOF-01 arms A1 and A2 move `ENTRY_COUNT` in the same edit**
- Deleting or appending a row alone would also trip `ENTRY_COUNT` and hide whether `UNACCOUNTED` or `STALE ledger row` fires by itself, so the count moves with it (the 277-02 precedent). A8b covers the count arm on its own.

**2. [Plan expectation not met, recorded] A5 names only two chains, not the factsheet reads**
- With `WRAPPERS` emptied, the RED names `strategies/browse` and `shared-account-partners` only. The factsheet reads that the plan expected are not flagged, so no `PROOF-01` claim is made about them. The arm is still proven to bite, on two real chains.

**3. [Plan expectation not met, recorded] A6's message has no resolved row count**
- The plan expected `UNACCOUNTED ... LIMIT_OVER_CAP with rows 10000`. The 277-01 `judge` prints `file:line table function#ordinal LIMIT_OVER_CAP` and the remedies, not `limitRows`. The Python gate does print it. A one-line change in `judge.ts` would add it; that file belongs to plan 277-01, so it was not touched here.

**4. [Process] A7 neuters the walk root rather than the floor**
- The empty-directory form, which the plan allows as an alternative to raising the floor.

**5. [Process] The pending-reader filters Python rows**
- `judge` reports a row whose layer differs from the gate as `MALFORMED`, so `tsOnly` strips `py` rows from every parsed pending file before `judgeAll`. Python pending files still go through `parseRows`, so a malformed row in one is reported here too.

**6. [Process] TDD ordering**
- The two `tdd="true"` tasks landed tests and data together (the gate is a test over data). RED evidence is the PROOF-01 table above, not a test-first commit. The first live run was green with no iteration on the ledger, because the keys were pre-mapped from the 277-01 run output.

**7. [Process] STATE.md and ROADMAP.md untouched, no `requirements mark-complete`** (orchestrator instruction). Commit trailers: none, per the project rule.

**Total deviations:** 0 auto-fixed code defects, 7 process or expectation notes. **Impact:** none on the delivered contract.

## Open items

- `admin/usage/page.tsx` profiles is ledgered `IN`, but its list is the row set of a HogQL query with no `LIMIT`; the bound is PostHog's own default row limit, which was not read from this repo. If PostHog's limit were raised or removed, the list could pass 1000 ids. It is not a PostgREST truncation today (list is capped upstream, read is by primary key). A reviewer who wants it pinned should add an explicit `LIMIT` to `sessionHeatmap`'s query; I did not touch that source.
- `profiles.email` has no unique index; the partner-import bound rests on the 500-row import cap and the auth-derived email, as the row note states.
- `SCAN_ROOT` in `policy.ts` is still unwired (277-01's open question): documentation only. Left as is.
- The `judge` UNACCOUNTED message does not print `limitRows` (see Deviation 3).
- Owners delete their own pending file when fixed; plan 277-13 deletes the TS pending reader in this test (`readPending`, `tsOnly`) once all six files are gone.

## Known Stubs

None. The six pending files are intentional, transitional defect carriers with owners named in their headers, not stubs.

## Threat Flags

None. The plan adds a test and tracked text files; no endpoint, auth path or schema surface. T-277-07 (ledger rows marked `[ASSUMED]`) is mitigated by the table above, T-277-08 (pending files) by the owner headers, STALE arms (A10) and the deletion of the reader by 277-13.

## Self-Check: PASSED

- FOUND: `src/__tests__/unbounded-select-census.test.ts`, `scripts/unbounded-select-census/ledger-ts.txt`, `scripts/unbounded-select-census/pending/277-08.txt`, `277-09.txt`, `277-10.txt`, `277-11.txt`, `277-12.txt`, `277-15.txt`
- FOUND commits `7cca32f1b` and `684208cf1` (ancestors of HEAD)
- `git rev-list --count 1070ad0e3cda36eafb13cff975af921422713a18..HEAD` = 2 at write time (code commits; the commit carrying this SUMMARY follows), matching `commits: 2`
- STATE.md and ROADMAP.md untouched; `git status --porcelain` clean before this file was written
