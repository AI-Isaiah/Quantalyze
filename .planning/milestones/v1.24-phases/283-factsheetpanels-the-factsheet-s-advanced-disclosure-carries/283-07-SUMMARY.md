---
phase: 283-factsheetpanels-the-factsheet-s-advanced-disclosure-carries
plan: 07
subsystem: factsheet
tags: [factsheet, advanced-disclosure, trade-mix, proof-01]
requires: [283-02]
provides:
  - "Trade mix figure inside the Trades & positions section body, after Trade statistics (two or four fill buckets, approximation note, say-why line)"
affects: [283-09]
tech-stack:
  added: []
  patterns:
    - "counts-only read of a parsed blob: the figure takes TradeMixCounts, which has no notional field"
key-files:
  created: []
  modified:
    - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx
    - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx
key-decisions:
  - "The exported panel is now a wrapper holding the (unchanged) Trade statistics figure and the new Trade mix figure; the panel-level line wins, so no Trade mix figure renders when tradeStats is absent or total_positions is 0"
metrics:
  tasks: 2
  completed: 2026-12-10
status: complete
actuals:
  tokens: 9000
  tasks: 2
  commits: 2
plan_head_before: 058c4d1c2613e71d4c04554ff99367aed3237080
plan_head_after: 20b666f8e0a6e69355fb5bd97d97d0136611ce07
---

# Phase 283 Plan 07: Trade mix Summary

The Trades & positions panel now carries the Trade mix figure after Trade statistics: two fill buckets (Long entries, Short entries) or four (Long/Short maker/taker) with share of the rendered fills and fill count, the approximation note when the stored flag is set, and a say-why line when no fill is counted.

## What was built

- `TradeMixFigure` in `TradesAndPositionsPanel.tsx`. Four-bucket form when any of the four maker/taker keys is present, else two. Share = count / total of the rendered buckets. Bar rail `h-4 bg-track`, Long fill `var(--color-accent)`, Short fill `var(--color-text-muted)`, bar `aria-hidden`. Count text "(N fills)" / "(1 fill)" through `intl`, share through `pct(share, 1)`. Total 0 or `trade_mix` null: header and subtitle kept, `data-testid="trade-mix-say-why"` line in place of the rows.
- The previous exported panel function is now the internal `TradeStatisticsFigure`, unchanged; the exported `TradesAndPositionsPanel` wraps it and the Trade mix figure in `flex flex-col gap-6`.
- 9 new tests (four-bucket, two-bucket, mixed-shape, placement, no-notional, approximation true/false, zero-fills, null trade_mix, absent panel).

## Verification (all run in this worktree)

- `npm run test -- TradesAndPositionsPanel.test.tsx`: 30 passed (was 21 before this plan).
- Plan verify set (panel, FactsheetBody.census, FactsheetBody.advanced, display-sign-single-source, copy-census): 5 files, 138 tests passed. No allowlist row added; `ROLLING_REPEATS_OPEN_ITEM` untouched.
- `npm run typecheck`: no output, exit 0.
- `npm run lint`: exit 0, 0 errors, 4 pre-existing warnings in files this plan does not touch (`MetricsColumn.tsx`, `composite-read-path.ts`, `queries.stale-analytics-detail.test.ts`).
- Grep gates on the panel: `total_notional|chart-tokens` 0 matches, `var(--color-accent)` 1.
- Environment note: `node_modules` is the main checkout's shared install (next 16.4.2 vs 16.5.0, knip 6.41 vs 6.44). Nothing run here depends on either (vitest, tsc, eslint, the check-* scripts); no result is expected to differ.

## PROOF-01 records

Backup: `cp` of the panel to the scratchpad before each neuter; after each, `cp` back and `cmp` (no output, `CMP-OK`). Command for every RED/GREEN line: `npm run test -- "src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx"`.

**Pre-fix RED (Task 1, against plan 283-02's panel):** 8 of the 9 new tests failed (the absent-panel arm passes pre-fix, as it should). First line of the four-bucket arm: `TypeError: Cannot read properties of null (reading 'textContent')` (no Trade mix figure). Placement arm: `AssertionError: expected -1 to be 1 // Object.is equality`. Summary line `Tests  8 failed | 22 passed (30)`.

**Task 1 neuter (bucket shape always two-bucket):** edit `const fourBuckets = mix !== null && MAKER_TAKER_KEYS.some(...)` to `const fourBuckets = false;`.
RED: `× four buckets: Long/Short maker/taker with shares of the rendered fills and singular/plural counts` with `AssertionError: expected 'Trade mixShare of fills by side.Trade…' to contain 'Share of fills by side, maker and tak…'`; also `× mixed shape: ...` (`expected [ …(2) ] to deeply equal [ …(4) ]`); `Tests  2 failed | 28 passed (30)`.
Restore: `cp` back, `cmp` no output. GREEN: `Tests  30 passed (30)`.

**Neuter A (drop the zero-total branch):** edit `{total > 0 ? (` to `{true ? (`.
RED, zero-fills arm first line: `AssertionError: expected undefined to be 'Trade mix isn\'t available for this s…' // Object.is equality`. The full run was `Tests  7 failed` (the zero-fills and null-trade_mix arms plus five existing arms whose row census now sees the Trade mix `dt` rows).
Restore: `cp` back, `cmp` no output (`CMP-OK-A`, `CMP-OK-A2`). GREEN: 30 passed.

**Neuter B (approximation note always rendered):** edit `{approximate ? <p` to `{true ? <p`.
RED: `× approximation flag true prints the muted note; false prints none` with `AssertionError: expected 'Trade mixShare of fills by side.Appro…' not to contain 'Approximate:'`; `Tests  1 failed | 29 passed (30)`.
Restore: `cp` back, `cmp` no output (`CMP-OK-B`). GREEN: 30 passed.

The guard mutations named in the acceptance greps (reading a notional, importing a chart token) were not run: the notional guarantee is carried by the no-notional arm (the fixture blob carries `total_notional: 999999` and the arm asserts the figure prints neither "999" nor "$") plus the grep returning 0.

## Deviations from Plan

**1. [Process] Tasks 1 and 2 landed code in one pass.** The panel code for both tasks was written together, so Task 1's commit (`30fc93670`) holds the full panel (including the approximation note and say-why branch) with only the Task 1 arms; Task 2's commit (`20b666f8e`) adds the Task 2 arms. The RED records above are real (pre-fix RED for all arms, then neuters for each gate), but the Task 2 arms were never run RED as a separate commit state.

**2. [Decision] Zero positions renders no Trade mix figure.** The plan names "tradeStats absent" as the case where the panel-level line wins; `total_positions` 0 has the same panel-level line ("No trades are recorded for this strategy."), so the Trade mix figure is skipped there too rather than printing a second say-why line. Not covered by a dedicated arm.

**3. [Rule 3] Bar element inside the `<dl>` row.** The bar sits as an `aria-hidden`, `role="presentation"` `<div>` between `<dt>` and `<dd>` so the grid can order label, bar and value; value-reading tests find the `<dd>` through the row, not `nextElementSibling`.

## Known Stubs

None.

## Threat Flags

None. T-283-20 (notional disclosure) mitigated: the figure reads `TradeMixCounts` only and the panel has 0 `total_notional` matches. T-283-21 (NaN share) mitigated: total 0 prints the say-why line (neuter A).

## Self-Check: PASSED

- `src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx` and its test: FOUND
- Commits `30fc93670` and `20b666f8e` are on `wt/283-p07`.
