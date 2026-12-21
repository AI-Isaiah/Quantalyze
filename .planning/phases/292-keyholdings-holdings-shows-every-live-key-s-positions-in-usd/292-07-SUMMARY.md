---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
plan: 07
subsystem: holdings
tags: [EXPO-01, holdings, exposure-by-key, section-order, recorded-allocations]
requires: ["292-05", "292-06"]
provides:
  - ExposureSection (the Exposure landmark: card, KeyExposureTable, net chart, allocation chart, one column)
  - HoldingsTabPanel keyRows memo and ExposureSection first in the root grid
  - the strategy-row table headed and labelled `Recorded allocations`, mounted between Positions and Outcomes
affects: [292-08, 292-09, 292-10]
tech-stack:
  added: []
  patterns: ["one column at full width inside the Exposure landmark, no lg:grid-cols-2 wrapper", "the per-key table's Total row prints the card's own figures through keyExposureTotals(snapshot)"]
key-files:
  created:
    - src/app/(dashboard)/allocations/ExposureSection.tsx
  modified:
    - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
    - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.exposure.test.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.test.tsx
    - src/app/(dashboard)/allocations/components/HoldingsTable.strategy-rows.test.tsx
    - src/lib/queries.my-allocation.test.ts
key-decisions:
  - "ExposureSection is a plain presentational component with no hooks; the panel owns the keyRows memo"
  - "keyRows reads the same holdingsSummary as the card plus the reader's emptyReadKeyIds, so the columns sum to the card"
  - "The Task 2 panel-order re-pin of HoldingsTabPanel.test.tsx and the Exposure placement re-pin were done in Task 1, because removing the old Exposure slot moves the order the day Task 1 lands; Task 2 adds the Recorded allocations position arms"
requirements-completed: [EXPO-01]
status: complete
commits: 2
plan_head_before: 5a55504e430e6cf5f396b59f2a625691f595f5cf
plan_head_after: bff86d74ab3adb0cae3c7c7c68b09dbd88949752
actuals:
  tokens: 7500
  tasks: 2
  commits: 2
---

# Phase 292 Plan 07: Exposure by key on the page, and Recorded allocations Summary

The Holdings tab now reads Exposure (combined card, then Exposure by key, then both charts, in one column), Positions, Recorded allocations, Outcomes, Watchlist & Optimizer, Notes. Through the real reader and derive, the per-key table's Total cells equal the card's KPI cells and its Gross cells sum to the card's Gross. The strategy-row table is headed `Recorded allocations`, and no heading counts recorded allocations under the name `Strategies` any more.

PR membership: PR-C, HELD under CONTEXT's 155.2 test (292-04). The plan moves no figure; it mounts and orders. `commits: 2` is measured before this SUMMARY's own commit. `actuals.tokens` is chars/4 over the realized diff (30,132 chars including tests).

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `20c20f848` | `ExposureSection`, `keyRows` memo, `<ExposureSection>` first in the root grid, old inline Exposure section removed; agreement, in-section order, departed-only honest-empty and failed-holdings-read arms |
| 2 | `bff86d74a` | heading and `ResponsiveTable` label `Recorded allocations`; the block (and its `AllocateDialog` host) re-mounted between `#positions` and `#outcomes`; section comments and the docblock renumbered; Rule 9 re-pin and two order arms |

## What changed

