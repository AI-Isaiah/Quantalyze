---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
plan: 02
subsystem: ui
tags: [react, allocations, kpi-strip, scenario-composer, copy]

requires:
  - phase: 167.1.2.2
    provides: the blank-slate Scenario surface and the booked tile-copy defect
provides:
  - KpiStrip `blankSlate` prop and BLANK_SLATE_SUB constant (scenario mode)
  - ScenarioComposer `isBlankSlate` predicate, the one answer plan 282-03 reads for the factsheet slot
affects: [282-03]

actuals:
  tokens: 9000
  tasks: 2
  commits: 1
plan_head_before: 9066b397d90de34ea8e7e96dac5f6fa0ecbe6e4a
plan_head_after: bf7c878d6b61ce6b347ac79cc7904c641f68ec67

tech-stack:
  added: []
  patterns:
    - "Copy that could trip the census is a module constant, never an inline JSX attribute"
    - "A tile gate takes an explicit boolean from the owner of the predicate; the leaf never re-derives it"

key-files:
  created:
    - src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx
  modified:
    - src/app/(dashboard)/allocations/components/KpiStrip.tsx
    - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
    - src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx

key-decisions:
  - "blankSlate is true iff engineSet.strategies.length === 0, computed once in ScenarioComposer; never isBlankMode or the live book's snapshotCount"
  - "Precedence in scenario mode: blank slate, stale, warm-up, cell default (Avg |rho| pending line included)"
  - "A blank slate also skips the live-cell impossible-drawdown Sentry report, because that cell prints a dash, not the live figure"

requirements-completed: [COPY-01]

coverage:
  - id: D1
    description: "On a blank-slate Scenario all four blend tiles read a dash with 'Add strategies to the scenario first.', no delta pill, no tone, no warm-up line"
    requirement: COPY-01
    verification:
      - kind: unit
        ref: "src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx#blank slate: all four tiles read"
        status: pass
      - kind: unit
        ref: "src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx#no tone on a blank slate"
        status: pass
    human_judgment: false
  - id: D2
    description: "Precedence: blank slate outranks stale, warm-up and the Avg |rho| pending line; a scenario with strategies under 30 days keeps the warm-up line; live mode ignores the prop"
    requirement: COPY-01
    verification:
      - kind: unit
        ref: "src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx#blank slate outranks stale"
        status: pass
      - kind: unit
        ref: "src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx#strategies but under 30 days keeps the warm-up line"
        status: pass
      - kind: unit
        ref: "src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx#live mode ignores blankSlate"
        status: pass
    human_judgment: false
  - id: D3
    description: "The composer hands one explicit boolean: true for zero engine units (forced or chosen blank, nothing added), false for one added strategy, a per-key book (even under 30 days) and an all-excluded book"
    requirement: COPY-01
    verification:
      - kind: unit
        ref: "src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx#ScenarioComposer — blank slate (COPY-01)"
        status: pass
    human_judgment: false

duration: 35min
completed: 2026-12-14
status: complete
---

# Phase 282 Plan 02: Blank-slate blend tiles Summary

**A Scenario with no strategy in it now reads a dash and "Add strategies to the scenario first." on all four blend tiles (YTD TWR, Sharpe, Max DD 12m, Avg |rho|), driven by one `isBlankSlate` boolean in the composer and an explicit `blankSlate` prop on `KpiStrip`.**

## Performance

- **Duration:** about 35 min
- **Tasks:** 2 (Task 1 tracer, Task 2 precedence/edge arms and neuters)
- **Files modified:** 4 (1 created)

## Accomplishments

- `KpiStrip` gets `blankSlate` (scenario mode only, default false) and `BLANK_SLATE_SUB`. The blank slate is the first rung of `resolveSub` and `resolveAvgRhoSub`, closes the scenario gate, prints `—`, carries no tone and no delta pill. Live mode ignores it (innerHTML identical with and without the prop).
- `ScenarioComposer` computes `isBlankSlate = engineSet.strategies.length === 0` once and passes `blankSlate={isBlankSlate}`. It does not read `isBlankMode` or `snapshotCount`; a per-key book at `snapshotCount: 5` stays false.
- The new string is a module constant, so the copy census is untouched (`git diff` of `copy-census.test.ts` and `scripts/copy-census` is empty).

