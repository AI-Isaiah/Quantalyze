---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
plan: 04
subsystem: allocations-ui
tags: [copy, holdings, csv-envelope, proof-01]
requires: []
provides:
  - HoldingsTableProps.hasConnectedKeys (default false) and the StrategyRowsTable connected-key arm
  - singular/plural row noun in the CSV envelope per-rule summary
affects:
  - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.tsx
key-files:
  modified:
    - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
    - src/app/(dashboard)/allocations/components/HoldingsTable.strategy-rows.test.tsx
    - src/app/(dashboard)/allocations/AllocationsTabs.connect-key-predicate.test.tsx
    - src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.tsx
    - src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.test.tsx
decisions:
  - "COPY-05 keeps the parentheses for N > 1; only the noun changes (inline ternary, plural() stays module-private)"
status: complete
commits: 2
plan_head_before: 9066b397d90de34ea8e7e96dac5f6fa0ecbe6e4a
plan_head_after: 1f938a7f5e292b79ed7a30a821ece1b6fd82c01b
actuals:
  tasks: 2
  commits: 2
---

# Phase 282 Plan 04: Holdings connected-key copy and CSV row noun Summary

An allocator with a connected key and no linked strategy now reads "No strategies linked yet." with a "Manage exchanges →" link on the Holdings Strategies table, and the CSV envelope summary reads "(1 row)" for one real row.

`commits: 2` is measured before this SUMMARY's own commit (two production commits, `955d7537e` and `1f938a7f5`).

## What changed

**Task 1 (tracer, COPY-02), commit 955d7537e.** `HoldingsTable` takes `hasConnectedKeys?: boolean` (default `false`) and forwards it to `StrategyRowsTable`. The empty arms are now, first match wins: read failed (degraded notice), any row (the table), `hasAnyStrategies`, `hasConnectedKeys` (new), connect prompt (strings byte-identical). `HoldingsTabPanel` forwards `props.hasConnectedKeys ?? false`; `AllocationsTabs` already spreads `{...props}`, so the server flag from `src/lib/queries.ts` reaches the table with no second derivation.

**Task 2 (COPY-05), commit 1f938a7f5.** The per-rule summary hoists `n = list.filter(isRealRow).length` and renders ` (${n} ${n === 1 ? "row" : "rows"})` when `n > 0`, nothing otherwise. Four `(1 rows)` pins flipped to `(1 row)` with `not.toContain("(1 rows)")` companions. The pseudo-row-only arm already existed ("a constant-returns rejection reads as a file-level failure"); its regex was widened from `rows` to `rows?`.

## Verification

- `HoldingsTable.strategy-rows`, `HoldingsTable.degraded-strategies-read`, `AllocationsTabs.connect-key-predicate`, `copy-census`: 4 files, 74 tests passed.
- `CsvValidationEnvelope.test` and `.producer-parity.test`: 2 files, 52 tests passed.
- `HoldingsTabPanel` suites: 11 files, 128 tests passed.
- `npx tsc --noEmit`: 0 `error TS` lines.
- Acceptance greps: `No strategies linked yet.` in HoldingsTable = 1; `hasConnectedKeys` in HoldingsTable = 6; forward in HoldingsTabPanel = 2; connect prompt string = 1; `(1 row)` in envelope test = 4; `(2 rows` = 1; `length} rows)` in envelope = 0.

## PROOF-01 records

Backups were taken with `cp` to the session scratchpad; restores were `cp` back then `cmp` (no output means identical, `CMP_OK` printed).

**Task 1 pre-fix RED (new tests against HEAD code):**
```
 × ARM 4 — no strategies, a connected key: says none is linked yet (COPY-02) 8ms
 × Arm A, an eligible key: says no strategy is linked yet, never the connect prompt 5005ms
TestingLibraryElementError: Unable to find an element with the text: No strategies linked yet.
 Test Files  2 failed (2)   Tests  2 failed | 44 passed (46)
```
(The Holdings matrix Arm B, connect prompt kept, was already true at HEAD and stayed GREEN throughout, as it is the byte-identical-without-a-key pin.)

**GREEN after Step 2:** `Test Files 4 passed (4)  Tests 74 passed (74)`.

**Neuter 1, HoldingsTable gate.** Edit: `sed -i '' 's/) : hasConnectedKeys ? (/) : false ? (/'` on `HoldingsTable.tsx`. Command: `npx vitest run <strategy-rows.test> <connect-key-predicate.test>`.
```
 × ARM 4 — no strategies, a connected key: says none is linked yet (COPY-02) 6ms
 × Arm A, an eligible key: says no strategy is linked yet, never the connect prompt 5006ms
 Test Files  2 failed (2)   Tests  2 failed | 44 passed (46)
```
Restore: `cp .../HoldingsTable.tsx.bak HoldingsTable.tsx; cmp ...` printed `CMP_OK`. GREEN: `Test Files 2 passed (2)  Tests 46 passed (46)`.

