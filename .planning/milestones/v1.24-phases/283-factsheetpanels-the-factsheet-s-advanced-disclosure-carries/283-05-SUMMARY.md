---
phase: 283-factsheetpanels-the-factsheet-s-advanced-disclosure-carries
plan: 05
subsystem: factsheet
tags: [factsheet, rolling-correlation, comparator-block, chart-config, orphans, proof-01]
status: complete
requires: [283-02]
provides:
  - "ComparatorBlock.rollingCorr / rollingCorrPaired on the BTC block of every payload and basis view: Pearson over paired days only, fixed BENCHMARK_ROLLING_WINDOW_DAYS (90), null below MIN_PAIRED_OBSERVATIONS paired days"
  - "buildComparatorBlock(..., rollCorrWindowDays?) optional trailing parameter"
  - "ChartConfig.pinComparator and the exported ROLLING_CORR_CONFIG (not in CHART_CONFIGS), for plan 283-10"
  - "196-ORPHANS-01 R3 (13 chart tokens) and R4 (two minimum-history constants) deleted; BENCHMARK_ROLLING_WINDOW_DAYS now read"
affects: [283-10]
key-files:
  created:
    - src/lib/factsheet/comparator-block.rolling-corr.test.ts
    - src/app/factsheet/[id]/v2/TimeSeriesChart.pin-comparator.test.tsx
  modified:
    - src/lib/factsheet/comparator-block.ts
    - src/lib/factsheet/build-payload.ts
    - src/lib/factsheet/__snapshots__/build-payload.test.ts.snap
    - src/app/factsheet/[id]/v2/chart-configs.ts
    - src/app/factsheet/[id]/v2/TimeSeriesChart.tsx
    - src/components/charts/chart-tokens.ts
    - src/lib/min-history.ts
    - src/lib/sample-floor.ts
key-decisions:
  - "Window fixed at 90 with no 30-day fallback tier (conflict C5): the rollingBetaOverPaired loop is copied, its caller's pickRollingWindow choice is not"
  - "Per-window floor is MIN_PAIRED_OBSERVATIONS (10), the joint correlation cell's own floor, so a 2 to 9 point Pearson never prints"
  - "Pin is one additive ChartConfig option resolved at the single key-resolution site in TimeSeriesChart, not a fork of the chart"
metrics:
  tasks: 3
  commits: 3
  plan_head_before: 058c4d1c2613e71d4c04554ff99367aed3237080
  plan_head_after: f789b32505bb7c5060f293fa723c9c7939a01d23
actuals:
  tokens: 14000
  tasks: 3
  commits: 3
---

# Phase 283 Plan 05: rolling correlation with BTC, its pinned chart config, and the R3/R4 orphan deletions

The BTC comparator block of every factsheet payload now carries a 90-day rolling correlation with BTC, built in TypeScript beside Rolling β so it follows basis, leverage, the USD view and the zoom for free; a BTC-pinned `ROLLING_CORR_CONFIG` exists outside `CHART_CONFIGS`; and the 13 unread chart tokens and two unread minimum-history constants are gone.

## Commits

| Task | Commit | Subject |
|---|---|---|
| 1 | c42214cc9 | feat(283-05): the BTC comparator block carries a paired, fixed-window rolling correlation |
| 2 | eea82955a | feat(283-05): a BTC-pinned Rolling correlation chart config outside CHART_CONFIGS |
| 3 | f789b3250 | chore(283-05): delete the 13 unread chart tokens and two unread minimum-history constants |

## What was built

- `rollingCorrOverPaired` (module-private, `comparator-block.ts`): the `rollingBetaOverPaired` loop, statistic `pearson` from `@/lib/return-stats`, index null when the window holds fewer than `MIN_PAIRED_OBSERVATIONS` paired pairs; `pearson`'s null (flat leg) is never coerced to 0. `rollingCorrPaired` is the count of paired indices in the alignment. Both keys exist only when `rollCorrWindowDays` is passed; only the BTC call in `build-payload.ts` passes `BENCHMARK_ROLLING_WINDOW_DAYS`.
- `ROLLING_CORR_CONFIG`: title "Rolling correlation (90d) with BTC" and the UI-SPEC subtitle built from `BENCHMARK_ROLLING_WINDOW_DAYS`; `pinComparator: "btc"`; not a member of `CHART_CONFIGS`.
- `TimeSeriesChart`: `const cmpKey = config.pinComparator ?? activeCmpKey`; the series, regime overlay, subtitle and aria label all follow the pin. Unpinned configs are unchanged.
- Deleted from `chart-tokens.ts`: CHART_SURFACE, CHART_TRACK, CHART_NEUTRAL, four CHART_POSITIVE ramp steps, four CHART_NEGATIVE ramp steps, two CHART_TEXT_ON_LIGHT tokens, with their comment blocks. Deleted from `min-history.ts`: `CORRELATION_90D_MIN_DAYS`, `WORST_DRAWDOWNS_MIN_DAYS`; the `BENCHMARK_ROLLING_WINDOW_DAYS` JSDoc rewritten; the `sample-floor.ts` comment rewritten.