## Task Commits

1. **Task 1 (tracer) and the arms of Task 2** - `bf7c878d6` (feat). The KpiStrip arms, the composer arms and the implementation went into one commit because the Task 2 arms pin behaviour Task 1 already built and needed no production change.
2. **Task 2** - no separate commit: every Task 2 arm was written alongside Task 1 and passed on first run; Task 2's remaining work was the PROOF-01 neuters (all restored byte-identical, nothing to commit) and the wider verification below.

**Plan metadata:** the SUMMARY commit follows this file.

## Decisions Made

- The KpiStrip live-cell impossible-drawdown report is skipped on a blank slate (`!blankSlateActive` on `liveCellImpossible`): the cell prints a dash there, so a Sentry report about a figure that is not shown would be noise. Not in the plan; a consequence of printing no live figure.
- Tone is suppressed by passing `null` to `valueColorClass` (existing function, no change to it).

## Deviations from Plan

None - plan executed exactly as written. No pre-existing test needed either of the two permitted edits: no assertion pinned the mocked strip's exact prop set, and `ScenarioComposer.added-metrics.test.tsx` was not modified.

**Total deviations:** 0.

## PROOF-01 records

Environment note: `node_modules` is the symlinked phase install, so `npm ci` was skipped. Backups lived under the session scratchpad (`.../scratchpad/p02/`), restored with `cp`, verified with `cmp`. No git checkout, restore or stash was used.

Command for every record below:

```
npx vitest run "src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx" "src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx" -t "COPY-01"
```

### Task 1 pre-fix RED (neuter = HEAD copies of `KpiStrip.tsx` and `ScenarioComposer.tsx` via `git show HEAD:<path>`, new tests in place)

First RED lines naming the arms:

```
 FAIL  |jsdom| .../KpiStrip.blank-slate.test.tsx > KpiStrip — blank-slate Scenario (COPY-01) > blank slate: all four tiles read — with the add-strategies sub-line, no delta pill, no warm-up
 FAIL  |jsdom| .../ScenarioComposer.test.tsx > ScenarioComposer — blank slate (COPY-01) > COPY-01 blank slate: forced blank with nothing added passes blankSlate true
AssertionError: expected undefined to be true // Object.is equality
 Test Files  2 failed (2)
      Tests  9 failed | 2 passed | 490 skipped (501)
```

Restore: `cp` of both fixed files, `cmp` of each: `cmpK=0`, `cmpC=0` (no output, exit 0). GREEN:

```
 Test Files  2 passed (2)
      Tests  11 passed | 490 skipped (501)
```

### Neuter A (KpiStrip gate): `const blankSlateActive = false && mode === "scenario" && blankSlate;`

```
 FAIL  |jsdom| .../KpiStrip.blank-slate.test.tsx > KpiStrip — blank-slate Scenario (COPY-01) > blank slate: all four tiles read — with the add-strategies sub-line, no delta pill, no warm-up
 FAIL  ... > blank slate outranks stale: every cell carries the blank-slate line, not the stale line
 FAIL  ... > blank slate outranks warm-up and the Avg |ρ| pending line
 FAIL  ... > no tone on a blank slate: no value carries the positive or negative class
AssertionError: expected <div …(1)></div> to be null
 Test Files  1 failed | 1 passed (2)
      Tests  4 failed | 7 passed | 490 skipped (501)
```

`cmp=0`, then `Test Files  2 passed (2)` / `Tests  11 passed | 490 skipped (501)`.

### Neuter B (precedence): blank-slate rung moved below the stale rung in both `resolveSub` and `resolveAvgRhoSub`

