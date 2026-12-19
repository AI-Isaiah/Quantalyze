---
phase: 283-factsheetpanels-the-factsheet-s-advanced-disclosure-carries
plan: 08
subsystem: factsheet
tags: [factsheet, comparator, benchmark, vrob-03, proof-01]
requires: [283-01, 283-05, 283-06]
provides:
  - "CoveredAlignment.oneDay: per-index flag, true when the value may enter the benchmark's own per-day statistics (seven-day calendars drop bridged moves; Monday-to-Friday calendars keep every non-null value)"
  - "buildComparatorBlock splits per-day statistics (one-day values) from level figures (every covered value)"
  - "yearlyFromCumulative: calendar-year returns read from the comparator's cumulative level"
affects: [283-09]
tech-stack:
  added: []
  patterns:
    - "one flag decided once at the alignment root, from the calendar it is handed; no consumer branches on the comparator"
key-files:
  created:
    - src/lib/factsheet/comparator-block.one-day.test.ts
  modified:
    - src/lib/factsheet/align.ts
    - src/lib/factsheet/align.test.ts
    - src/lib/factsheet/comparator-block.ts
    - src/lib/factsheet/build-payload.ts
    - src/lib/factsheet/types.ts
    - src/lib/factsheet/build-payload.benchmark-opt.test.ts
    - src/app/factsheet/[id]/v2/DistributionPanels.tsx
    - src/app/factsheet/[id]/v2/MetricsColumn.tsx
    - src/app/factsheet/[id]/v2/EoyComparatorCoverage.test.tsx
    - src/app/factsheet/[id]/v2/MetricsColumn.signed-zero.test.tsx
key-decisions:
  - "The seven-day versus Monday-to-Friday scope is decided once in alignCoveredReturns (calendar.every(Boolean)); SPX, GLD and IEF keep their own statistics exactly because the calendar has no holiday list"
  - "The vol-matched curve and every other level figure still compound every covered value, so the overlay stays on BTC's close level across a missing stored day"
metrics:
  tasks: 2
  completed: 2026-12-10
status: complete
actuals:
  tokens: 21000
  tasks: 2
  commits: 6
plan_head_before: 4bccab727f9cbad764a93e231f64f27c390f7493
plan_head_after: 9d61ccde7f622c2368e9af555a6ecd312ca6664c
---

# Phase 283 Plan 08: the benchmark's own per-day statistics from one-day moves Summary

BTC's own volatility, Sharpe, Sortino, win rate, profit factor, rolling series, 1y rolling series and vol-match scale are built from exactly-one-day returns, so the move bridged across a missing stored close no longer counts as one day. SPX, GLD and IEF own figures are unchanged, and every level figure still builds from closes.

## What was built

- `align.ts`: `CoveredAlignment.oneDay` (required). Index 0 is true exactly when `returns[0]` is set. At k >= 1, on a seven-day calendar it is true when every point compounded into index k passes plan 283-01's `isOneDayMove`; on any other calendar it is true for every non-null value. `returns`, `paired`, `through` and `coveredToEnd` are untouched. JSDoc gained a "ONE-DAY FLAG" paragraph.
- `build-payload.ts`: `unavailableAlignment` carries `oneDay` all false; the strategy-leg `stratAl` carries all true (type-required, `pairedCorr` does not read it).
- `comparator-block.ts`: `levelSummary` (every covered value) and `daySummary` (one-day values). `summaryOf(level, day)` takes `ann_vol`, `sharpe`, `sortino`, `win_rate`, `profit_factor` from `day` (NaN when there is none, the dash idiom) and the rest from `level`. `summarySince` follows. The vol-match scale reads `daySummary.ann_vol` while the curve compounds `coveredReturns`. `rollingVol`, `rollingSharpe`, `rollingSortino` and the three 1y series run over the one-day values. `toAlignment` marks every non-null value of a plain array one-day, so plain-array callers are byte-identical. `dailyReturns` is `oneDaySeries`.
- `yearlyFromCumulative(cumulative, dates)` exported: last finite level in a year over the last finite level before it (1 when none), minus one; a year with no finite level is absent.
- `EndOfYearBarsPanel` and `EoyReturnsPanel` read `yearlyFromCumulative`. Their `hasBench` condition (presence of `dailyReturns`) is unchanged. `types.ts` `dailyReturns` doc rewritten.

