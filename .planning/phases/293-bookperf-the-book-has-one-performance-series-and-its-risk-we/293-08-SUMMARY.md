---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
plan: 08
subsystem: allocations-risk
tags: [risk-decomposition, correlation-matrix, key-terminals, degrade-registry, proof-01]
requires: ["293-07", "289 (keyTerminals, unpricedNativeAccounts, buildStrategyRows; PR #1564)"]
provides:
  - "bookRiskInput takes its key set from the rows of AUM by strategy when capital levels are known, and lists the keys left out (decompositionExcluded)"
  - "registry ids allocation.risk.no-returns-excluded and allocation.risk.not-priced-excluded"
  - "PEARSON_MIN_OVERLAP, read by pearson and by the one-strategy correlation caption"
affects: [298, 299]
tech-stack:
  added: []
  patterns:
    - "a key with capital that a risk widget leaves out is named under it, with the reason"
key-files:
  created:
    - "src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.excluded.test.tsx"
    - "src/app/(dashboard)/allocations/widgets/risk/CorrelationMatrix.one-strategy.test.tsx"
  modified:
    - "src/app/(dashboard)/allocations/widgets/lib/book-risk-input.ts"
    - "src/app/(dashboard)/allocations/widgets/lib/book-risk-input.test.ts"
    - "src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.tsx"
    - "src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.weights.test.tsx"
    - "src/app/(dashboard)/allocations/widgets/risk/CorrelationMatrix.tsx"
    - "src/lib/degrade-warnings.ts"
    - "src/lib/degrade-warnings.test.tsx"
    - "src/lib/return-stats.ts"
    - "src/__tests__/degrade-warning-scan.test.ts"
decisions:
  - "Both left-out lines are class provenance, action null (scope key and key_day): the registry judge requires an action for degrade, and the UI-SPEC lines carry none. The judge is not loosened. Same choice as 289-06."
  - "The lines also print under the empty state, so a key with capital is named when nothing can be drawn."
requirements-completed: []
status: complete
commits: 4
plan_head_before: 9848988eda21c1e397eb6460c307ed7e2701b948
plan_head_after: 9c79ac12cb7eb9a556b139fe6469676ac6423167
actuals:
  tokens: 7755
  tasks: 2
  commits: 4
duration: 8min
completed: 2026-12-23
---

# Phase 293 Plan 08: the risk section names every key with capital it leaves out

With the capital levels known, the correlation matrix covers the keys of "AUM by strategy" that have returns, and the decomposition covers those of them that have a weight. A key with capital that is left out is named under the decomposition with the reason. With the levels not known, the matrix keeps its earlier key set. An allocation with one strategy sees its 1x1 matrix and a caption that says when correlations appear.

HELD under P-12 until 155.2 passes. `EXPO-03` is not marked complete here; that is left to the phase close.

## Tasks

| Task | What | Commits |
|---|---|---|
| 0 (gate) | `git merge-base --is-ancestor origin/ship/289-bookaum-ui HEAD` exit 0; `git ls-tree HEAD` prints a blob line for `AumByStrategyTable.tsx`; the plan 07 SUMMARY exists | none |
| 1 (tracer) | key sets from `buildStrategyRows`, the left-out lists, the two registry lines | `01b013bab` (test), `1b8ec6137` (feat) |
| 2 | `PEARSON_MIN_OVERLAP`, the one-strategy caption, the adapter key-set arms | `766d5f5b1` (test), `9c79ac12c` (feat) |

## Verification

- Final run: the whole allocations folder, `degrade-warnings`, every `return-stats` test, `aum-breakdown`, `copy-census`, `degrade-warning-scan`, `display-sign-single-source`, `aum-source-census`, `phase-63-series-space-guards`: exit 0, 214 files, 4244 passed.
- `npx tsc --noEmit -p .`: exit 0. `npx eslint` on the changed files: exit 0. The full `npm run lint` was not run (executor rules).
- `node scripts/verify-plan-anchors.mjs <plan>`: exit 0, 3 claims, before the first edit and after the last.
- Acceptance greps, all 0 at the start: `"allocation.risk.no-returns-excluded"` 1, `"allocation.risk.not-priced-excluded"` 1, `buildStrategyRows` 2, the caption sentence 1, `export const PEARSON_MIN_OVERLAP` 1.
- Tracer gate: the Task 1 verify was green (19 files, 326 passed) before Task 2 started.
- PR-C independence: no file here was changed by plans 04, 05, 06 or 09, and nothing here imports what they added. It was not compiled on that branch alone.