```
 FAIL  |jsdom| .../KpiStrip.blank-slate.test.tsx > KpiStrip — blank-slate Scenario (COPY-01) > blank slate outranks stale: every cell carries the blank-slate line, not the stale line
 Test Files  1 failed | 1 passed (2)
      Tests  1 failed | 10 passed | 490 skipped (501)
```

`cmp=0`, then `Test Files  2 passed (2)` / `Tests  11 passed | 490 skipped (501)`.

### Neuter C (composer predicate): `const isBlankSlate = false;`

```
 FAIL  |jsdom| .../ScenarioComposer.test.tsx > ScenarioComposer — blank slate (COPY-01) > COPY-01 blank slate: forced blank with nothing added passes blankSlate true
AssertionError: expected false to be true // Object.is equality
 FAIL  ... > COPY-01 one added strategy passes blankSlate false      (its first assertion, blankSlate true before adding)
 FAIL  ... > COPY-01 a book holder who chooses blank with nothing added gets blankSlate true
 Test Files  1 failed | 1 passed (2)
      Tests  3 failed | 8 passed | 490 skipped (501)
```

`cmp=0`, then `Test Files  2 passed (2)` / `Tests  11 passed | 490 skipped (501)`.

### Neuter D (wrong predicate, the day-count shape): `const isBlankSlate = snapshotCount !== null && snapshotCount < 30;`

```
 FAIL  |jsdom| .../ScenarioComposer.test.tsx > ScenarioComposer — blank slate (COPY-01) > COPY-01 blank slate: forced blank with nothing added passes blankSlate true
AssertionError: expected false to be true // Object.is equality
 FAIL  ... > COPY-01 one added strategy passes blankSlate false
 FAIL  ... > COPY-01 a book holder who chooses blank with nothing added gets blankSlate true
 FAIL  ... > COPY-01 a per-key book gets blankSlate false (the day count is not the predicate)
AssertionError: expected true to be false // Object.is equality
 Test Files  1 failed | 1 passed (2)
      Tests  4 failed | 7 passed | 490 skipped (501)
```

`cmp=0`, then `Test Files  2 passed (2)` / `Tests  11 passed | 490 skipped (501)`. The per-key-book arm (`snapshotCount: 5` with a unit) is the one that distinguishes the day count from "no strategy"; no extra arm was needed.

## Verification run (all at HEAD `bf7c878d6`)

- KpiStrip files (blank-slate, test, warmup, scenario, pair-coverage) plus `copy-census.test.ts`: 6 files, 84 tests passed.
- ScenarioComposer.test, .added-metrics, .constituent-figure-gate, .d11, .save and `scenario-shared-window.test.tsx`: 6 files, 612 tests passed.
- `AllocationsTabs` suites: 8 files, 144 tests passed.
- `npx tsc --noEmit`: no output. eslint on the three changed source/test files: no output.
- Acceptance greps: `BLANK_SLATE_SUB` 6, `blankSlate` 12 in KpiStrip.tsx; `isBlankSlate` 2 in ScenarioComposer.tsx; copy-census and the three existing KpiStrip test files have an empty diff against the base.

## Issues Encountered

One test fixture detail: the all-excluded arm needs an `apiKeys` row for the per-key unit, or no per-source switch renders. Fixed in the arm (the switch name `Include Binance — Main desk in projection` matches the existing DSRC-03 suite's idiom).

## Known Stubs

None.

## Threat Flags

None. T-282-04 (a live-book value reading as a scenario figure) is mitigated and proven by neuters A to D.

## Next Phase Readiness

Plan 282-03 can read `isBlankSlate` for the factsheet slot; it edits the same two composer files, so it must sequence after this plan's merge.

## Self-Check: PASSED

- `src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx` exists.
- Commit `bf7c878d6` is an ancestor of HEAD.
- `git rev-list --count 9066b397d..HEAD` was 1 at SUMMARY write time (the SUMMARY commit makes it 2).