**Neuter 2, dropped forward in HoldingsTabPanel.** Edit: deleted the first `hasConnectedKeys={props.hasConnectedKeys ?? false}` line (the `strategyRows` call; the `OptimizerPanel` one at line 901 kept). Same command.
```
 × Arm A, an eligible key: says no strategy is linked yet, never the connect prompt 5007ms
 Test Files  1 failed | 1 passed (2)   Tests  1 failed | 45 passed (46)
```
Only the matrix arm goes RED, which is the point: the table-level ARM 4 test cannot see a dropped forward. Restore: `cp` back, `cmp` printed `CMP_OK`. GREEN: `Test Files 2 passed (2)  Tests 46 passed (46)`.

**Task 2 pre-fix RED (flipped pins against HEAD code):**
```
 × POSITIVE COUNTERPART: a real-row failure keeps its row count and pointer 7ms
 × coerce_dtype('...') resolves the coerce_dtype label in every slot 2ms
 × a genuinely unknown PANDERA rule keeps the UI-SPEC fallback in cause line and summary 2ms
 × a bespoke rule beside a labelled rule names each by its own words in the multi-rule line 3ms
 Test Files  1 failed | 1 passed (2)   Tests  4 failed | 48 passed (52)
```
**GREEN after Step 2:** `Test Files 2 passed (2)  Tests 52 passed (52)`.

**Neuter 3, literal "rows" for every N.** Edit: `sed -i '' 's/\${n === 1 ? "row" : "rows"}/rows/'` (line 330 became `{n > 0 ? \` (${n} rows)\` : ""}`). Command: `npx vitest run <CsvValidationEnvelope.test> <producer-parity.test>`.
```
 × POSITIVE COUNTERPART: a real-row failure keeps its row count and pointer 7ms
 × coerce_dtype('...') resolves the coerce_dtype label in every slot 2ms
 × a genuinely unknown PANDERA rule keeps the UI-SPEC fallback in cause line and summary 2ms
 × a bespoke rule beside a labelled rule names each by its own words in the multi-rule line 3ms
 Test Files  1 failed | 1 passed (2)   Tests  4 failed | 48 passed (52)
```
Restore: `cp` back, `cmp` printed `CMP_OK`. GREEN: `Test Files 2 passed (2)  Tests 52 passed (52)`.

**Neuter 4, count for pseudo-row-only rules.** Edit: `sed -i '' 's/{n > 0 ?/{n >= 0 ?/'` (line 330 became `{n >= 0 ? ...`). Same command.
```
 × 🔴 a constant-returns rejection reads as a file-level failure, with its own label 4ms
 × a bespoke rule beside a labelled rule names each by its own words in the multi-rule line 4ms
 ... 11 failed in total
 Test Files  1 failed | 1 passed (2)   Tests  11 failed | 41 passed (52)
```
The named pseudo-row arm is "a constant-returns rejection reads as a file-level failure, with its own label". Restore: `cp` back, `cmp` printed `CMP_OK`. GREEN: `Test Files 2 passed (2)  Tests 52 passed (52)`.

## Deviations from Plan

**1. [Rule 3 - Blocker, mechanical] Block-bodied `map` callback.** Hoisting `n` required changing the `Object.entries(byRule).map` callback from an expression body to a block body, which leaves the `<details>` JSX one indent level short of prettier's form. The HEAD version of the file already fails `prettier --check` and prettier is not a repo gate, so the diff was kept small rather than reindenting 50 lines. No behaviour effect.

**2. [Plan reading] The pseudo-row arm already existed.** The plan allowed reusing an existing 166.1 WR-01 test; the "constant-returns" test is that arm, so no new test was added. Its regex was widened from `\(\d+ rows\)` to `\(\d+ rows?\)` so a singular count would also fail it.

Otherwise the plan executed as written. `npm ci` was skipped per the dispatch note.

## Known Stubs

None.

## Threat Flags

None. T-282-06 and T-282-07 are mitigated as planned (shared server flag threaded, no second derivation; both gates and the forward proven by neuter).

## Self-Check: PASSED

- Commits `955d7537e` and `1f938a7f5` are ancestors of HEAD.
- All six `files_modified` paths exist and are committed; `git status --short` was clean after Task 2.
- `.planning/STATE.md`, `.planning/ROADMAP.md` and `.planning/state.json` untouched.
