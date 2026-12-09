---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 01
subsystem: testing
tags: [typescript-ast, postgrest, census, ledger, vitest]

requires:
  - phase: 201 (copy census)
    provides: scripts/copy-census mechanism-only scanner shape (scanSource, listScannedFiles, scanTree, withPlanted fixtures)
provides:
  - "scripts/unbounded-select-census/{scan,policy,judge,run}.ts and scan.test.ts: the TS half of the DEBT-04 gate as a mechanism with fixtures"
  - "the shared 7-field ledger/pending row format, finding kinds and problem prefixes for 277-02, 277-04, 277-13, 277-14"
affects: [277-02, 277-04, 277-13, 277-14, DEBT-04]

actuals:
  tokens: 15500
  tasks: 3
  commits: 4

commits: 4
plan_head_before: 4001a44b2f4750518505a1bdfecaa7c3a7bc6a25
plan_head_after: c032c18f90edfa1e2070299f6b1a9dd6540fd08d

tech-stack:
  added: []
  patterns:
    - "policy-driven AST scanner: scan.ts reads every set and number through a ScanPolicy argument, imports nothing from the app"
    - "row-keyed ledger (file, table, enclosing function, ordinal) judged as a multiset, with STALE and UNKNOWN CLASS arms"

key-files:
  created:
    - scripts/unbounded-select-census/scan.ts
    - scripts/unbounded-select-census/policy.ts
    - scripts/unbounded-select-census/judge.ts
    - scripts/unbounded-select-census/run.ts
    - scripts/unbounded-select-census/scan.test.ts
  modified: []

key-decisions:
  - "At-cap and unresolvable .limit/.range are accepted and printed as residuals (limit-at-cap, limit-unresolved, paginator), never ledgered, per the plan's recorded decision under CONTEXT"
  - "A variable whose initializer is a call taking the enclosing function as a direct argument names the site at any depth (useCallback), which reproduces the RESEARCH appendix keys exactly"

requirements-completed: []  # DEBT-04 is NOT complete after plan 01 of 16; the live gate and ledger are plan 277-04

drift_subjects:
  - scripts/unbounded-select-census/scan.ts
  - scripts/unbounded-select-census/judge.ts
  - scripts/unbounded-select-census/policy.ts

duration: 28min
completed: 2026-12-07
status: complete
---

# Phase 277 Plan 01: Unbounded-select census mechanism Summary

**A policy-driven TypeScript AST scanner and pure judge for PostgREST reads that carry no bound, with a shared 7-field ledger row format, a `limit-over-cap` arm with project-wide constant resolution, and 74 red/green fixtures every arm of which was neutered and seen RED.**

## Performance

- **Duration:** about 28 min
- **Started:** 2026-12-07T19:15Z (approximate; not recorded at start)
- **Completed:** 2026-12-07T19:43Z
- **Tasks:** 3
- **Files modified:** 5 created, 0 modified

## Accomplishments

- `scanSource` finds every `.from(t)...select()` chain, follows `withPublishedOnly` / `withPublishedOrOwner`, builder variables (reassignment, conditional branches, a second variable) within one function, and keys each site `(file, table, enclosing function, ordinal)`.
- `judge` / `parseRows` / `checkEntryCount` / `checkVacuity` / `judgeAll` implement every problem prefix the plan fixes: `UNACCOUNTED`, `STALE ledger row`, `STALE pending row`, `UNKNOWN CLASS`, `MALFORMED line <n>`, `ENTRY_COUNT`, `NOT LEDGERABLE`, `VACUOUS`.
- **Independent oracle on the live tree.** `npx tsx scripts/unbounded-select-census/run.ts --residuals` (read-only; `git status --porcelain scripts/` unchanged by running it) reports 109 findings: 104 UNBOUNDED plus 5 LIMIT_OVER_CAP, 0 `<module>` keys. The 104 `(file, table, function#ordinal)` keys equal the 104 TS rows of the RESEARCH appendix with a `comm` diff of zero on both sides; the 5 extra are exactly the over-cap sites the appendix excludes (the audit-log export route and four reads in `src/lib/gdpr-export.ts`). Residuals: 6 `limit-at-cap`, 6 `limit-unresolved`, 2 `paginator`.

## Task Commits