## `dailyReturns` reader census (`git grep -n -a "dailyReturns" -- src/app/factsheet src/lib/factsheet`)

| Reader | Reads | After this plan |
|---|---|---|
| `HistogramChart.tsx` (benchmark overlay, `cmp.dailyReturns?.[i]`) | per-day | inherits: a bridged move is null, never plotted as one day |
| `chart-configs.ts` Daily Returns bars (`comparatorField: "dailyReturns"`) | per-day | inherits |
| `EndOfYearBarsPanel` | level | moved to `yearlyFromCumulative(vcmp.cumulative, view.dates)`; keeps `Array.isArray(vcmp.dailyReturns)` as its has-comparator condition |
| `EoyReturnsPanel` | level | moved to `yearlyFromCumulative(cmp.cumulative, view.dates)`; same condition |

No other comparator-block reader exists (the remaining hits are strategy returns, the allocator and composite read paths, and prose). No consumer is recorded as a known limit: none was found that cannot take the split.

## Verification (all run in this worktree)

- `npm run test -- src/lib/factsheet/align.test.ts src/lib/factsheet/comparator-block.one-day.test.ts src/lib/factsheet/comparator-block.coverage.test.ts src/lib/factsheet/build-payload.test.ts`: 4 files, 71 passed (after Task 1). Plan 283-01's "VROB-03 overlay" describe in `comparator-block.coverage.test.ts` passes unmodified.
- Task 2 set (`EoyComparatorCoverage`, one-day, coverage, build-payload): 4 files, 65 passed.
- `git diff --exit-code HEAD -- src/lib/factsheet/__snapshots__/build-payload.test.ts.snap`: exit 0 after each task (no snapshot written, no `-u`). The three SC-4 snapshots are byte-identical.
- Wide run `npm run test -- src/lib/factsheet src/app/factsheet "src/app/(dashboard)/allocations"` (421 files): 7705 passed, 6 failed. Of the 6: `compute.conventions.test.ts` fixtures B and C (2, the known local-environment failure, identical on the base commit, untouched); 3 in `MetricsColumn.signed-zero.test.tsx` (fixed afterwards, see Deviations); 1 in `RiskTabPanel.book-series.test.tsx` (`var-expected-shortfall` element not found), which passed in isolation and did not fail in the earlier wide run on the same code, so it is a load-sensitive flake in a file this plan does not touch. After the fixture fix the two touched files passed together: 14 passed.
- `npm run typecheck`: no errors. `npm run lint`: 0 errors, 4 pre-existing warnings in files this plan does not touch; every `check-*` script printed OK.
- Environment note: `node_modules` is the main checkout's shared install (next 16.4.2 vs 16.5.0, knip 6.41 vs 6.44). Nothing run here depends on either (vitest, tsc, eslint, check-* scripts); no result is expected to differ.

## Deviations from Plan

### Existing arms updated

**1. [By design, plan Task 1 Step 5] `build-payload.benchmark-opt.test.ts`, "D-58 missing BTC day at k: k null, k+1 bridged in the series but unpaired, summary and joint exclude them"**
- Pins a seven-day comparator's own per-day figures over a fixture with a missing close (BTC missing 2026-03-04), so it moves by design. `win_rate` 0.4583333333333333 (44 / 96) became 0.4631578947368421 (44 / 95) and `ann_vol` 0.3391929968552185 became 0.3405680748022713, over the 95 one-day returns. Both literals were computed outside the project code by a standalone script that reproduces the seeded closes; the same script reproduces the previous 96-value literals (44 / 96 and 0.3391929968552184), which validates it. The arm's `a.returns` assertions (the bridged value stays in the series) and its joint assertions are unchanged. The sibling "dropped close" arm did not move (a dropped close yields no bridged point). Commit `c69bc208c`.

