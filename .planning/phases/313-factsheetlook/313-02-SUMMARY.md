---
phase: 313-factsheetlook
plan: 02
subsystem: factsheet
tags: [typography, copy, tear-sheet, print]
status: complete
requires:
  - "charts at their real width (313-01)"
provides:
  - "the data-notes block, one panel heading style, upright caveats"
  - "a headline strip whose columns follow its longest figure"
  - "a tear sheet that prints its address, document number and page numbers"
affects: []
key-files:
  created:
    - src/app/factsheet/[id]/v2/page-type.test.tsx
  modified:
    - src/app/factsheet/[id]/v2/FactsheetView.tsx
    - src/app/factsheet/[id]/v2/MetricsColumn.tsx
    - src/app/factsheet/[id]/tearsheet/page.tsx
key-decisions:
  - "columns are chosen from the longest figure, so no figure is shrunk, cut or broken"
  - "no loading.tsx on /factsheet/[id]: it would answer 200 for a strategy that does not exist"
requirements-completed: []
completed: 2026-12-23
---

# Phase 313 Plan 02: the page and the tear sheet Summary

Caveats are upright 12 px text, notes about the data sit in one block under the masthead, the wording is plain, and the tear sheet says where it came from. No headline figure breaks and no headline label is cut.

## Added while executing

- The coordinator reported "-19.1%" on two lines and "CUM. RETU…" on the live tear sheet at 1440 px. Nine columns were used from a 1024 px strip, which leaves 81 px for a figure that needs 86.
- A visitor's factsheet ends with the legal links (asked for by Phase 314).
- Terms no longer says "compounded" for a composite whose returns are summed (review round 2).

## PROOF-01

Command: `sh neuter2.sh` under the shared lock: `npx vitest run page-type.test kpistrip.test tearsheet/page.test chart-export.test`. Files restored with `cp`, compared with `cmp`.

Six neuters at once, each with its own test: `Tests  6 failed | 141 passed (147)`

| Neuter | Test that went RED |
|---|---|
| nine columns from 1024 px again | Test 2 (313) fits one line in every column count: `7 characters in 9 columns of 1024: expected 100.8 to be less than or equal to 88.77` |
| a refused copy sets the idle label | data notes > says so when the public link could not be copied |
| the chart hint at 9 px | factsheet type scale > has no text below 10 px |
| the printed address without its domain | the contact block keeps its own copy |
| the page number rule changed | carries the factsheet's own document stamp and numbers its printed pages |
| gap lines without their marker | a downloaded chart > carries the page's conversion and missing-day sentences: `to contain 'May 24, 2025'` |

Restored: `Tests  147 passed (147)`.

## PROOF-01, follow-ups (#1637 and #1653)

Command: `python3 neuter3.py` under the shared lock, one edit at a time, each followed by `npx vitest run <its test file>`. Files restored with a byte copy and compared.

| Neuter | Test that went RED |
|---|---|
| a client's own book treated as offered | `MetricsColumn.offered-only` > a client's own book has neither block, in both layouts: `Tests  2 failed / 9 passed (11)` |
| a scenario treated as offered | `MetricsColumn.offered-only` > a scenario has neither block, in both layouts: `2 failed / 9 passed (11)` |
| a finished year never named | `year-end-labels`: `expected 'Year-to-date' to equal 'Last year (2026)'`, `9 failed / 6 passed (15)` |
| the own book's date taken from the old portfolio record | `AllocationDashboardV2.cagr-span` > names the compute date of the drawn curve: `to contain 'ComputedOct 28, 2026'`, `1 failed / 2 passed (3)` |
| the compute age rounded instead of whole days | `FactsheetView.chip-honesty` > is judged on the number it prints: `expected 'Computed · stale' to be 'Computed · fresh'`, `4 failed / 27 passed (31)` |

Restored: 11, 15, 3 and 31 tests passed.

## Measured in CI

- The goldens and the two 1280 px readings were baked, looked at and committed with #1620 and #1640 (merged as #1652).
- `e2e/factsheet-charts-width.spec.ts` went RED on a real defect before the merge: run 51340480910, a label painted at 7.6 px. GREEN: run 51389938680, 39 charts read at each of 390, 768, 1024 and 1440 px.
