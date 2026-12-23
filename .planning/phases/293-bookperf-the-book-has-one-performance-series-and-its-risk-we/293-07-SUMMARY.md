---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
plan: 07
subsystem: allocations-risk
tags: [risk-decomposition, capital-weights, key-terminals, degrade-registry, proof-01]
requires: ["289 (keyTerminals on the payload, PR #1564)"]
provides:
  - "bookRiskInput weighs each key by its stored capital level (null without one) and says whether the levels are known (capitalWeightsKnown)"
  - "the weight table under the risk decomposition chart"
  - "registry id allocation.risk.decomposition-pending"
affects: [293-08, 298]
tech-stack:
  added: []
  patterns:
    - "an unknown weight is null and refuses the split; it is never 0 and never an equal share"
key-files:
  created:
    - "src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.weights.test.tsx"
  modified:
    - "src/app/(dashboard)/allocations/widgets/lib/book-risk-input.ts"
    - "src/app/(dashboard)/allocations/widgets/lib/book-risk-input.test.ts"
    - "src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.tsx"
    - "src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.full-label.test.tsx"
    - "src/app/(dashboard)/allocations/widgets/risk/risk.test.tsx"
    - "src/app/(dashboard)/allocations/RiskTabPanel.book-series.test.tsx"
    - "src/lib/degrade-warnings.ts"
    - "src/lib/degrade-warnings.test.tsx"
    - "src/__tests__/degrade-warning-scan.test.ts"
decisions:
  - "allocation.risk.decomposition-pending is class in_progress, scope none, no action: the allocation.first-sync shape plus text. The registry judge is not loosened."
  - "The chart box has a 160px minimum height; without one the weight table takes all of its space."
requirements-completed: []
status: complete
commits: 5
plan_head_before: ae6ff5636aec609d928ab63e4678e7ff7a298186
plan_head_after: 25c1642c5bd7bffeeaf79e05490bb7d83b8ebe92
actuals:
  tokens: 9226
  tasks: 2
  commits: 5
duration: 15min
completed: 2026-12-23
---

# Phase 293 Plan 07: the risk decomposition weighs each key by its capital

The risk decomposition weighs each key by its stored capital level divided by the sum over the decomposed keys. A table under the chart shows that weight. A key with capital and no holdings rows (Deribit) gets its capital share; it used to weigh 0. When the levels are not known and there are two or more keys, the widget says so and draws nothing.

HELD under P-12 until 155.2 passes. `EXPO-03` is not marked complete: its other half is plan 08.

`commits: 5` is the measured range. Four are this plan's. The fifth, `9c8e68b7d` (`fix(293-05)`, the factsheet cache key), was committed on the branch by someone else while this plan ran.

## Tasks

| Task | What | Commits |
|---|---|---|
| 0 (gate) | `git merge-base --is-ancestor origin/ship/289-bookaum-ui HEAD` exit 0; `git ls-tree HEAD` prints a blob line for `AumByStrategyTable.tsx`; `keyTerminals` is on the payload type | none |
| 1 (tracer) | capital weights in the adapter, the weight table, one order for bars and rows | `87c203e62` (test), `c20d7ee09` (feat) |
| 2 | the pending line, one key at 100.0%, the equal-weights branch deleted | `222cf2326` (test), `25c1642c5` (feat) |

## Verification

- Final run: the `widgets` folder, `RiskTabPanel`, `OverviewRisk`, every `AllocationDashboardV2` test, `degrade-warnings`, `degrade-warning-scan`, `copy-census`, `display-sign-single-source`, `phase-63-series-space-guards`, `aum-source-census`: exit 0, 75 files, 967 passed.
- `npx tsc --noEmit -p .`: exit 0. `npx eslint` on the changed files: exit 0. The full `npm run lint` was not run (executor rules).
- `node scripts/verify-plan-anchors.mjs <plan>`: exit 0, 3 claims, before the first edit and after the last.
- Acceptance greps: `Weight (capital share)` 1, `levelUsd` 1, `"allocation.risk.decomposition-pending"` 1.
- Tracer gate: the Task 1 verify was green before Task 2 started.
- PR-C independence: none of this plan's files differed from `ship/289-bookaum-ui` before the plan started, and nothing here imports what plans 04, 05, 06 or 09 added. It was not compiled on that branch alone.

