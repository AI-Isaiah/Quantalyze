---
phase: 268-allocbook-an-allocator-s-book-is-composed-from-honest-inputs
plan: 06
subsystem: docs
tags: [todos, runbook, ledger-closure, phase-gate]

requires:
  - phase: 268-01
    provides: "getAllocationSeries withholds pre-fix OKX cash days"
  - phase: 268-03
    provides: "persist_allocator_holdings single upsert (DEBT-13)"
  - phase: 268-04
    provides: "departed and stitch-source holes (DEBT-09)"
  - phase: 268-05
    provides: "holdings-history-reader-census.test.ts standing proof"
provides:
  - "Dated CORRECTED note in the OKX history runbook for the closed DEBT-01 ledger entry"
  - "Four closed TODOS.md entries deleted (whole blocks), siblings intact"
  - "Phase gate run on the merged tree, with every failure triaged"
affects: [ship CHANGELOG entry, records PR]

actuals:
  tokens: 2500
  tasks: 2
  commits: 2
plan_head_before: fb3750b74b76b12edc3e75a658159e9138217611
plan_head_after: 76fb6354367385485cd3436c5664a723dcd17c7f

tech-stack:
  added: []
  patterns:
    - "Ledger closure in the closing PR: delete the block, keep the lineage in a dated CORRECTED note"

key-files:
  created: []
  modified:
    - docs/runbooks/marksource-okx-history-correction.md
    - TODOS.md

key-decisions:
  - "The runbook note is inserted as one paragraph after the last bullet of 'What this cannot reach'; no existing line changed (11 insertions, 0 deletions), so the pinned dropped-audit phrase and the lineage stay"
  - "Code comments in analytics-service/ that read '268 DEBT-08/09 (<closed id>)' stay: they name the defect a change closed, not an open owner"

requirements-completed: [DEBT-01, DEBT-08, DEBT-09, DEBT-13]

duration: ~75min
completed: 2026-12-07
status: complete
---

# Phase 268 Plan 06: close the four ledger entries and run the phase gate Summary

**The OKX history runbook now carries a dated counts-only CORRECTED note (history half withheld by the readers, audit half a measured zero, ledger entry closed), four closed `TODOS.md` blocks are deleted whole, and the phase gate is green on the merged tree apart from seven tests that are environmental or pre-existing and are triaged below.**

## Accomplishments

- Task 1 (tracer): one paragraph in `## What this cannot reach` of `docs/runbooks/marksource-okx-history-correction.md`, counts and dates only, naming `src/__tests__/holdings-history-reader-census.test.ts` as the standing proof. `git diff --numstat` is `11 0`, so no existing sentence moved. Commit `27f05fcb9`.
- Task 2: deleted `TODOS.md` blocks, each from its `### ` heading to the line before the next heading (52 lines removed, 0 added). Commit `76fb63543`.

### Deleted ids (for the ship's CHANGELOG entry)

1. `167.2.1.1.1.1-OKX-DOUBLE-COUNT-BEYOND-REBUILD-WINDOW` (DEBT-01)
2. `167.1.2.2.1-WRITER-BASIS-EMPTY-READS-LEGACY` (DEBT-08)
3. `164.6.6.2.1-STITCH-DEPARTED-HOLE-SPLIT` (DEBT-09)
4. `170.4-HOLDINGS-UPSERT-FALLBACK` (DEBT-13)

Siblings intact: the four sibling headings (`167.1.2.2.1-EMPTIED-CONSTANTS`, `164.6.6.2.1-HOLDINGS-UNITLESS-QTY`, `170.4-STRATEGIES-TABLE-CONNECT-COPY`, `167.2.1.1.1.1-OKX-OPTION-READ-429-MASKED`) count 4.

Remaining mentions of the four ids outside `.planning/`: `CHANGELOG.md` history (left alone), the runbook's pre-existing sentence (kept as lineage under the new CORRECTED note), the new note itself, and four `analytics-service/` code or test comments written by plans 03 and 04 ("268 DEBT-08 (id)" style, naming what the change closed). None cites an id as an open owner.

## Phase gate (merged tree, HEAD `76fb63543`)

