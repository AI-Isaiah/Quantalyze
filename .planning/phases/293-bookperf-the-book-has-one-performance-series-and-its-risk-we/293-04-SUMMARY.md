---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
plan: 04
subsystem: allocations-ui
tags: [dashboard-payload, leg-clock, annualization, compute-stamp, never-computed, alpha-beta, proof-01]
requires: ["293-02", "293-03"]
provides:
  - "MyAllocationDashboardPayload.bookAssetClass: the leg-derived risk clock, read by the Overview factsheet builder and AlphaBetaDecomposition"
  - "MyAllocationDashboardPayload.keyContributions: the stored per-key YTD contributions (no surface reads it until plan 09)"
  - "The Overview factsheet stamp is derivedCurveComputedAt, or NEVER_COMPUTED_STAMP; never the clock"
affects: [293-06, 293-09]
tech-stack:
  added: []
  patterns:
    - "one derived payload value read at every site; the module constant is deleted, not kept beside it"
    - "a missing compute time is stated (NEVER_COMPUTED_STAMP), never filled from the clock"
key-files:
  created:
    - "src/app/(dashboard)/allocations/AllocationDashboardV2.freshness.test.tsx"
  modified:
    - "src/lib/queries.ts"
    - "src/lib/queries.test.ts"
    - "src/lib/factsheet/allocator-portfolio-payload.ts"
    - "src/lib/factsheet/allocator-portfolio-payload.test.ts"
    - "src/app/(dashboard)/allocations/AllocationDashboardV2.tsx"
    - "src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.tsx"
    - "src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.book-btc.test.tsx"
    - "src/__tests__/computed-at-reader-census.test.ts"
decisions:
  - "The traditional Alpha/Beta arm also observes the period count handed to figureRecord (pass-through mock): with observations null that argument changes no output, so an output-only test could not see that site move."
  - "ALLOCATOR_PORTFOLIO_ASSET_CLASS is deleted; its two readers now take the payload value, and an absent value reads as bookAssetClass(null, {})."
requirements-completed: [PERF-02, PERF-03, PERF-01]
status: complete
commits: 4
plan_head_before: f8eebf85e19ee4022dcfd6b50558878788554980
plan_head_after: f6479022a5bc6b0d5fd1e3ef2b70b599b6cdd68d
actuals:
  tokens: 8769
  tasks: 3
  commits: 4
duration: 28min
completed: 2026-12-23
---

# Phase 293 Plan 04: the Overview's risk clock and compute stamp come from the stored book