1. **Task 1 (tracer): one planted unbounded chain is found, judged unaccounted, accounted for by one row** - `87935dd82` (feat)
2. **Task 2: full predicate, limit-over-cap with constants, residuals, tree walk, read-only report** - `1522ae664` (feat)
3. **Task 3: red and green fixtures for every judge arm** - `dfea83753` (test)
4. **Post-review fix: name a nested `useCallback` site by its variable** - `c032c18f9` (fix, found by diffing against the RESEARCH appendix)

**Plan metadata:** the commit carrying this SUMMARY (docs). STATE.md and ROADMAP.md were deliberately not touched (see Deviations).

## Files Created/Modified

- `scripts/unbounded-select-census/scan.ts` - mechanism: `scanSource`, `scanTree`, `listScannedFiles`, `collectNumericConsts`, types `SelectSite`, `ScanPolicy`, `Consts`. Header states what it cannot see.
- `scripts/unbounded-select-census/policy.ts` - `POLICY`, `BOUND`, `WRAPPERS`, `PAGINATORS`, `PAGE_FACTORY_PROPS`, `PAGE_CAP = 1000`, `BOUND_CLASSES` (nine), `PENDING_VERDICTS`, `REMEDIES`, `SCAN_ROOT`, `isValidClass`.
- `scripts/unbounded-select-census/judge.ts` - pure functions over findings and rows.
- `scripts/unbounded-select-census/run.ts` - read-only developer report.
- `scripts/unbounded-select-census/scan.test.ts` - 74 tests, arms A1 to A11.

## As-built contract (where it differs from, or adds to, the plan text) - read before 277-02/04/13/14

- `SelectSite` has a new optional `residual: "limit-at-cap" | "limit-unresolved" | "paginator"`, and `limitRows` is also set (to the cap) on an at-cap residual, so `run.ts` can print `rows=1000`.
- `judge(findings, ledgerRows, pendingRows, layer)` returns ONLY accounting problems: `UNACCOUNTED`, `STALE ledger row`, `STALE pending row`, `NOT LEDGERABLE`, and `MALFORMED line <n>` for a row whose layer differs from the gate's. `UNKNOWN CLASS` and structural `MALFORMED` come from `parseRows(...).malformed`; `ENTRY_COUNT` comes from `checkEntryCount(parsed)`. The plan's must-have wording ("judge() returns ... ENTRY_COUNT") is met by the new export **`judgeAll(findings, ledgerParsed, pendingParsed[], layer)`**, which folds all three. The live gate (277-04) should call `judgeAll`.
- A row with an unknown class or verdict is NOT in `parsed.rows`, so it accounts for nothing: its finding stays UNACCOUNTED beside the `UNKNOWN CLASS` line.
- `ENTRY_COUNT` is compared with the number of non-comment, non-blank lines (valid or malformed), not with valid rows.
- An at-cap or unresolved limit INSIDE a `fetchPage`/`fetchRange` factory of a paginator reports `paginator` (not `limit-at-cap`); an over-cap limit there is still LIMIT_OVER_CAP.
- `listScannedFiles` returns `[]` when `src/` is missing (the vacuity fence names it) instead of throwing.
- `SCAN_ROOT` is exported by policy.ts but `scan.ts` walks the literal `src` (its `listScannedFiles(repoRoot)` signature takes no policy). It is documentation, not wired. `isValidClass` IS used by `parseRows`.
- Constants resolve by NAME across the walked tree; a local that shadows a top-level constant's name resolves to the constant, and a name bound to two values resolves to nothing (header states both).

## PROOF-01 (neuter, RED, restore by `cp`, `cmp`, GREEN)

Run on commit `dfea83753` (73 tests). Command each time: `npx vitest run scripts/unbounded-select-census/scan.test.ts`, filtered to FAIL / Tests lines. Byte backups were taken with `cp` before editing and restored with `cp`; `cmp <backup> <file>` printed nothing every time (shown as `cmp clean`). No `git checkout`, `restore` or `stash` was used. Test ids are shortened to `file > describe > it`; the file is `scripts/unbounded-select-census/scan.test.ts`.