## TDD Gate Compliance

`check tdd-red-evidence` answered `RED_EVIDENCE_OK` (`target_test_failed`) for both tasks. Each `test(...)` commit precedes its `feat(...)` commit.

- Task 1, SC-4 on untouched code: `weights each key by its capital level: a key with capital and no holdings rows weighs its capital, not 0`: `expected +0 to be 40000 // Object.is equality`. The second key's weight was 0 because it has no holdings row.
- Task 1, the same defect in the table: the untouched widget has no table, so the new table was run over the untouched adapter. `a key with capital and no holdings rows is weighted by its capital, and the table shows it` failed: expected `"40.0%"`, `"30.8%"`; received `"0.0%"`, `"0.0%"`. The first key read `"100.0%"` instead of `"60.0%"`.
- Task 2: `two keys, capital levels null: the pending line, and no split at all`: `expected 'No strategy data for risk decompositi…' to be 'The risk decomposition appears after …' // Object.is equality`.

## PROOF-01 records

Byte backup in the session scratchpad, neuter, run, `cp` back, `cmp` exit 0, run again GREEN. No neuter is in a commit.

### N18 - the holdings equity map restored as the weight

- First RED in the widget file: `× a key with capital and no holdings rows is weighted by its capital, and the table shows it` (expected `"40.0%"`, received `"0.0%"`). In the adapter file: `× weights each key by its capital level: a key with capital and no holdings rows weighs its capital, not 0` / `AssertionError: expected +0 to be 40000 // Object.is equality`. `Tests  7 failed | 13 passed (20)`
- Restored, cmp 0. GREEN: `Tests  20 passed (20)`.

### N19 - the equal-weights branch restored, the refusals removed

- First RED: `× two keys, capital levels null: the pending line, and no split at all` / `AssertionError: expected '0%15%30%45%60%Binance — MainDeribit —…' to be 'The risk decomposition appears after …' // Object.is equality`. The zero-sum, negative and overflow arms are RED too. `Tests  5 failed | 10 passed (15)`
- Restored, cmp 0. GREEN: `Tests  15 passed (15)`.

## PROOF-01 records for the review fixes (run 2026-12-23 at `232a5b486`)

Each neuter: byte backup, edit, run, `cp` back, `cmp`, run again.

### N33 - capital unknown with two keys held prints 100% on one (`97fbe1324`)

- Neuter in `src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.tsx`: `!capitalKnown && strategies.length > 0 && !data.soleStrategy` becomes `!capitalKnown && strategies.length > 1`.
- Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.weights.test.tsx' 'src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.names.test.tsx'`
- First RED: `× two keys held and returns on one, capital levels not known: the pending line, never 100% on the one` / `AssertionError: expected '0%25%50%75%100%Binance — MainStrategy…' to be 'The risk decomposition appears after …' // Object.is equality` / `Tests 1 failed | 27 passed (28)`
- Restored, cmp 0. GREEN: `Tests 28 passed (28)`.

### N34 - the 10-shared-day floor lowered to 2 (`97fbe1324`)

- Neuter in `src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.tsx`: `if (len < MIN_PAIRED_OBSERVATIONS) return null;` becomes `if (len < 2) return null;`.
- Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.weights.test.tsx' 'src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.names.test.tsx'`
- First RED: `× 2 shared days: the weights print, each risk contribution is a dash, and the line says why` / `AssertionError: expected [ [ 'Binance — Main', …(2) ], …(2) ] to deeply equal [ …(3) ]` / `Tests 2 failed | 26 passed (28)`
- Restored, cmp 0. GREEN: `Tests 28 passed (28)`.

### N35 - the only strategy is measured instead of carrying 100% (`97fbe1324`)