The dashboard payload now carries `bookAssetClass` (from the stored leg roster and each key's venue) and `keyContributions`. The Overview factsheet and Alpha/Beta annualise on that one value. The factsheet's compute stamp is the derived curve's own compute time, and reads `—` when there is none.

HELD under P-12 until 155.2 passes: this moves the annualisation of pure-MT5 books and the factsheet stamp.

## Tasks

| Task | What | Commits |
|---|---|---|
| 0 (gate) | 289's UI is in this tree: `git merge-base --is-ancestor origin/ship/289-bookaum-ui HEAD` exit 0; `git ls-tree HEAD` printed a blob line for `AumByStrategyTable.tsx` (amendment in the plan) | none |
| 1 (tracer) | payload fields, builder `assetClass`, dashboard argument | `e02096f98` (test), `3fe0d5461` (feat) |
| 2 | Alpha/Beta on the leg clock, the stamp, freshness test | `fe6e5fd47` (test), `f6479022a` (feat) |

`node scripts/verify-plan-anchors.mjs <plan>`: exit 0 (4 claims), at the end of Task 2.

## Verification

- Folder-wide run, once (`allocations`, `lib/factsheet`, `factsheet/[id]/v2`, `queries`, `book-asset-class`, both censuses and the outside tests that import the changed modules): 8264 passed, 1 failed (the `computed_at` reader census, see below). After the census fix that file passes, 18 of 18.
- Targeted verify on the final tree: 9 files, 311 tests passed.
- `npx tsc --noEmit -p .`: exit 0, no `error TS` line.
- `npx eslint` on the nine changed files: exit 0. The full `npm run lint` was not run (changed files only, per the executor rules).
- Acceptance greps: `readReturnLegs` in `queries.ts` 2; `assetClass: props.bookAssetClass` 1; `NEVER_COMPUTED_STAMP` in the builder 2; `computedAt: derivedCurveComputedAt` 1; `bookAssetClass` in AlphaBeta 4.
- `bookRiskInput` spreads the whole payload, so `bookAssetClass` reaches the Alpha/Beta widget (read, not covered by a test).

## TDD Gate Compliance

Each task has a `test(...)` commit before its `feat(...)` commit. `check tdd-red-evidence` answered `RED_EVIDENCE_OK` (`target_test_failed`) for both.

- Task 1 target `a book whose stored legs are all MT5 is traditional`: `expected undefined to be 'traditional'`. Semantic reading: the payload had no `bookAssetClass` yet. The first two reports were refused (`invalid_record`, console output and multi-line diffs inside the TAP); the accepted record is a rerun of the target alone.
- Task 2 target `with the clock on another day and no compute time, that day appears nowhere`: the Terms cell read `Nov 2, 2026` (the portfolio-analytics time) instead of `—`.
- The two dashboard clock arms passed in Task 2's RED run because Task 1 had already wired the class; N12b shows they can fail.

## PROOF-01 records

Method for all: byte backup in the session scratchpad, neuter, run, `cp` back, `cmp` (exit 0), re-run green. No neuter is in any commit.

### N10 - the builder reads a fixed "crypto" class

- Neuter: `assetClass: meta.assetClass ?? bookAssetClass(null, {}),` to `assetClass: "crypto",` in `allocator-portfolio-payload.ts`.
- RED: `× PERF-02: a traditional book annualises risk on 252, an unstated one on 365, and CAGR does not move` / `AssertionError: expected 365 to be 252 // Object.is equality` / `Tests  1 failed | 50 passed (51)`
- Restore: cmp identical. GREEN: `Tests  223 passed (223)` (with `queries.test.ts`).

### N10b - the class computed without the stored roster

- Neuter: in `queries.ts`, the `readReturnLegs(derivedPayload)` argument replaced by `null` and the exchange map by `{}`, that is `bookAssetClass(null, {})`.
- RED: `× a book whose stored legs are all MT5 is traditional` / `AssertionError: expected 'crypto' to be 'traditional' // Object.is equality` / `Tests  1 failed | 171 passed (172)`
- Restore: cmp identical. GREEN: `Tests  223 passed (223)`.

### N11 - the clock fallback restored

- Neuter: `meta.computedAt ?? NEVER_COMPUTED_STAMP,` to `meta.computedAt ?? new Date().toISOString(),`.
- RED (freshness file), first arm: `× with the clock on another day and no compute time, that day appears nowhere` / `AssertionError: expected 'Jul 4, 2031' to be '—' // Object.is equality`; second: `× reads the null dash when there is no compute time, even with an analytics time present` / `Tests  2 failed | 3 passed (5)`
- Restore: cmp identical. GREEN: `Tests  5 passed (5)`.

### N12 - only `jointMetrics` reads the derived count

- Neuter: in `AlphaBetaDecomposition.tsx`, the `figureRecord` argument `periodsPerYear,` to `periodsPerYear: annualizationPeriods("crypto"),`.
- RED: `× traditional: alpha and the judged record use traditional periods` / `AssertionError: expected 365 to be 252 // Object.is equality` / `Tests  1 failed | 20 passed (21)`
- Restore: cmp identical. GREEN: `Tests  21 passed (21)`.

### N12c (extra) - only the record reads the derived count

- Neuter: `jointMetrics(strat, bench, 0, periodsPerYear)` to `jointMetrics(strat, bench, 0, annualizationPeriods("crypto"))`.
- RED: `× traditional: alpha and the judged record use traditional periods` and `× a traditional book: the widget renders the alpha the Overview's 252 comparator block holds` / `AssertionError: expected 0.17778420143737375 to be close to 0.12274416099237859` / `Tests  2 failed | 19 passed (21)`
- Restore: cmp identical. GREEN: `Tests  21 passed (21)`.

### N12b - the dashboard's builder call without `assetClass`

- Neuter: the line `assetClass: props.bookAssetClass,` removed from `AllocationDashboardV2.tsx`.
- RED: `× a traditional book prints the 252 Sharpe` / `AssertionError: expected '5.59' to be '4.65' // Object.is equality` / `Tests  1 failed | 4 passed (5)`
- Restore: cmp identical. GREEN: `Tests  5 passed (5)`.

## Tests whose expectation changed

`src/__tests__/computed-at-reader-census.test.ts`, arm `every TypeScript reader of the column is classified, with an exact count and a pinned NULL arm`.

- RED: `stale: TS CENSUS row src/app/(dashboard)/allocations/AllocationDashboardV2.tsx computed_at (other-table, 1) names a pair the walk no longer finds`
- Reason: the dashboard no longer reads `analytics?.computed_at`. The stale row is removed; the reasons on the `computedAt` rows for the dashboard and the builder now name the curve time and the never-computed NULL arm (the builder's row had recorded the clock fallback as an adjacent defect). Counts of the other rows are unchanged.

No other existing test changed its expectation.

## Deviations from Plan

**1. [Rule 3 - Blocking] `computed_at` reader census row updated.** As above. Commit `f6479022a`.

**2. [Premise note, N12] The record's period count is not observable in output.** `figureRecord` consults `crypto` only when `observations` is a number, and this widget passes `observations: null`. N12 as the plan words it could not go RED on a rendered figure, so the traditional arm also reads the argument the widget passes (`vi.mock` of `@/lib/figure-gate` that passes through to the real functions). Both sites still read the one value, as the plan asks.

**3. Extra neuter N12c** for the other one-site move.

**4. Two commits per task** (failing test, then implementation), following the TDD cycle. Commits were made straight on `phase-293-bookperf` (isolation `none`), so the per-agent branch allow-list did not apply.

## Founder-facing copy

None new. The Terms row `Factsheet computed` shows the curve's compute day, or the shipped `—`.

## Known Stubs

None. `keyContributions` has no reader by design; plan 09 adds it.

## Threat Flags

None. No new query, endpoint or table. T-293-11 is covered by N10, N12, N12c and the closed `z.enum`; T-293-12 by N11.

## Flagged assumptions and open questions

- Legs include departed history, so a pure-MT5 book whose history holds a crypto key stays on 365 (CONTEXT).
- A BTC-denominated MT5 account keeps 252 (founder question, default taken).
- A pure-MT5 book stays on 365 until a nightly compose has written `return_legs` and this PR is merged; whether PROD rows carry it today was not measured here.
- The glance still reads `liveBaselineMetrics` until plan 05, so the glance and the factsheet can show different Sharpe values until then, as before this plan.
- `node_modules` in this worktree may be older than `package.json`; no type or test error came from it here.
- Branch not pushed; no PROD or TEST access; no Docker.

## Self-Check: PASSED

- Files present: the new freshness test, `queries.ts`, the builder.
- Commits `e02096f98`, `3fe0d5461`, `fe6e5fd47`, `f6479022a` are ancestors of HEAD.