## Snapshot diff (three SC-4 whole-payload snapshots)

Expected RED before the re-pin (`npm run test -- src/lib/factsheet/comparator-block.rolling-corr.test.ts src/lib/factsheet/comparator-block.coverage.test.ts src/lib/factsheet/comparator-block.d14.test.ts src/lib/factsheet/build-payload.test.ts`):

```
     × single-key geometric payload is byte-identical (whole-payload pin) 44ms
     × composite arithmetic payload (metricsByBasis + markers) is byte-identical 21ms
     × ingestSource:'api' payload (synthesized panels) is byte-identical 25ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯⎯⎯⎯
```

Re-pin, that file only: `npm run test -- src/lib/factsheet/build-payload.test.ts -u` -> `Snapshots  3 updated`, `Tests  33 passed (33)`.

Additive check (the plan's node one-liner against the Step 0 copy of the starting tree's snapshot file): `snapshot diff additive: 3+3 keys stripped, rest byte-identical`. `grep -a -o '"rollingCorr":' ... | wc -l` prints 3.

`git diff --stat 5e80c0e34..HEAD -- src/lib/factsheet/__snapshots__/build-payload.test.ts.snap`:

```
 src/lib/factsheet/__snapshots__/build-payload.test.ts.snap | 6 +++---
 1 file changed, 3 insertions(+), 3 deletions(-)
```

`git diff --stat 5e80c0e34..HEAD -- src/lib/factsheet/build-payload.test.ts` prints nothing (no assertion in the `.ts` changed).

Per snapshot, the two inserted keys (all three are identical, each a 62-day series, shorter than the 90-day window, so the series is all null by construction):
1. `"rollingCorr":[null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null` ... and `"rollingCorrPaired":62`
2. `"rollingCorr":[null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null` ... and `"rollingCorrPaired":62`
3. `"rollingCorr":[null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null` ... and `"rollingCorrPaired":62`

Known limit: the three snapshots pin the keys' presence, length and the paired count, not a non-null value (the fixtures are 62 days). Values are pinned by `comparator-block.rolling-corr.test.ts`.

## PROOF-01 records

Each record: edit, command, RED line, byte-copy restore (`cp` back, then `cmp`), GREEN line. Backups were byte copies outside the repo; no git checkout, restore or stash was used.

**A. Unpaired days enter the window** (`comparator-block.ts`, in `rollingCorrOverPaired`: `if (aligned.paired[k] && b != null)` -> `if (b != null)`)
- Command: `npm run test -- src/lib/factsheet/comparator-block.rolling-corr.test.ts`
- RED: `× unpaired arm: a missing BTC close leaves the bridged day unpaired, null, and out of every window 4ms` / `AssertionError: expected 0.994448902725813 to be close to 1, received difference is 0.005551097274187011, but expected 5e-13` / `Tests  1 failed | 9 passed (10)`
- Restore: `cp <backup> comparator-block.ts && cmp <backup> comparator-block.ts` -> `CMP-OK`
- GREEN: `Test Files  1 passed (1)` / `Tests  10 passed (10)`

**B. Null correlation coerced to 0** (`out[i] = pearson(ws, wb);` -> `out[i] = pearson(ws, wb) ?? 0;`)
- RED: `× flat-leg arm: a constant strategy leg gives null at the window's end, never 0 4ms` / `AssertionError: expected +0 to be null` / `Tests  1 failed | 9 passed (10)`
- Restore and `cmp`: `CMP-OK`
- GREEN: `Test Files  1 passed (1)` / `Tests  10 passed (10)`

**C. Per-window floor lowered to 2** (`if (ws.length < MIN_PAIRED_OBSERVATIONS) continue;` -> `if (ws.length < 2) continue;`)
- RED: `× sparse-window arm: 9 paired days in a window give null, 10 give a finite value 3ms` / `AssertionError: expected 0.9929061437250367 to be null` / `Tests  1 failed | 9 passed (10)`
- Restore and `cmp`: `CMP-OK`
- GREEN: `Test Files  1 passed (1)` / `Tests  10 passed (10)`