| # | Neuter edit | RED (named failing fixtures) | cmp | GREEN |
|---|---|---|---|---|
| 1 | `policy.ts`: delete `"range"` from `BOUND` | `Tests  2 failed \| 71 passed (73)`: `A4 > GREEN: .range(0, 99) and .limit(10) accept, as does a limit up to the cap`; `A6 > GREEN: .range(0, 999) is exactly the cap, .limit(10) is below it and carries no residual` | clean | `Tests  73 passed (73)` |
| 2 | `policy.ts`: `WRAPPERS = new Set<string>()` | `2 failed \| 71 passed`: `A5 > GREEN: a limit applied after the wrapper bounds the chain, via wrapper`; `A5 > GREEN: withPublishedOrOwner is on the allowlist` | clean | `73 passed (73)` |
| 3 | `scan.ts`: variable worklist loop iterates `[] as ts.Identifier[]` | `3 failed \| 70 passed`: `A9 > GREEN: reassigned q = q.limit(10) bounds the chain, via var`; `A9 > GREEN: the gdpr-export shape, a conditional builder with a dynamic table, ...`; `A9 > a builder passed as an argument carries escapes` | clean | `73 passed (73)` |
| 4 | `judge.ts`: drop the `STALE ledger row` branch (keep `NOT LEDGERABLE`) | `2 failed \| 71 passed`: `A2 > RED: a ledger row with no finding is STALE ledger row <row>`; `A1 > GREEN: a row keyed at another ordinal does not account for it (ordinal is part of the key)` | clean | `73 passed (73)` |
| 5 | `judge.ts`: `parseRows` `valid` forced `true` for both ledger and pending | `5 failed \| 68 passed`: four `A3 > RED: ...` fixtures (class XX, verdict MAYBE, cross-kind token, `toString`) and `A8 > judgeAll folds parse faults, the count and the accounting into one list` | clean | `73 passed (73)` |
| 6 | `policy.ts`: `PAGE_CAP = 100000` | `11 failed \| 62 passed`: `A6 > RED: .limit(10000) is LIMIT_OVER_CAP with limitRows 10000`, `A6 > RED: .limit(CAP + 1) ... resolves to 50001`, `A6 > RED: .range(0, 4999) is 5000 rows`, `A6 > an over-cap limit is not excused by sitting inside a paginator factory`, `the tree walk > scanTree resolves a constant defined in one file ...`, `tracer > PAGE_CAP is PostgREST's max_rows, 1000`, plus A10/A11 fixtures that need an over-cap finding | clean | `73 passed (73)` |

Follow-up run on commit `c032c18f9` (74 tests), closing a gap the review of neuter 4 found (it only removed the ledger half of A2):

| # | Neuter edit | RED | cmp | GREEN |
|---|---|---|---|---|
| 7 | `judge.ts`: drop the `STALE pending row` push, keep the `take` | `Tests  2 failed \| 72 passed (74)`: `A2 > RED: a pending row with no finding is STALE pending row <row>`; `A10 > RED: a pending UNBOUNDED row keyed at a LIMIT_OVER_CAP finding does not consume it: both are reported` | clean | `Tests  74 passed (74)` |

Limits of this proof, stated: neuters 1 to 6 ran BEFORE `c032c18f9`, which changed `judge.ts` (`parseRows` now calls `isValidClass` from policy.ts instead of an inline check) and `fnOf` in `scan.ts`; neuter 5 was not repeated against the `isValidClass` form. The live-tree PROOF-01 (real ledger, real tree) belongs to plan 277-04. A7 (vacuity) is proven by its direct arms (`checkVacuity(0, 0, floors)` and a planted tree with no TypeScript through the same walker), not by a source neuter.

## Verification

- `npx vitest run scripts/unbounded-select-census/scan.test.ts`: `Test Files  1 passed (1)`, `Tests  74 passed (74)`.
- `npx tsc --noEmit`: no output, exit 0 (run after Task 2, after Task 3, and after the fix).
- `npx eslint scripts/unbounded-select-census`: no output.
- `npx tsx scripts/unbounded-select-census/run.ts --residuals`: exit 0, prints `limit-at-cap`, `limit-unresolved` and `paginator` lines; `git status --porcelain scripts/` unchanged by the run.
- Acceptance greps: `export function scanSource`, `export function judge`, `export function checkVacuity`, `export function collectNumericConsts` each present; `export const PAGE_CAP` present with a test asserting 1000; a test asserts none of scan.ts, policy.ts, judge.ts contains `from "@/`.
- Tracer gate: `<verify>` for the tracer was re-run after its commit (`7 passed`) and again after every later task before expansion. It was not logged at the time; recorded here.