- Neuter in `src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.tsx`: `held.length === 1 ? [100]` becomes `false ? [100]`.
- Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.weights.test.tsx' 'src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.names.test.tsx'`
- First RED: `× one strategy with flat returns carries all of the risk there is: 100.0% [ [Object], [Object], [Object], …(25) ]` / `AssertionError: expected [ Array(1) ] to deeply equal [ Array(1) ]` / `Tests 2 failed | 26 passed (28)`
- Restored, cmp 0. GREEN: `Tests 28 passed (28)`.

### N36 - a zero-capital key narrows the shared window (`97fbe1324`)

- Neuter in `src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.tsx`: `strategies.filter((s) => s.weight > 0)` becomes `strategies`.
- Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.weights.test.tsx' 'src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.names.test.tsx'`
- First RED: `× a key with no capital does not narrow the window for the others` / `AssertionError: expected [ …(3) ] to deeply equal [ [ 'Binance — Main', …(2) ], …(2) ]` / `Tests 1 failed | 27 passed (28)`
- Restored, cmp 0. GREEN: `Tests 28 passed (28)`.

## Tests whose expectation or fixture changed

| Test | RED | Now, and why |
|---|---|---|
| `book-risk-input.test.ts`, `weights each key by its equity share, as the Scenario does: spot value plus derivative P&L, clamped at 0` | `AssertionError: expected null to be 1250 // Object.is equality` | replaced by the capital rule: holdings are no weight (EXPO-03) |
| `RiskTabPanel.book-series.test.tsx`, two-key fixture | not run without the change | the fixture carries capital levels; without them two keys read as pending. No assertion moved |
| `RiskDecomposition.full-label.test.tsx`, `risk.test.tsx` | not run without the change | the fixtures say the capital weights are known. No assertion moved |

## Deviations from Plan

1. **[Rule 2] The chart box has a minimum height (`min-h-40`, 160px).** The plan and UI-SPEC call the chart unchanged. The chart fills what its box is given and adds no height of its own. Measured in headless Chromium on a static copy of the layout: today the chart is 64px tall beside Alpha/Beta at 1200px wide and **0px at 320px**. With the table and no minimum it is 0px at both widths. With the minimum it is 160px at both.
2. **A level that is `NaN` prints the widget's error card, not `No strategy data for risk decomposition`.** The plan's truth names the empty line for a non-finite level. The shared payload schema (`z.number()` in `widget-data.ts`, which the plan keeps unchanged) refuses the value before the widget runs, and `readKeyTerminals` drops a list with such a level earlier still, so the page cannot reach it. A sum past the largest number does print the empty line. Both cases are tested; neither draws a split.
3. **[Rule 3] Four test files outside the plan's list:** the three fixtures above, and `src/__tests__/degrade-warning-scan.test.ts`, whose ledger needs a row for each file that names a registry id.
4. Commits are on `phase-293-bookperf` directly (isolation `none`). `STATE.md` and `ROADMAP.md` are untouched. `npm ci` was not run (Task 0 amendment).

## Founder-facing copy

- New, to confirm: `The risk decomposition appears after the next daily recompute.` (OI-6)
- From the 288 and 293 specs: the table headers `Strategy`, `Weight (capital share)`, `Risk contribution`.
- UI-SPEC's sketch shows risk contributions with a plus sign (`+55.2%`). The shipped `formatRiskContribution`, which the plan names, prints none (`69.2%`), and that is what the table prints.

## Known Stubs

None.

## Threat Flags

None. T-293-17 is covered by N18, N19 and the SC-4 RED.

## Flagged assumptions

- OI-5: the weight table is the smallest carrier of `Weight (capital share)`.
- OI-6: one key without capital levels is 100.0%; two or more read the pending line.
- Until plan 08 lands in the same PR-C, a key without a capital level is left out of the decomposition with no line naming it.
- Keys whose returns share fewer than 2 days, or a single key with flat returns, print `0.0%` risk contribution. That is the shipped calculation; the table now makes it visible.
- The real page was not opened in a browser. The backstop truth (long labels, scrolling at 320px) has no measurement behind it beyond the static layout copy.

## Self-Check: PASSED

- The created and modified files are present; `87c203e62`, `c20d7ee09`, `222cf2326`, `25c1642c5` are ancestors of HEAD.
