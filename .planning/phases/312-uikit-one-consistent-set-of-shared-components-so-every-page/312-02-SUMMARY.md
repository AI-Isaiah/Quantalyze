---
phase: 312-uikit
plan: 02
status: complete
completed: 2026-12-23
---

# 312-02: colours, chart lines, focus rings

## What was built
- Stock Tailwind colours and weak accent rings are gone from every file no held PR and no page phase edits. The lint refuses both.
- One palette of eight for strategy lines, used by both charts.
- Mandate sliders show focus; a medium insight is a hollow dot.

## How it was checked
- `strategy-palette.test.ts` measures the distances. Putting the loss red back turns four arms red.
- Review found three user-facing contrast faults in the first version (ring on filled buttons, red and amber dots, sliders). Fixed.

## Left open
- `admin/compute-jobs`, `TailRisk` and `PercentileRankBadge` are exempt until Phases 315 and 314 replace them.

## PROOF-01 log
Each line: the file edited, the edit, the test run, the result. Every file was copied first, put back with `cp`, and `git status` was clean afterwards. The untouched tree passes the same files (303 and 498 tests).

| Gate | Neuter | Test file | Red |
|---|---|---|---|
| palette | `utils.ts`: one line set to the loss red | strategy-palette | 4 of 14 |