| Gate | Result line |
|---|---|
| Anchor check | `OK: 1 plan file(s), no stale claims.` |
| Full vitest (first run, load from concurrent pytest/mypy/lint) | `Test Files  17 failed \| 1301 passed \| 20 skipped (1338)`, `Tests  26 failed \| 28699 passed \| 313 skipped (29038)` |
| Re-run of those 17 files alone | `Test Files  5 failed \| 8 passed (13)`, `Tests  6 failed \| 701 passed (707)` (13 files after merging the factsheet v2 directory into one pattern; the other 12 first-run failures, including all factsheet v2 files, passed alone) |
| 3 of the 5 with `--testTimeout=120000` | `Test Files  3 passed (3)`, `Tests  132 passed (132)` |
| `npm run typecheck` | `tsc --noEmit`, rc 0, no output |
| `npm run lint` | rc 0; `0 errors, 4 warnings`; all `check-*` scripts print OK, no FAIL |
| pytest (the 8 plan files) | `755 passed, 3 warnings in 156.28s (0:02:36)` |
| strict mypy (local `mypy 2.0.0`; CI pins 2.4.0, not installed here) | `Success: no issues found in 151 source files` |
| `node scripts/lint-app-guc.mjs` | `app-guc: findings 0` (self-test OK) |
| `marksource-okx-census-sql.test.ts` alone | `Tests  136 passed (136)` |

### Failure triage (none touch a file this phase changed)

The phase's changed non-planning files (from `git diff --name-only origin/main...HEAD`) are the allocator/holdings files and the runbook and TODOS only. `src/lib/factsheet/`, `src/lib/return-stats.ts` and the failing test files are byte-identical to origin/main (empty `git diff --stat`), and `src/lib/factsheet/*.ts` does not import any changed module.

- **Load timeouts, 15 test files in the first run** (5000 ms or 30000 ms `Test timed out`, including `marksource-okx-census-sql`, `check-planning-hygiene`, `seam-venue-vocabulary`, `mutation-annotation-parser`, factsheet v2, `instrumentation-client`): the first run overlapped mypy, pytest, typecheck and lint. Alone, `marksource-okx-census-sql` is 136 passed and the factsheet v2 files pass; `check-planning-hygiene`, `return-stats.single-source` and `seam-venue-vocabulary` pass with `--testTimeout=120000` (132 passed). Whole-tree scanners run slow in this worktree.
- **`src/__tests__/gdpr-export-coverage-hook.test.ts`** fails at import: `MEASURE_FAIL: the repo's pinned tsx is absent at <worktree>/node_modules/.bin/tsx`. The worktree has no `node_modules` of its own; environmental.
- **`src/lib/factsheet/compute.conventions.test.ts` (fixtures B and C)** fails alone, deterministically: inline snapshot `"skew": -0.11360716852722537` expected, `-0.11360716852722538` received (1 ULP). The file and everything `compute` imports are unchanged by this phase, and plan 01 saw the same failure; it is a platform float difference, not this phase. Not modified.
- **`src/lib/return-stats.single-source.test.ts`**: timeouts under load (plan 01's flaky case); passes with a longer timeout.

I did not run these files in a separate origin/main checkout (that would have meant leaving the worktree); the evidence is that the files and their import closure are identical to origin/main and the failures are timeout/environment/float-ULP in kind.

## PROOF-01 records

- **Runbook pin (Task 1).** Pre-state: the new note did not exist (`grep -a -c "Phase 268 ALLOCBOOK"` was 0 at HEAD). Neuter: `sed` rewrote `whose poll audit rows were dropped (Phase 178, backstop only)` to `... (NEUTERED)` in `docs/runbooks/marksource-okx-history-correction.md` (byte backup `cp`'d to the scratchpad first). Command: `npm run test -- src/__tests__/marksource-okx-census-sql.test.ts`. RED: `AssertionError: 'What this cannot reach' must name only the dropped-audit residual of a hard-deleted key: expected false to be true`, `Tests  1 failed | 135 passed (136)`. Restore: `cp` from the backup, `cmp` printed `identical`, `git status --short` empty. GREEN: `Tests  136 passed (136)`.
- **TODOS deletion (Task 2).** RED: the four-heading count on the pre-change file (`git show fb3750b74:TODOS.md`) is 4. GREEN: the same grep on the committed file is 0, and the sibling count is 4 (a block deleted too far would drop it to 3).

## Deviations from Plan

None - plan executed exactly as written. (The full-suite failures above are recorded, not deviations: no code or test was changed to address them.)

## Known Stubs

None.

## Threat Flags

None. The note carries counts and dates only (T-268-13); whole-block deletion with heading greps and a sibling guard (T-268-14); no package touched.

## Issues Encountered

- The first full vitest run overlapped other heavy gates and timed out 15 files; resolved by isolated re-runs, as above.

## Next Phase Readiness

Ready for the ship. CHANGELOG entry, VERSION and package.json are the ship's job and must name the four deleted ids above. `.planning/PROJECT.md` and `.planning/REQUIREMENTS.md` pointers belong to the records PR.

## Self-Check: PASSED

- Files exist: runbook and `TODOS.md` modified (FOUND).
- Commits `27f05fcb9`, `76fb63543` are ancestors of HEAD (FOUND).
