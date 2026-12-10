---
phase: 283-factsheetpanels-the-factsheet-s-advanced-disclosure-carries
plan: 06
subsystem: factsheet
tags: [factsheet, benchmark, greeks, one-source, selector, refactor, proof-01]
requires: [283-02]
provides:
  - "benchmarkJointState: the rail's four-state Benchmark section decision (native-unit, joint with flat-leg reason and annualization note, paired floor, none), src/app/factsheet/[id]/v2/benchmark-joint-state.ts"
  - "relativeFiguresShown: the KPI strip's alpha/IR show-or-dash predicate"
  - "jointAnnualizationNote and UNKNOWN_RECORD, moved out of MetricsColumn and exported"
affects: [283-09]
tech-stack:
  added: []
  patterns:
    - "one pure module owns a decision several surfaces read; callers only map it onto markup"
key-files:
  created:
    - src/app/factsheet/[id]/v2/benchmark-joint-state.ts
    - src/app/factsheet/[id]/v2/benchmark-joint-state.test.ts
  modified:
    - src/app/factsheet/[id]/v2/MetricsColumn.tsx
    - src/app/factsheet/[id]/v2/FactsheetView.tsx
key-decisions:
  - "The module sits beside its callers in the factsheet v2 directory and imports nothing from MetricsColumn.tsx, so neither the rail nor the plan 283-09 panel creates an import cycle"
  - "relativeFiguresShown takes headlineWithheld as a computed boolean (the caller passes isHeadlineWithheld(...)), so the module stays free of the data-quality imports; the result is the negation of the strip's suppressRelative || relativeWithheld"
metrics:
  tasks: 2
  completed: 2026-12-10
status: complete
commits: 2
plan_head_before: 058c4d1c2613e71d4c04554ff99367aed3237080
plan_head_after: 960409edd9bf8369fa4b7443cd1c718a6b4d23d4
actuals:
  tokens: 6500
  tasks: 2
  commits: 2
---

# Phase 283 Plan 06: the one source for the benchmark greeks Summary

The rail's Benchmark section and the KPI strip's alpha/IR cells now decide from one pure module, with every sentence and every gate unchanged, so the plan 283-09 greeks table can call the same two functions and never re-derive a figure.

## What was built

- `benchmarkJointState(input)` returns `{ title, joint, reason?, reasonTestId, annualizationNote? }` or null, in the same arm order as the old inline `benchmarkSection`: native unit, computed joint (whole-record withhold nulls it and prints nothing; flat leg picks `flatLegReason("record" | "range")`; the annualization note), paired floor (`pairedFloorReason`), none.
- `relativeFiguresShown(input)` is the strip's predicate, hoisted verbatim: suppressed when a mark-to-market or smoothed basis lacks its bundle, dashed on a withheld headline at full history without leverage, and inside a range only when the range itself is withheld.
- `MetricsColumn.benchmarkSection` is now a thin map from the state onto `BenchmarkMetricsBody`; no reason sentence remains inline there. `KpiStrip` computes `relativeShown` once and uses it in the alpha/IR `shown`, the flat-leg line and the annualization line.
- 18 exact-text tests in `benchmark-joint-state.test.ts`, with expected sentences built from the same reason helpers the rail calls.

## Verification

- `npm run test -- benchmark-joint-state.test.ts`: 1 file, 18 tests passed.
- The 15 files of Task 2's verify list: `Test Files 15 passed (15)`, `Tests 475 passed (475)`. No existing test file was edited.
- `npm run typecheck`: exit 0.
- `eslint` over the four touched files: 0 errors, 1 warning (`nativeUnitReason` imported but unused in `MetricsColumn.tsx`). That import was already unused at the base commit (its only occurrence was the import line); left alone as out of scope.
- Acceptance greps: `export function benchmarkJointState`, `relativeFiguresShown`, `jointAnnualizationNote` each present in the module; `from "./MetricsColumn"` count in the module is 0; `benchmarkJointState(` is in `MetricsColumn.tsx`; `relativeFiguresShown(` is in `FactsheetView.tsx`; `^function jointAnnualizationNote` is gone from `MetricsColumn.tsx`.
- Whole `src/app/factsheet/[id]/v2` directory (140 files, 2083 tests), run four times. Runs 1 and 2 each showed 2 to 3 failures in files this plan does not change or that passed immediately in isolation (run 1: `FactsheetBody.advanced`, `FactsheetView.headline-coverage` Test E, `TradesAndPositionsPanel` dollar gate; run 2: `headline-coverage` Test E and a `TradesAndPositionsPanel` unit-view arm). Those three files re-run in isolation: 3 files, 256 tests passed. Run 3 showed no FAIL line. Run 4 (output captured to a file): `Test Files 140 passed (140)`, `Tests 2083 passed (2083)`. I read these as load-dependent flakes (the failing set changes between runs and passes alone), not as an effect of this plan, but I did not prove that by running the base commit under the same load.