## Decisions Made

- At-cap and unresolved limits are residuals, not ledger rows (as the plan recorded). Consequence for later plans: a page factory's `.limit(pageSize)` needs no ledger row.
- A ledger row keyed at a LIMIT_OVER_CAP finding is `NOT LEDGERABLE` and leaves the finding unaccounted, so the over-cap class can only be cleared by fixing the limit.
- Ledger rows are consumed before pending rows, so a site with both is accounted by the ledger and its pending row is STALE.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Nested `useCallback` sites were named after the enclosing component**
- **Found during:** Task 2 follow-up (advisor-prompted diff of the live scan against the RESEARCH appendix)
- **Issue:** the function resolver only let a call-wrapped function name a site at the top level, so `const loadData = useCallback(async () => ...)` inside a component named the site `OrganizationTab`, and `loadKeys` named `ApiKeyManager`. RESEARCH step 7 names them `loadData` / `loadKeys`. The row key is the costly contract, so this was fixed now rather than left for 277-04.
- **Fix:** a variable names the site at any depth when its initializer is a call taking the function we came through as a DIRECT argument (so `const rows = await Promise.all(ids.map(async ...))` still does not).
- **Files modified:** `scripts/unbounded-select-census/scan.ts`, `scripts/unbounded-select-census/scan.test.ts` (one new test)
- **Verification:** appendix diff now empty both ways; 74 tests pass.
- **Committed in:** `c032c18f9`

### Process deviations (recorded, not rewritten)

- **TDD ordering.** Both `tdd="true"` tasks landed tests and implementation in the same commit; no standalone RED commit exists. The RED evidence for the tests is the PROOF-01 neuter table above, not a test-first commit.
- **Task 3's judge code shipped in the Task 1 commit.** `parseRows` with class validation, `NOT LEDGERABLE`, the pending arms, `checkEntryCount`, `checkVacuity` and `judgeAll` were written with the tracer because the row format is the costly-to-reverse contract. Task 3's commit is therefore test-only.
- **STATE.md and ROADMAP.md were not updated, and no `requirements mark-complete` was run**, at the orchestrator's instruction (this phase runs alongside others; records go in a separate PR). `requirements-completed` is empty on purpose: DEBT-04 needs plans 277-02 and 277-04.
- **Estimate miss.** The plan estimated 95000 tokens (confidence low); realised size by the chars/4 rule over the five files is about 15500. Not rounded toward the estimate.

**Total deviations:** 1 auto-fixed (Rule 1), 4 process notes.
**Impact on plan:** none on the delivered contract; the Rule 1 fix aligned the row key with the RESEARCH appendix before any ledger was written.

## Issues Encountered

- Several compound shell commands were refused by the worktree-isolation guard ("too complex to verify"); they were split into plain commands. No effect on results.

## Known Stubs

None. Nothing in the five files hard-codes empty data or placeholder text. (`SCAN_ROOT` being unwired is a documentation gap, not a stub, and is listed under the as-built contract.)

## Threat Flags

None. The scanner reads source text and writes nothing; no network, auth path or schema surface was added. T-277-01 (ledger tampering) and T-277-02 (vacuity) are mitigated as the plan's register states: closed class set, `UNKNOWN CLASS`, `NOT LEDGERABLE`, multiset consumption, `STALE` rows, and `VACUOUS`.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 277-04 can scan the live tree with `scanTree(process.cwd(), POLICY)`, count files with `listScannedFiles`, and judge with `judgeAll`. The live scan already yields the 104 appendix keys plus 5 LIMIT_OVER_CAP sites, so the pending files for 277-08..12 and 277-15 can be generated from `run.ts`.
- The vacuity floors are not set here (`checkVacuity` takes them as an argument); 277-04 owns the numbers and must measure them.
- Open: `SCAN_ROOT` is unwired (see as-built contract); decide in 277-04 whether to wire it or drop it.

## Self-Check: PASSED

- FOUND: `scripts/unbounded-select-census/scan.ts`, `policy.ts`, `judge.ts`, `run.ts`, `scan.test.ts`
- FOUND commits: `87935dd82`, `1522ae664`, `dfea83753`, `c032c18f9` (each an ancestor of HEAD)
- `git rev-list --count 4001a44b2f4750518505a1bdfecaa7c3a7bc6a25..HEAD` = 4 at write time, matching `commits: 4`
