---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
plan: 06
subsystem: allocations-ui
tags: [glance, caption, compute-stamp, usd-view, risk-section, proof-01]
requires: ["293-04", "293-05"]
provides:
  - "The glance caption names the one series and the stored compute time, or no time at all"
  - "`Return · USD` / `Risk · USD` glance eyebrows and the `Risk · USD` stamp beside the Risk heading"
affects: [293-07, 293-08, 296, 298]
tech-stack:
  added: []
  patterns:
    - "a compute time that does not exist removes its sentence; the clock never fills it"
key-files:
  created: []
  modified:
    - "src/app/(dashboard)/allocations/components/GlancePanel.tsx"
    - "src/app/(dashboard)/allocations/components/GlancePanel.test.tsx"
    - "src/app/(dashboard)/allocations/AllocationDashboardV2.tsx"
    - "src/app/(dashboard)/allocations/AllocationDashboardV2.freshness.test.tsx"
    - "src/app/(dashboard)/allocations/OverviewRisk.history-parity.test.tsx"
    - "src/app/(dashboard)/allocations/lib/book-figures.ts"
decisions:
  - "The Risk stamp renders in every state of the section, including the not-ready line (planner choice, OI-13)."
  - "BOOK_FIGURES_SERIES_CAPTION is deleted: after the glance stopped using it, nothing reads it."
requirements-completed: [PERF-01, PERF-03]
status: complete
commits: 4
plan_head_before: e1d18033777356cbea717a830b1c5ee9e63f8cb8
plan_head_after: a595e8e54e68f24ef84abbd843dd715af3725eb4
actuals:
  tokens: 3448
  tasks: 2
  commits: 4
duration: 95min
completed: 2026-12-23
---

# Phase 293 Plan 06: the glance says which series it shows, when it was computed, and in which currency

The glance caption now reads `Return and risk: one series for your allocation, each strategy weighted by its capital the day before. Computed {time}.` The time is the stored `derivedCurveComputedAt`. Without one the caption ends after its first sentence. Return, Risk and the Risk section are marked USD.

HELD under P-12 until 155.2 passes.

## Tasks

| Task | What | Commits |
|---|---|---|
| 0 (gate) | `git merge-base --is-ancestor origin/ship/289-bookaum-ui HEAD` exit 0; `git ls-tree HEAD` prints a blob line for `AumByStrategyTable.tsx` | none |
| 1 (tracer) | the caption, with and without a compute time; the fake-clock test also reads the caption | `0d6d9e98d` (test), `4981b82e2` (feat) |
| 2 | USD eyebrows, the Risk stamp, the retired constant, the `book-figures.ts` header | `7962fddb0` (test), `a595e8e54` (feat) |

`node scripts/verify-plan-anchors.mjs <plan>`: exit 0, 2 claims, before the first edit and after the last.

## Verification

- **Folder run, once:** the whole `allocations` folder with `copy-census`, `degrade-warning-scan`, `mt5-parity-surfaces`, `phase-63-series-space-guards`, `annualization-census` and `aum-source-census`: 203 files, 3686 passed, **66 failed**. All 66 are in `OverviewRisk.history-parity.test.tsx` and come from this plan's stamp (see below).
- After re-pointing those pins: that file, `GlancePanel.test.tsx`, the freshness test and `book-figures.test.ts` pass, 4 files, 159 tests. The folder was not run a second time.
- **No RED comes from plan 05.** Its skipped folder run is covered by this one. `src/lib/factsheet` and the rest of the suite were not run here; CI covers them.
- `npx tsc --noEmit -p .`: exit 0. It ran before the two template strings in `OverviewRisk.history-parity.test.tsx` changed and was not repeated.
- `npx eslint` on the six changed files: exit 0. The full `npm run lint` was not run (changed files only, per the executor rules).
- Acceptance greps: the S4 sentence 1, `Return · USD` 1 in `GlancePanel.tsx`; `Risk · USD` 1 in `AllocationDashboardV2.tsx`.
- Tracer gate: the Task 1 verify was green before Task 2 started.

**Caption-constant re-grep.** Before the change `BOOK_FIGURES_SERIES_CAPTION` had two readers, `GlancePanel.tsx` and `GlancePanel.test.tsx`. After it, `grep -rna "BOOK_FIGURES_SERIES_CAPTION\|blended from each key" src e2e scripts` prints nothing (exit 1). `book-figures.test.ts` never asserted it and is unchanged.

## TDD Gate Compliance

