---
phase: 283-factsheetpanels-the-factsheet-s-advanced-disclosure-carries
plan: 01
subsystem: factsheet-benchmark-pairing
tags: [VROB-03, btc-gap, alignCoveredReturns, pricesToDailyReturns, PROOF-01]
requires: []
provides:
  - "BenchmarkReturnPoint.prevDate (the stored close each return was measured from)"
  - "isOneDayMove (module-private, align.ts) and the day-one one-day rule in alignCoveredReturns"
affects: [283-08]
tech-stack:
  added: []
  patterns: ["fix at the root (the bridge stamps its source close; the aligner refuses a non-one-day move), never per consumer"]
key-files:
  created: []
  modified:
    - src/lib/factsheet/benchmark-source.ts
    - src/lib/factsheet/align.ts
    - src/lib/factsheet/align.test.ts
    - src/lib/factsheet/benchmark-source.test.ts
    - src/lib/factsheet/comparator-block.coverage.test.ts
    - src/app/(dashboard)/allocations/lib/scenario-benchmark.ts
    - src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts
key-decisions:
  - "A bridged day one is null and unpaired (not a kept-but-unpaired value), preserving the D-64 invariant paired[0] === (returns[0] !== null) (RESEARCH A8)"
  - "isOneDayMove walks the benchmark's OWN calendar, never 'previous calendar day', so SPX Friday-to-Monday stays one day (RESEARCH Pitfall 8)"
requirements-completed: [VROB-03]
status: complete
commits: 2
plan_head_before: 0cdb8e15b65fd9ec2643a4207366506f799aaf3b
plan_head_after: 2b4f54f09687c426adffa85222901a0b37a24799
actuals:
  tokens: 9000
  tasks: 2
  commits: 2
---

# Phase 283 Plan 01: VROB-03 BTC gap stamp Summary

A BTC return bridged across a missing stored day is no longer paired as one day's return at day one: `pricesToDailyReturns` stamps `prevDate`, and `alignCoveredReturns` refuses the point unless it is a one-day move on the benchmark's own calendar.

`commits: 2` counts the two task commits. The SUMMARY commit follows them and is not counted in `plan_head_after`.

## What changed