## TDD Gate Compliance

`check tdd-red-evidence` answered `RED_EVIDENCE_OK` (`target_test_failed`) for both tasks. Each `test(...)` commit precedes its `feat(...)` commit.

- Task 1: `with no key left to weigh, the keys are still named under the empty line`: `expected [] to have a length of 1 but got +0`. The record first named the `B is not in the decomposition` arm, and the classifier refused it (`invalid_record`) because it cannot parse a multi-line array in the TAP report. That arm was RED too: `expected [] to deeply equal [ Array(1) ]`. The test commit was made before the accepted record; no production code was written before it.
- Task 2: `the caption reads as the spec words it, inside the widget`: `expected undefined to be 'Correlations appear once your allocat…' // Object.is equality`.
- The four adapter key-set arms went in with Task 2, as the plan says, after the Task 1 code. They passed on their first run and were never RED on their own. N20 and N21 were run before they existed.

## PROOF-01 records

Byte backup in the session scratchpad, neuter, run, `cp` back, `cmp` exit 0, run again GREEN. No neuter is in a commit.

### N20 - a key not priced on the latest day gets weight 0 instead of null

- First RED in the widget file: `× weighs the keys with a capital level and returns, and no other` / `AssertionError: expected [ 'Binance — A', 'Binance — E', …(1) ] to deeply equal [ 'Binance — A', 'Binance — E' ]`, with `+   "Binance — C",`. In the adapter file: `× a key not priced on the latest day has no weight (null), never 0 and never its holdings`. `Tests  4 failed | 16 passed (20)`
- Restored, cmp 0. GREEN: `Tests  20 passed (20)`.

### N21 - the no-returns list emptied

- First RED: `× B is not in the decomposition or the matrix, and the line says it has no returns` / `AssertionError: expected [] to deeply equal [ Array(1) ]`. `Tests  3 failed | 17 passed (20)`
- Restored, cmp 0. GREEN: `Tests  20 passed (20)`.

### N22 - the caption's number typed as 3

- First RED: `× the caption under it gives the overlap that pearson enforces` / `AssertionError: expected 1 to be null` (at one day under the printed number `pearson` still answers). `Tests  2 failed | 3 passed (5)`
- Restored, cmp 0. GREEN: `Tests  5 passed (5)`.

## PROOF-01 records for the review fixes (run 2026-12-23 at `232a5b486`)

Each neuter: byte backup, edit, run, `cp` back, `cmp`, run again.

### N30 - a key with capital and returns needs the Scenario set again (`f57a2d89e`)

- Neuter in `src/app/(dashboard)/allocations/widgets/lib/book-risk-input.ts`: `if (rows ? !capital.has(keyId) : !contributing.has(keyId)) continue;` becomes `if (!contributing.has(keyId)) continue; if (rows && !capital.has(keyId)) continue;`.
- Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/widgets/lib/book-risk-input.test.ts'`
- First RED: `× a key with capital and returns stays in, whether or not it still contributes to the Scenario` / `AssertionError: expected { A: 60000, C: null } to deeply equal { A: 60000, C: null, E: 40000 }` / `Tests 1 failed | 16 passed (17)`
- Restored, cmp 0. GREEN: `Tests 17 passed (17)`.

### N31 - the one-strategy caption ignores the allocation (`97fbe1324`)

- Neuter in `src/app/(dashboard)/allocations/widgets/risk/CorrelationMatrix.tsx`: `names.length === 1 && data.soleStrategy && (` becomes `names.length === 1 && (`.
- Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/widgets/risk/CorrelationMatrix.one-strategy.test.tsx'`
- First RED: `× an allocation not known to hold one strategy: no caption, because it may already hold two` / `AssertionError: expected <p …(1)></p> to be null` / `Tests 1 failed | 5 passed (6)`
- Restored, cmp 0. GREEN: `Tests 6 passed (6)`.