- `ExposureSection.tsx` (new): `<section aria-label="Exposure" className="grid grid-cols-1 gap-4">`, the shipped `<h3>Exposure</h3>`, then `ExposureByClass`, `KeyExposureTable` (rows `keyRows`, totals `keyExposureTotals(snapshot)`), `NetExposureChart`, `AllocationOverTime`. No hooks, no `lg:grid-cols-2`.
- `HoldingsTabPanel.tsx`: `keyRows = keyExposureRows({ holdings: holdingsSummary, apiKeys, emptyReadKeyIds: props.emptyReadKeyIds ?? [] })` beside `exposureSnapshot`; `<ExposureSection .../>` is the first child of the root grid; the old Exposure section is gone; the strategy-row `HoldingsTable` and the `AllocateDialog` host sit in the slot between Positions and Outcomes. Nothing touches the Positions header span or the dust caption (G2 and G4 are 289's). `book-figures.ts` is untouched.
- `HoldingsTable.tsx`: two lines, the strategy-row `<h3>` text and its `ResponsiveTable label`. `Go to Strategies →` and `Set the mark from Strategies` are unchanged.

## Step 0 and baselines

- `npm ci` was not run (the plan worktree symlinks a fresh install; the task prompt forbids it). `node scripts/verify-plan-anchors.mjs` on this plan: `claims: 8 checked`, `OK: 1 plan file(s), no stale claims.`, exit 0.
- HEAD baseline of the Task 1 command (3 files): `Test Files  3 passed (3)`, `Tests  281 passed (281)`.
- HEAD baseline of `npx vitest run "src/app/(dashboard)/allocations"` (`--testTimeout=90000`): `Test Files  2 failed | 194 passed (196)`, `Tests  3 failed | 3524 passed (3527)`. The failing three: `ScenarioFactsheetChart.period-presets` `12M preset rolls to the new latest day on back growth` (22.5 s, a load timeout), and `RiskTabPanel.book-series` `the correlation matrix names the two keys the way the Scenario does, in full` and `VaR renders a value computed from the book's 60 daily returns` (the latter is the known pre-existing failure).
- HEAD baseline of `npx tsc --noEmit`: exit 0, no output.
- AGENTS.md: `ExposureSection.tsx` uses no Next API (plain React and pure TS). `node_modules/next/dist/docs/` was listed (`app`, `architecture`, `community`, `pages`, `index.md`, `llms.txt`, `messages`) and nothing in it was needed.

## Verification at the end state

- Task 1 command (3 files): `Test Files  3 passed (3)`, `Tests  285 passed (285)` (281 plus 4 new arms: agreement, in-section order, departed-only honest-empty, failed holdings read; the re-pinned placement arm replaces one).
- `npx vitest run "src/app/(dashboard)/allocations/HoldingsTable.strategy-rows.test.tsx" "src/app/(dashboard)/allocations/HoldingsTabPanel"`: `Test Files  12 passed (12)`, `Tests  177 passed (177)`.
- Whole panel suite `npx vitest run "src/app/(dashboard)/allocations"` at the end state: `Test Files  2 failed | 194 passed (196)`, `Tests  3 failed | 3527 passed (3530)`. The failures: the two `RiskTabPanel.book-series` arms (both in the HEAD baseline, identical) and `AllocationsTabs.connect-key-predicate` `tab=holdings Arm A, an eligible key` (not in the HEAD baseline, which instead failed the period-presets file). Re-run alone: `Test Files  1 passed (1)`, `Tests  9 passed (9)`. So it is a load timeout, not a regression; `ScenarioFactsheetChart.period-presets` passed this time.
- `npx tsc --noEmit`: exit 0, no output.
- `npm run lint` (eslint over `src/` plus the five check scripts, including `scripts/check-planning-hygiene.ts`): exit 0, last line `[check-demo-credential-digests] OK`.
- Acceptance greps: `grep -a -c '<ExposureSection' HoldingsTabPanel.tsx` 1 (HEAD 0); `grep -a -c 'lg:grid-cols-2' HoldingsTabPanel.tsx` 0 (HEAD 1); `grep -a -c 'aria-label="Exposure"' ExposureSection.tsx` 1; `grep -a -c 'label="Strategies"' HoldingsTable.tsx` 0 (HEAD 1); `grep -a -c 'Recorded allocations' HoldingsTable.tsx` 2 (HEAD 0); `grep -a -c 'Go to Strategies' HoldingsTable.tsx` 1, equal to HEAD (1).
- `npx eslint --no-cache` over the three plan files plus the three touched test files: exit 0.

## Rule 9 RED line (the leaving copy goes red in a test before it is removed)

After ONLY the heading edit in `HoldingsTable.tsx` (the `<h3>` text and the `ResponsiveTable` label), running `HoldingsTable.strategy-rows.test.tsx`, `HoldingsTabPanel.test.tsx` and `HoldingsTabPanel.exposure.test.tsx`:

`× renders the Strategies table with all nine column headers 733ms` / `TestingLibraryElementError: Unable to find an element with the text: Strategies.` / `Test Files  1 failed | 2 passed (3)` / `Tests  1 failed | 65 passed (66)`.

The test was then re-pinned to `screen.getByText("Recorded allocations")` plus `screen.queryByText("Strategies", { exact: true })` being null. The panel order arms (`mounts Exposure → Positions → Outcomes → Watchlist & Optimizer → Notes in order` and `places Exposure BEFORE Positions, and Recorded allocations between Positions and Outcomes`) were re-pinned and went RED (`Tests  2 failed | 64 passed (66)`) until the block moved.

## PROOF-01 records

Backups under `/private/tmp/claude-501/s/552213121432/scratchpad/292-p07/` (`es.bak`, `panel.bak`, `queries.bak`, `panel2.bak`, `ht2.bak`). Each neuter: edit in place, run, record RED, `cp` the backup back, `cmp` (all printed `CMP_OK`), GREEN.

Step 1 RED records (pre-implementation), the three Task 1 files: `× places the Exposure section BEFORE Positions and Positions BEFORE Outcomes`, `× the per-key table sits under the card and above the charts, in one column` (`expected [ 'Exposure by asset class', …(2) ] to deeply equal [ 'Exposure by asset class', …(3) ]`), `× the per-key table's Total row equals the card, and its Gross cells sum to it` (`Unable to find an element by: [data-testid="key-exposure-panel"]`), `Tests  3 failed | 282 passed (285)`. The honest-empty and failed-read arms pass at HEAD, as the plan expected; their failing direction is N7-E and N7-F. GREEN after the implementation: `Test Files  3 passed (3)`, `Tests  285 passed (285)`.

- **N7-A** (`ExposureSection`: the `<KeyExposureTable .../>` element removed). `npx vitest run HoldingsTabPanel.exposure-agreement.test.tsx`. RED: `× the per-key table's Total row equals the card, and its Gross cells sum to it 54ms`, `Test Files  1 failed (1)`, `Tests  1 failed | 21 passed (22)`. Restored, `CMP_OK`. GREEN: `Tests  22 passed (22)`.
- **N7-B** (`ExposureSection`: `keyExposureTotals(null)` in place of `keyExposureTotals(snapshot)`, the empty-snapshot totals). Same command. RED: `× the per-key table's Total row equals the card, and its Gross cells sum to it 108ms`, `Tests  1 failed | 21 passed (22)`. Restored, `CMP_OK`.
- **N7-E** (panel `exposureSnapshot` memo built from `[...holdingsSummary, ...departedHoldings]`). `npx vitest run HoldingsTabPanel.exposure.test.tsx`. RED: `× an allocation whose only rows are a departed key's renders the shipped honest-empty card 52ms`, `Test Files  1 failed (1)`, `Tests  1 failed | 13 passed (14)`. Restored, `CMP_OK`. GREEN: both files, `Tests  36 passed (36)`.
- **N7-F** (byte backup of `src/lib/queries.ts`: the `assertOk(phase07HoldingsRes, "allocator_holdings")` call skipped, so a failed read resolves as an empty book). `npx vitest run src/lib/queries.my-allocation.test.ts`. RED: `× a failed holdings read reaches the route error envelope and publishes no figure 47ms`, `Test Files  1 failed (1)`, `Tests  1 failed | 248 passed (249)`. Restored, `CMP_OK` (and `git status --short src/lib/queries.ts` empty). GREEN: `Tests  249 passed (249)`.
- **N7-C** (panel: the strategy-row block with its `AllocateDialog` host put back first in the grid, ahead of Exposure). `npx vitest run HoldingsTabPanel.test.tsx HoldingsTabPanel.exposure.test.tsx`. RED: `× mounts Exposure → Positions → Outcomes → Watchlist & Optimizer → Notes in order 45ms`, `× places Exposure BEFORE Positions, and Recorded allocations between Positions and Outcomes 173ms`, `Test Files  2 failed (2)`, `Tests  2 failed | 27 passed (29)`. Restored, `CMP_OK`.
- **N7-D** (`HoldingsTable.tsx`: the `<h3>` text `Strategies` put back). `npx vitest run HoldingsTable.strategy-rows.test.tsx`. RED: `× renders the Recorded allocations table with all nine column headers 120ms`, `Test Files  1 failed (1)`, `Tests  1 failed | 36 passed (37)`. Restored, `CMP_OK`. GREEN: the three Task 2 files, `Test Files  3 passed (3)`, `Tests  66 passed (66)`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The Exposure placement and panel-order re-pins moved into Task 1**
- **Found during:** Task 1, Step 2
- **Issue:** The plan lists the two order re-pins (`HoldingsTabPanel.test.tsx` order arm, `HoldingsTabPanel.exposure.test.tsx` placement arm) under Task 2. But removing the old inline Exposure section and mounting `ExposureSection` first changes the order at Task 1, so those arms would be red in the Task 1 commit, and the Task 1 verify command includes the exposure test file.
- **Fix:** Task 1 re-pinned both to "Exposure first, then Positions, then Outcomes" (`panel.children[0]` is the Exposure landmark). Task 2 added the arms for Recorded allocations (between `#positions` and `#outcomes` by document position) and ran them RED against the block still at the top (N7-C), then GREEN.
- **Files modified:** `HoldingsTabPanel.test.tsx`, `HoldingsTabPanel.exposure.test.tsx`
- **Commit:** `20c20f848`, `bff86d74a`

None other. The plan was otherwise executed as written.

## Authentication gates

None.

## Known Stubs

None. No hardcoded empty values reach the UI; `emptyReadKeyIds ?? []` is the honest default for a payload without the field.

## Threat Flags

None. No network endpoint, auth path, file access or schema change; the plan places existing figures (T-292-21 mitigated by `grid-cols-1` on the section and the 292-08 reflow sweep, T-292-22 by Rule 9 RED then re-pin).

## Backstop truths (verification: backstop)

The card's own-width wrapping, the per-key table's scroll inside its `ResponsiveTable` and `#main-content` never scrolling sideways are checked by 292-08 (320px reflow and axe). Not measured here.

## Founder copy questions

COPY-Q1, COPY-Q2 and COPY-Q3 (292-05, 292-06) remain open for the phase agent to ask before PR-C is opened. This plan added no new copy beyond the founder-approved `Recorded allocations` (FQ-13).

## Self-Check: PASSED

- FOUND: `src/app/(dashboard)/allocations/ExposureSection.tsx`
- FOUND commits `20c20f848` and `bff86d74a` (ancestors of HEAD)