## PROOF-01 records

Backups were taken with `cp` to the session scratchpad outside the repo, restored with `cp`, and compared with `cmp`. No git checkout, restore or stash was used.

**Record 1: module absent (RED before the module existed)**
- Edit: none; the test file was written first, the module did not exist.
- Command: `npm run test -- "src/app/factsheet/[id]/v2/benchmark-joint-state.test.ts"`
- RED: `Error: Failed to resolve import "./benchmark-joint-state" from "src/app/factsheet/[id]/v2/benchmark-joint-state.test.ts". Does the file exist?` (`Test Files 1 failed (1)`, `Tests no tests`)
- GREEN after creating the module: `Test Files 1 passed (1)`, `Tests 18 passed (18)`.

**Record 2: whole-record withhold (neutered selector)**
- Edit: in the joint arm, `joint: wholeRecordWithheld ? null : block.joint,` became `joint: block.joint,`.
- Command: same single-file command.
- RED: `FAIL ... benchmarkJointState > joint arm: a whole-record withhold nulls the joint and prints no reason or note` / `AssertionError: expected { alpha: 0.05, beta: 0.4, …(3) } to be null` / `Tests 1 failed | 17 passed (18)`.
- Restore: `cp` from backup, `cmp` printed `CMP-OK`.
- GREEN: `Test Files 1 passed (1)`, `Tests 18 passed (18)`.

**Record 3: Neuter A, flat-leg reason dropped from the selector**
- Edit: `reason: block.flatLeg && !wholeRecordWithheld ? flatLegReason(selected ? "range" : "record") : undefined,` became `reason: undefined,`.
- Command: `npm run test -- "src/app/factsheet/[id]/v2/FactsheetBody.flat-leg.test.tsx"`
- RED: `Failed Tests 2`; first: `FAIL ... FactsheetBody.flat-leg.test.tsx > a flat strategy leg on the factsheet (D-04, B13), Section IV > exactly one reason line in Section IV: the flat-leg sentence, never the floor's` / `AssertionError: expected  to have a length of 1 but got +0`; second: `... the KPI strip > BTC active: α and IR read "—" in the primary colour and one strip line carries the sentence`.
- Restore: `cp`, `cmp` printed `CMP-OK-A`.
- GREEN: `Test Files 1 passed (1)`, `Tests 13 passed (13)`.

**Record 4: Neuter B, `relativeFiguresShown` ignores `headlineWithheld`**
- Edit: `const relativeWithheld = (!selected || rangeWithheld) && !leverageApplied && headlineWithheld;` became `... && !leverageApplied && false && headlineWithheld;`.
- Command: `npm run test -- "src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx" "src/app/factsheet/[id]/v2/FactsheetView.kpistrip.test.tsx"`
- RED: `Failed Tests 3`; first: `FAIL ... FactsheetView.headline-coverage.test.tsx > D-15 — a Withheld strip shows no alpha or IR figure (review WR-04) > Test A: a Withheld row with a comparator reads nine em-dashes, alpha and IR with no tone, under the unchanged note` / `AssertionError: expected [ '—', '—', '—', '—', '—', '—', …(3) ] to deeply equal [ '—', '—', '—', '—', '—', '—', …(3) ]`; others: Test D (D-15 with D-14) and Test F (a Withheld row shows no line and dashes alpha and IR).
- Restore: `cp`, `cmp` printed `CMP-OK-B`.
- GREEN: `Test Files 2 passed (2)`, `Tests 258 passed (258)`.

## Deviations from Plan

None to the code. Two notes:
- The `relativeFiguresShown` input takes `headlineWithheld` as a boolean, as the plan specified; the strip passes `isHeadlineWithheld(payload.dataQuality, basis)`. The old code evaluated that call lazily after `!leverageApplied`; it is a pure function, so there is no behaviour difference.
- `UNKNOWN_RECORD` is exported (the plan said "moved"), because `MetricsColumn.tsx` still uses it on one other line (the unreadable bench note) and imports it from the module.

## Limits

- `node_modules` is a symlink to a shared install slightly older than this branch's lockfile (next 16.4.2 vs 16.5.0, knip 6.41 vs 6.44). The gates run here (vitest on jsdom components, tsc, eslint) do not call into next or knip behaviour, but I did not run anything that would show whether the drift matters.
- The plan 283-09 pin that the greeks table prints the same text as the rail and the strip is not part of this plan; the table does not exist yet.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path, file access or schema change.

## Self-Check: PASSED

- `src/app/factsheet/[id]/v2/benchmark-joint-state.ts` and `.test.ts` exist.
- Commits `dec2a68a8` and `960409edd` are ancestors of HEAD.
