---
phase: 313-factsheetlook
plan: 01
subsystem: factsheet
tags: [charts, export, print, accessibility]
status: complete
requires: []
provides:
  - "useChartWidth, the hook that draws a chart at the width of its box"
  - "a saved SVG or PNG that is a complete picture"
affects: [313-02]
key-files:
  created:
    - src/app/factsheet/[id]/v2/chart-export.ts
    - e2e/factsheet-charts-width.spec.ts
  modified:
    - src/components/ResponsiveChartFrame.tsx
    - src/app/factsheet/[id]/v2/TimeSeriesChart.tsx
key-decisions:
  - "a hook, not a wrapper: call sites build their scales from the width"
  - "a saved image reads the page's own sentences, marked data-image-note, so the two cannot differ"
requirements-completed: []
completed: 2026-12-23
---

# Phase 313 Plan 01: charts at their real width Summary

Every factsheet chart is drawn at the width of its own box, so its text is 10 px on a phone as on a desktop. A saved chart carries its curve, colours, fonts, name, days, source and the page's caveats.

## Deviations

- The plans were written and executed by the phase agent itself, not through separate planner and executor agents (313-CONTEXT, Process).
- The page work was bundled into the same PR (#1620) after the 08:10Z CI rule.

## PROOF-01

Command: `sh neuter1.sh` under the shared lock: `npx vitest run chart-export.test charts-at-width.test window-gesture.test`. Files restored with `cp`, compared with `cmp`.

Pass 1, eight neuters at once, each with its own test: `Tests  8 failed | 39 passed (47)`

| Neuter | Test that went RED |
|---|---|
| the `beforeprint` listener removed | a chart on paper > is redrawn at the printed column's width: `expected '932' to be '624'` |
| `let onPaper = printing` to `false` | a chart on paper > is drawn for paper too when printing is what mounts it: `expected '358' to be '624'` |
| CSS variables left in the saved file | a downloaded chart > has real colours and fonts: `not to contain 'var('` |
| the page's notes not found | a downloaded chart > carries the page's conversion sentences |
| the daily bars keyed in one colour | a downloaded chart > keys the daily bars by the colours they are drawn in |
| a gap compared with a label that is not drawn | data gap labels: `expected 1 to be 2` |
| no hold on the arrow keys | a held arrow key on a handle: `expected 6 to be +0` |
| column names not cut | the correlation matrix keeps every cell: `expected 13 to be less than or equal to 7` |

Pass 2, the hook never measures: `Tests  24 failed | 23 passed (47)`, first `expected '0 0 880 280' to be '0 0 358 280'`.

Restored: `Tests  47 passed (47)`.

## PROOF-01, browser checks

Four things were broken at once on a throwaway branch and the whole browser suite ran once in CI: run 51399321234, `7 failed / 334 passed`. The branch had no PR and is deleted. The row check was made soft there, so that one failure does not hide the next in the same test.

| Neuter | Check that went RED |
|---|---|
| the calendar's print font rule removed | the daily calendar's labels print at 7 pt or more: `Expected: >= 7, Received: 5.59` |
| signature charts split by the screen's width again (`md:`) | signature charts in a row at 400 and 560 px, at 390, 768, 1024 and 1440 px: `[1, 2]` expected, `[2, 2]` or `[1, 1]` received |
| no gap between a chart's title and its buttons | chart titles that touch their buttons: `Cumulative Returns` and others listed at 390 px, others at 1024 px |
| the two-column split decided by the screen alone (`lg:`) | V1024 overview and V1024 composer: `Expected: >= 480, Received: 144` |

GREEN on the same checks, unbroken: run 51398692059 (#1656), `341 passed`.

Not proven RED: the 240 px floor for the narrowest signature chart. The row check above guards the same rule.