`check tdd-red-evidence` answered `RED_EVIDENCE_OK` (`target_test_failed`) for both tasks, and each `test(...)` commit precedes its `feat(...)` commit.

- Task 1, the retired caption's RED (Rule 9): `293 G6: the caption names the one series and the allocation's stored compute time`: `expected 'Return and risk: live allocation, ble…' to be 'Return and risk: one series for your …' // Object.is equality`, `actual: "Return and risk: live allocation, blended from each key's daily returns."` It failed because the page still printed the old sentence.
- The fake-clock caption arm passed in that RED run, because the old caption carried no time. N16 shows it can fail.
- Task 2: `293 OI-13: the Return and Risk groups name the USD view; ...`: `expected 'Return' to be 'Return · USD'`. The two Risk arms: `expected 'Loading risk figures…' to be 'Risk · USD'` (ready) and `expected 'This section needs your allocation's…' to be 'Risk · USD'` (rebuilding).

## PROOF-01 records

Byte backup in the session scratchpad, neuter, run, `cp` back, `cmp` exit 0, run again GREEN. No neuter is in a commit.

### N16 - the caption's time filled from the clock

- Neuter: the conditional sentence becomes `` {` Computed ${formatDayTime(derivedCurveComputedAt ?? new Date().toISOString())}.`} ``.
- First RED: `× with the clock on another day and no compute time, that day appears nowhere` / `AssertionError: glance caption: expected 'Return and risk: one series for your …' not to contain '2031'`. Second: `× 293 G6: with no compute time the caption says nothing about time` / `Tests  2 failed | 48 passed (50)`
- Restored, cmp 0. GREEN: `Tests  50 passed (50)`.

### N17 - the old caption text restored

- Neuter: `SERIES_CAPTION` in `GlancePanel.tsx` set back to the retired sentence.
- First RED: `× 293 G6: the caption names the one series and the allocation's stored compute time` / `AssertionError: expected 'Return and risk: live allocation, ble…' to be 'Return and risk: one series for your …' // Object.is equality` / `Tests  2 failed | 46 passed (48)`
- Restored, cmp 0. GREEN: `Tests  48 passed (48)`.

## Tests whose expectation changed

| Test | RED | Now, and why |
|---|---|---|
| `GlancePanel.test.tsx`, the D-06 caption case | the Task 1 RED above | two cases with the two exact S4 strings (G6) |
| `GlancePanel.test.tsx`, 198-UAT-01, nine reasons | `expected true to be false // Object.is equality` | the selector `#risk p` is `#risk > p`: the stamp is now the first paragraph in the section, and the case is about the not-ready line. No assertion moved |
| `OverviewRisk.history-parity.test.tsx`, 63 matrix cells and 3 `key_not_syncing` cases | `expected 'RiskRisk · USDThis section needs your…' to be 'RiskThis section needs your allocatio…' // Object.is equality` | the two whole-section text pins include the stamp, which renders in every state (OI-13). Still exact matches, so any other added text fails them |

## Deviations from Plan

1. **[Rule 1] `OverviewRisk.history-parity.test.tsx` edited, not in the plan's file list.** Two strings and one comment. The plan requires the stamp in the state those cases pin.
2. **`book-figures.ts` header corrected** in the two sentences that said the glance reads its return and risk from that module (coordinator's instruction).
3. Commits are on `phase-293-bookperf` directly (isolation `none`), two per task (failing test, then implementation). `STATE.md` and `ROADMAP.md` are untouched.
4. `npm ci` was not run (Task 0 amendment).

## Founder-facing copy

All from the approved 288 and 293 specs; none was reworded and the copy census passes.

- `Return and risk: one series for your allocation, each strategy weighted by its capital the day before. Computed Mar 16, 2027, 01:52 UTC.`
- The same first sentence alone, with no compute time.
- `Return · USD`, `Risk · USD` (glance eyebrows) and `Risk · USD` (Risk section stamp).

Left the page: `Return and risk: live allocation, blended from each key's daily returns.`

## Known Stubs

None.

## Threat Flags

None. T-293-16 is covered by N16.

## Flagged assumptions

- OI-3: on Overview the compute time prints in the Terms row and this caption only.
- OI-13: 293 adds the USD arm; 296 adds EUR. The Risk stamp showing beside the not-ready line is a planner choice.
- No browser check of the new heading row was made; the layout is asserted by neither a test nor a screenshot.

## Self-Check: PASSED

- The six modified files are present; `0d6d9e98d`, `4981b82e2`, `7962fddb0`, `a595e8e54` are ancestors of HEAD.