**2. [Rule 1, fixture decoupled from the level] `MetricsColumn.signed-zero.test.tsx`, `withFlatBench`**
- The helper overwrote only `btc.dailyReturns` with zeros so a bench year "compounds to 0"; the EoY table now reads `cumulative`, which the override left as the real builder wrote it, so 3 arms printed the real year instead of 0.00%. This is a hand-built block whose two series disagree, which no builder produces; it is not a level figure moving. The helper now also sets `cumulative: DATES.map(() => 1)` (the level matching zero returns). No expectation changed. The file is not in the plan's `files_modified` and not owned by plan 283-09. Commit `9d61ccde7`.

**3. [Rule 3, SC-5 gate] `comparator-block.one-day.test.ts`**
- `leverage-backbone-gates.test.ts` SC-5 flagged my SPX-unchanged arm's `compute(<series>.map(...))` call shape as a second leverage compute path. The arm now names its two arrays before calling `compute`. Commit `c69bc208c`.

No arm for SPX (or GLD, IEF) own figures moved, and no level figure (cumulative return, CAGR, Calmar, drawdown, `cumulative`, `volMatched`, EoY) moved. No consumer is recorded as a known limit.

## Facts recorded

- SPX's own statistics are unchanged: the SPX-unchanged arm (two market holidays, Mondays 2024-01-15 and 2024-02-19) asserts `dailyReturns` `toEqual` the alignment's `returns` and `summary.ann_vol` / `summary.sharpe` `toBe` `compute` over every non-null value at 252 periods. It was GREEN before the change and after, and RED under neuter E.
- The payload cache key bump of plan 283-03 covers the changed values (a seven-day comparator's own per-day figures and `dailyReturns` change where a stored close is missing); it is not bumped again here.
- `CoveredAlignment.oneDay` and `yearlyFromCumulative` never reach the payload; the SC-4 snapshots did not move.

## PROOF-01 records

Backups: `cp` of each file to the scratchpad before each neuter (`align.ts`, `comparator-block.ts` at Task 1; `comparator-block.ts`, `DistributionPanels.tsx`, `MetricsColumn.tsx` at Task 2); after each neuter `cp` back and `cmp` (no output, `CMP-OK`). No git checkout, restore or stash was used. Test commands: Task 1 `npx vitest run src/lib/factsheet/align.test.ts src/lib/factsheet/comparator-block.one-day.test.ts` (neuters B to D on the one-day file only); Task 2 `npx vitest run "src/app/factsheet/[id]/v2/EoyComparatorCoverage.test.tsx"`.

### Pre-fix RED (Task 1, on the base `4bccab727`, commit `e525ab2b7` carries the tests)

`Tests  6 failed | 19 passed (25)`. RED: align arms (`TypeError: Cannot read properties of undefined (reading '0')` on `a.oneDay`, `AssertionError: Target cannot be null or undefined.`), summary arm `AssertionError: expected 0.5374418968458673 to be close to 0.4596254693354674, received difference is 0.07781642751039991, but expected 5e-13`, rolling arm `AssertionError: expected 0.8780192564788334 to be null`, vol-match arm `AssertionError: expected 'BTC × 0.37' to be 'BTC × 0.44' // Object.is equality`. GREEN before the change, as the plan states: the fixture self-check, the level arm and the SPX-unchanged arm.

### Task 1 neuters

- **A (the flag):** in `align.ts` the seven-day test `if (sevenDay) {` became `if (false) {`, so `oneDay[k]` is `returns[k] != null` at k >= 1. RED: `Tests  4 failed | 21 passed (25)`; align arm `AssertionError: expected true to be false // Object.is equality`; summary arm `expected 0.5374418968458673 to be close to 0.4596254693354674`; rolling arm `expected 0.8780192564788334 to be null`; vol-match arm `expected 'BTC × 0.37' to be 'BTC × 0.44'`. Restore `cp` + `cmp` `CMP-OK`. GREEN: `Test Files  4 passed (4) / Tests  71 passed (71)`.
- **B (summary split):** `ann_vol` and `sharpe` in `summaryOf` taken from `b` instead of `day`. RED: `× summary: annualized volatility, Sharpe and win rate come from the one-day returns` with `AssertionError: expected 0.5374418968458673 to be close to 0.4596254693354674`, `Tests  1 failed | 5 passed (6)`. Restore `CMP-OK`. GREEN as above.
- **C (rolling):** `rollingVol: rollingOverCovered(oneDaySeries,` became `(benchReturns,`. RED: `× rolling: the window holding the bridged move counts only its one-day members; the bridged index has no value`, `AssertionError: expected 0.8780192564788334 to be null`, `Tests  1 failed | 5 passed (6)`. Restore `CMP-OK`.
- **D (level guard):** `levelSummary` computed from the one-day values. RED: `× level: the cumulative return and the cumulative curve still compound every covered value, the close ratio`, `AssertionError: expected 0.5394845360824745 to be close to 0.41237113402061865, received difference is 0.12711340206185584, but expected 5e-13`, `Tests  1 failed | 5 passed (6)`. Restore `CMP-OK`.
- **E (seven-day scope):** `if (sevenDay) {` became `if (true) {` (the one-day test on every calendar). RED: `× Monday-to-Friday calendar: a move over a weekday without a close (a market holiday) is kept, so the comparator's own figures do not move` (`AssertionError: expected false to be true // Object.is equality`) and `× SPX with two market holidays: dailyReturns is the alignment's series and the summary is compute over every covered value` (`AssertionError: expected 0.058337250607928846 to be 0.05929758491326848 // Object.is equality`), `Tests  2 failed | 23 passed (25)`. Restore `CMP-OK`.

### Task 2 (commit `2de3203e7` carries the RED arms)

Pre-fix RED: `× VROB-03 (283): a move bridged across a missing stored close is null in dailyReturns while the series keeps it`, `AssertionError: expected 0.016528925619834656 to be null`, `Tests  1 failed | 12 passed (13)`. The EoY table, bars and SPX arms were GREEN before the change (they are level guards).

- **F (bars compound dailyReturns again):** the HEAD loop restored in `EndOfYearBarsPanel`. RED: `× the EoY bars: the same figures`, `AssertionError: expected '+15.9%' to be '+17.9%' // Object.is equality`, `Tests  1 failed | 12 passed (13)`. Restore `CMP-OK`.
- **G (table compounds dailyReturns again):** the HEAD loop restored in `EoyReturnsPanel`. RED: `× the EoY table: 2025 = 132 / 112 - 1 and 2024 = 112 / 100 - 1, from the closes`, `AssertionError: expected '+15.94%' to be '+17.86%' // Object.is equality`. Restore `CMP-OK`.
- **H (full series back as dailyReturns):** `dailyReturns: oneDaySeries,` became `dailyReturns: benchReturns.slice(),` (`grep -a -c "dailyReturns: benchReturns.slice()"` 1 under the neuter, 0 after restore). RED: the dailyReturns arm, `AssertionError: expected 0.016528925619834656 to be null`. Restore `CMP-OK`.
- **I (ratio base):** in `yearlyFromCumulative`, `yearBase = lastBefore;` became `yearBase = c;`. RED: 6 arms (`+24.75%` for `+26.00%`, `+10.89%` for `+12.00%`, `+16.81%` for `+17.86%`, the table and bars arms, and the SPX arm: `× SPX (Monday-to-Friday): the 2025 year figure is close(01-31) / close(12-31) - 1 from the bundled closes`, `AssertionError: expected '+2.93%' to be '+2.70%' // Object.is equality`). Restore `CMP-OK`. GREEN after all restores: `Test Files  4 passed (4) / Tests  65 passed (65)`.

## Known Stubs

None.

## Self-Check: PASSED

- Files exist: `comparator-block.one-day.test.ts`, the edited sources, this summary.
- Commits `e525ab2b7`, `73c1edded`, `c69bc208c`, `2de3203e7`, `f2cdbd56b`, `9d61ccde7` are ancestors of HEAD.
- Acceptance greps: `oneDay` in `align.ts` 9 (>= 4), `aligned.oneDay` in `comparator-block.ts` 2, `oneDay:` in `build-payload.ts` 2, `VROB-03` in the one-day test 3 and in `EoyComparatorCoverage.test.tsx` 2, `yearlyFromCumulative(` in both panels 1 each, `export function yearlyFromCumulative` 1.