**D. Pin ignored** (`TimeSeriesChart.tsx`: `const cmpKey = config.pinComparator ?? activeCmpKey;` -> `const cmpKey = activeCmpKey;`)
- Command: `npm run test -- "src/app/factsheet/[id]/v2/TimeSeriesChart.pin-comparator.test.tsx"`
- RED: `× draws the BTC rollingCorr series while the picker holds SPX, and names BTC not SPX 508ms` and `× still draws the BTC series with the picker on none 198ms`, each `AssertionError: expected 0 to be greater than 0`; `Tests  2 failed | 2 passed (4)`
- Restore and `cmp`: `CMP-OK`
- GREEN: `Test Files  1 passed (1)` / `Tests  4 passed (4)`

**E. Initial RED of the new tests before any source edit.** Task 1 test file at the plan's starting source: `Tests  7 failed | 3 passed (10)` (the three passes are the absent-key and window-pin arms, true by construction). Task 2 test file before `ROLLING_CORR_CONFIG` existed: `Tests  3 failed | 1 passed (4)`, `TypeError: Cannot read properties of undefined (reading 'title')`.

**F. Task 3 reference gates** (`git grep -q ... ; test $? -eq 1`). Pre-fix reading at the previous commit, `git grep -c -w <13 tokens> HEAD -- src scripts e2e ':!src/__tests__/display-sign-single-source.test.ts'`: `HEAD:src/components/charts/chart-tokens.ts:13`, exit 0 (RED). Constants gate pre-fix: 4 lines (`min-history.ts:20`, `min-history.ts:27`, `min-history.ts:32`, `sample-floor.ts:30`), exit 0 (RED). Post-fix: both `git grep -q` exit 1 (GREEN), as the gates require. No byte-restore applies: the gates are the deletion itself.

## Verification

- `npm run test -- src/lib/factsheet/comparator-block.rolling-corr.test.ts ...coverage ...d14 build-payload.test.ts`: 4 files, 65 tests passed.
- `npm run test -- "src/app/factsheet/[id]/v2/TimeSeriesChart.pin-comparator.test.tsx" ...unit-switch ...marks-start ...FactsheetView.rolling-gate`: 4 files, 65 tests passed.
- `npm run test -- src/__tests__/display-sign-single-source.test.ts src/components/charts src/lib/factsheet/comparator-block.rolling-corr.test.ts`: 11 files, 101 tests passed (the R5 census row for `chart-tokens.ts` passes at its existing count, no edit).
- `npm run typecheck`: exit 0.
- Wider sweep `npm run test -- src/lib/factsheet "src/app/factsheet/[id]/v2/TimeSeriesChart"`: 84 of 85 files pass, 2045 of 2047 tests. The 2 failures are in `compute.conventions.test.ts` (fixtures B and C, inline snapshots of `compute()`): `"skew": -0.11360716852722537` expected vs `-0.11360716852722538` received, a 1-ULP platform difference (macOS here, Linux CI) in a function this plan does not touch. Pre-existing and unrelated; not fixed (scope boundary).
- knip: `npx knip --include files,exports --reporter compact` prints 129 lines and none names `chart-tokens.ts`, `min-history.ts`, `sample-floor.ts`, `comparator-block.ts` or `chart-configs.ts`. Gated phase-wide in plan 283-10. Note the shared `node_modules` is a symlink to an install with knip 6.41 (lockfile says 6.44) and next 16.4.2 (lockfile 16.5.0); this reading could in principle differ on CI's knip, but the deleted symbols have no reader by `git grep`, which is install-independent.

## Deviations from Plan

None. The plan executed as written. (Worktree note: a compound `git` command line was refused by the sandbox once; commands were split. No effect on the output.)

## Auth gates

None.

## Known Stubs

None. `ROLLING_CORR_CONFIG` has no reader yet inside the app by design; plan 283-10 renders it.

## Threat Flags

None. No new endpoint, auth path, file access or schema change.

## Self-Check: PASSED

- FOUND: src/lib/factsheet/comparator-block.rolling-corr.test.ts, src/app/factsheet/[id]/v2/TimeSeriesChart.pin-comparator.test.tsx
- FOUND commits c42214cc9, eea82955a, f789b3250 (ancestors of HEAD)
- `grep -a -c rollingCorrOverPaired comparator-block.ts` = 2; `BENCHMARK_ROLLING_WINDOW_DAYS` in `build-payload.ts` = 2 and in `chart-configs.ts` = 5; `MIN_PAIRED_OBSERVATIONS` in `comparator-block.ts` = 5; `pinComparator` in `TimeSeriesChart.tsx` = 1