### N32 - one returns series is read as one strategy held (`97fbe1324`)

- Neuter in `src/app/(dashboard)/allocations/widgets/lib/book-risk-input.ts`: `(rows ?? payload.apiKeys ?? []).length === 1` becomes `(rows ?? strategies).length === 1`.
- Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/widgets/lib/book-risk-input.test.ts'`
- First RED: `× soleStrategy is true only for one row, and with levels unknown only for an account with one key` / `AssertionError: expected true to be false // Object.is equality` / `Tests 1 failed | 16 passed (17)`
- Restored, cmp 0. GREEN: `Tests 17 passed (17)`.

## Tests whose expectation or fixture changed

| Test | RED | Now, and why |
|---|---|---|
| `book-risk-input.test.ts`, `a key without a capital level has no weight (null), never 0 and never its holdings` | `AssertionError: expected [ 60000 ] to deeply equal [ 60000, null ]` | renamed `a key not priced on the latest day …`; the fixture lists the key as not priced for a day. Without that the key is not in the allocation and is in neither widget |
| `RiskDecomposition.weights.test.tsx`, `no key with returns: the shipped empty line, whether or not the capital is known` | `expected 'No strategy data for risk decompositi…' to be 'No strategy data for risk decompositi…'`, received the empty line followed by `Binance — Main is not in the decomposition or the correlation matrix: it has no daily returns yet.` | two cases: levels not known, the empty line alone; levels known, the empty line and the key with capital named |

## Deviations from Plan

1. **[Rule 2] The left-out lines also print under `No strategy data for risk decomposition`.** The plan places them under the weight table. When no key can be weighed there is no table, and the plan's prohibition (no key with capital left out unnamed) still applies. The empty container became a column for this.
2. **The key order is the shipped one.** The set comes from `buildStrategyRows`; the order is still the payload's. Taking its order (capital, then label) would have reordered the correlation matrix, which nothing asks for.
3. **[Rule 3] Two test files outside the plan's list:** `RiskDecomposition.weights.test.tsx` (above) and the `degrade-warning-scan.test.ts` ledger row, which lists the ids each file renders.
4. Commits are on `phase-293-bookperf` directly (isolation `none`). `STATE.md` and `ROADMAP.md` are untouched. `npm ci` was not run (Task 0 amendment).

## Founder-facing copy

New, to confirm:

- `{names} is not in the decomposition or the correlation matrix: it has no daily returns yet.` / `{names} are not …: they have no daily returns yet.` (OI-7)
- `{names} is not in the decomposition: it is not priced for {day}, so it has no weight.` / `{names} are not …: they are not priced for {day}, so they have no weight.` (OI-18). It names no currency and no cause: a coin price or a euro rate can be the missing one.

From the 288 spec: `Correlations appear once your allocation holds a second strategy. Each pair needs at least 2 overlapping days of returns.` The copy census passed it.

## Known Stubs

None.

## Threat Flags

None. T-293-19 is covered by N20 and N21.

## Flagged assumptions

- OI-7 and OI-18 above.
- CONTEXT says the matrix has the decomposition's key set. The later UI-SPEC adds a key not priced on the latest day. Built to the UI-SPEC, as the plan records.
- **The caption follows the number of strategies with returns, not the number held.** An allocation with two strategies, one without returns yet, reads "once your allocation holds a second strategy" beside a line that names the second one. The plan says "exactly one strategy has a series"; the sentence fits that case poorly.
- **A key with capital that is not in `contributingApiKeyIds` is told it has no daily returns, whatever it has.** The plan sends both reasons to one line. The payload builds that list from the eligible keys with returns, so the sentence is wrong only for a key that has returns and stopped being eligible while the stored levels still carry it. Whether that can last until the next recompute was not checked.
- The page was not opened in a browser.

## Self-Check: PASSED

- The created and modified files are present; the four commits are ancestors of HEAD.