- `benchmark-source.ts`: required `prevDate: string` on `BenchmarkReturnPoint`, set to `prev.date` in `pricesToDailyReturns`. Bridge behaviour is unchanged (a missing close is still bridged, a dropped close still yields none). The two "Known limit" paragraphs are rewritten.
- `align.ts`: module-private `isOneDayMove(point, calendar)` (walk of the UTC days strictly between `prevDate` and `date`, false when any is a day on the benchmark's own calendar) as an extra conjunct of the day-one condition. The k >= 1 loop is untouched. JSDoc updated.
- `scenario-benchmark.ts`: comment lines only (`pairScenarioWithBtc` day-one bullet). The consumer inherits the fix through `alignCoveredReturns`.
- Tests: align day-one bridged arm, weekday (SPX) Friday-to-Monday arm, dropped-close day-one guard, consumer arm for `pairScenarioWithBtc`, prevDate arm, overlay-across-a-missing-day arm.

## Facts recorded (per plan success criteria)

(a) Consumers edited: `benchmark-source.ts`, `align.ts` (and a doc-only comment in `scenario-benchmark.ts`). Consumers that inherit the fix with test arms only: `pairScenarioWithBtc`, `computeBookAlphaBeta` in `AlphaBetaDecomposition.tsx`, `buildComparatorBlock`, the `build-payload.ts` comparator pairing. `convertNativeReturnsToUsd` loops k >= 1 and drops day 0 by design, so it is unaffected.

(b) After this plan alone, the comparator's OWN per-day statistics (daily-return summary, rolling volatility, Sharpe, Sortino, `dailyReturns`-derived figures) still carry a bridged value as one observation for seven-day comparators, because the series value at k >= 1 keeps the move since the last close (it keeps the overlay on level, D-58 amendment). Plan 283-08 closes this through an additive per-index flag (CONTEXT clarification 2026-12-09); it builds on `prevDate` and `isOneDayMove`.

(c) The TypeScript joint is now stricter than the stored Python alpha and beta: `_interval_matched_benchmark` in `analytics-service/services/metrics.py` receives returns, not closes, so it cannot tell a bridged return. Python is out of scope per CONTEXT. Also recorded, not booked (a LOW item, CLAUDE.md TODOS rule (a)): that helper's docstring carries two stale sentences about the TypeScript twin (comment-only Python note).

## PROOF-01 records

Command for every record (from the worktree root):
`npm run test -- src/lib/factsheet/comparator-block.coverage.test.ts src/lib/factsheet/benchmark-source.test.ts src/lib/factsheet/align.test.ts "src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts"`
(the two-file form `npm run test -- src/lib/factsheet/align.test.ts "src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts"` for the pre-fix records). Backups of `align.ts`, `benchmark-source.ts` and `scenario-benchmark.ts` were taken to the session scratchpad before any neuter; every restore was `cp` back then `cmp` (no output, printed `CMP-x-OK`).

### Pre-fix RED (Task 1; HEAD's source is the neuter, tests added first)

Command: the two-file form above, against the unmodified `align.ts` / `benchmark-source.ts`.

- Align arm, first RED line: `FAIL  |node| src/lib/factsheet/align.test.ts > alignCoveredReturns > day one whose previous close is missing: the bridged two-day move is not paired (VROB-03)` / `AssertionError: expected true to be false // Object.is equality`.
- Consumer arm, first RED line: `FAIL  |jsdom| src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts > pairScenarioWithBtc (SC12, D-68): the engine's three pairing rules > day one bridged across a missing BTC close is not paired (VROB-03)` / `AssertionError: expected [ '2024-01-03', '2024-01-04' ] to deeply equal [ '2024-01-04' ]`.
- Summary line: `Test Files  2 failed (2)` / `Tests  2 failed | 26 passed (28)` (the weekday arm passed at HEAD, as planned).
- GREEN after the fix: `Test Files  2 passed (2)` / `Tests  28 passed (28)`.

### Neuter A (overlay, factsheet cumulative)

- Edit: in `alignCoveredReturns`, immediately before `returns[k] = value;`, inserted `if (!closeSet.has(prev)) continue;` (skip an index whose previous strategy date is not a stored close).
- RED: `FAIL  |jsdom| src/lib/factsheet/comparator-block.coverage.test.ts > VROB-03 overlay: the cumulative BTC level across a missing stored day equals the close ratio > one stored day missing mid-span: cumulative at the last date is close(last) / close(base), written from the closes` / `AssertionError: expected 1.4425049102071412 to be close to 1.4593535749265427, received difference is 0.016848664719401496, but expected 5e-13`. Totals: `Tests  3 failed | 67 passed (70)`. Two existing arms also went RED (`a BTC close missing AT a strategy date ...` in align.test.ts, `a weekday benchmark against a Saturday window start ...` in comparator-block.coverage.test.ts).
- Restore: `cp` from backup; `cmp` printed nothing (`CMP-A-OK`).
- GREEN: `Test Files  4 passed (4)` / `Tests  70 passed (70)` (confirmed after restoring D, which re-restored align.ts last).

### Neuter B (overlay, Scenario level)

- Edit: in `btcLevelsFromCloses`, replaced `p.close / base` by compounding `pricesToDailyReturns(prices.slice(i0), ["2026-06-05"])` points from a level of 1 (importing `pricesToDailyReturns`).
- RED: `FAIL  |jsdom| src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts > btcLevelsFromCloses (D-66): the overlay is the close level, not compounded returns > has no point on a missing day or a dropped date, and every level is close / first close, after the dropped date too` / `AssertionError: expected 1.2100000000000002 to be 1.21 // Object.is equality`. Totals: `Tests  1 failed | 69 passed (70)`. Honest reading: the first failing assertion is the strict `toBe` equality (compounded floats differ from the close ratio by an ulp), which is the existing arm's own contract (`toBe(close / 100)`); it fails before reaching the dropped-date level assertion.
- Restore: `cp` from backup; `cmp` printed nothing (`CMP-B-OK`).
- GREEN: `Test Files  4 passed (4)` / `Tests  70 passed (70)`.

### Neuter C (prevDate stamp)

- Edit: in `pricesToDailyReturns`, `prevDate: prev.date` changed to `prevDate: cur.date`.
- RED, prevDate arm: `FAIL  |jsdom| src/lib/factsheet/benchmark-source.test.ts > pricesToDailyReturns > every point names the stored close it was measured from (prevDate): a bridged point names the earlier close, a dropped pair gives none (VROB-03)` / `AssertionError: expected [ { date: '2024-01-02', …(1) }, …(2) ] to deeply equal [ { date: '2024-01-02', …(1) }, …(2) ]`.
- RED, Task 1 align arm: `FAIL  |node| src/lib/factsheet/align.test.ts > alignCoveredReturns > day one whose previous close is missing: the bridged two-day move is not paired (VROB-03)` / `AssertionError: expected true to be false // Object.is equality`. The consumer arm went RED too. Totals: `Tests  3 failed | 67 passed (70)`.
- Restore: `cp` from backup; `cmp` printed nothing (`CMP-C-OK`).
- GREEN: `Test Files  4 passed (4)` / `Tests  70 passed (70)`.

### Neuter D (day-one rule)

- Edit: removed the `&& isOneDayMove(points[p0], calendar)` conjunct from the day-one condition.
- RED: `FAIL  |node| src/lib/factsheet/align.test.ts > alignCoveredReturns > day one whose previous close is missing: the bridged two-day move is not paired (VROB-03)` / `AssertionError: expected true to be false // Object.is equality`; the consumer arm also RED (`expected [ '2024-01-03', '2024-01-04' ] to deeply equal [ '2024-01-04' ]`). Totals: `Tests  2 failed | 68 passed (70)`.
- Restore: the first restore command was refused by the sandbox before running, so the file stayed neutered for one more run (that run is the second RED reading above, identical). The restore was then re-run: `cp` from backup, `cmp` printed nothing (`CMP-D-OK`).
- GREEN: `Test Files  4 passed (4)` / `Tests  70 passed (70)`.

After D the working tree held no neuter marker (`grep -a -c NEUTER` was 0 in all three files) and `git status` showed only the three test files, committed in Task 2.

## Verification

- Plan verify (4 files): `Test Files  4 passed (4)`, `Tests  70 passed (70)`.
- `npm run typecheck`: exit 0, no `error TS`.
- Wide plan verification `npm run test -- src/lib/factsheet "src/app/(dashboard)/allocations" "src/app/factsheet"`: `Test Files  1 failed | 411 passed (412)`, `Tests  2 failed | 7558 passed (7560)`. The two failures are `src/lib/factsheet/compute.conventions.test.ts` FROZEN snapshots for fixtures B and C, a last-digit float difference (`"skew": -0.11360716852722537` expected, `-0.11360716852722538` received). `compute.ts` imports only `figure-conventions` and `return-stats`, none of which this plan touches, so these are unrelated to VROB-03. They are most likely the shared `node_modules` drift or a runtime floating-point difference (the brief flags next/knip drift; vitest, react and typescript match), but I did not run the file against the base commit to confirm, so treat "pre-existing" as a strong inference, not a measurement. Not fixed (scope boundary).
- Other consumers run: `src/app/api/benchmark`, `src/app/scenario-share`, `src/lib/return-stats.sites-risk.test.ts`: 6 files, 189 tests passed.
- `scenario-benchmark.ts` diff against the base changes comment lines only (the neuter B edit and its import were restored byte-identical).

## Deviations from Plan

None to the code. Process notes:

1. The brief's plan-head ledger file under the git dir could not be written (the sandbox refuses writes outside the worktree), so `plan_head_before` is the base commit named in the brief and the commit count was measured as `git rev-list --count <base>..HEAD` = 2 after Task 2.
2. The pre-existing `compute.conventions` float-snapshot failures above are deferred, not fixed.

## Known Stubs

None.

## Threat Flags

None. The change tightens pairing; it adds no endpoint, auth path or schema.

## Self-Check: PASSED

- `src/lib/factsheet/benchmark-source.ts`, `align.ts`, the four test files: present.
- Commits `b8efb3aad` (Task 1) and `2b4f54f09` (Task 2) are ancestors of HEAD.
- `grep -a -c prevDate` in `benchmark-source.ts` >= 2, `grep -a -c isOneDayMove` in `align.ts` >= 2, `VROB-03` present in both align.test.ts and the pairing test.
