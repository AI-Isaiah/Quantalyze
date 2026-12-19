---
phase: 283-factsheetpanels-the-factsheet-s-advanced-disclosure-carries
plan: 09
subsystem: factsheet
tags: [factsheet, advanced, exposure, turnover, benchmark-greeks, static-chart, dollar-gate, one-source, proof-01]
requires: [283-02, 283-03, 283-04, 283-06]
provides:
  - "ExposureAndGreeksPanel: Net & gross exposure, Turnover and Benchmark greeks inside the new 'Exposure & benchmark greeks' Advanced section (src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx)"
  - "StaticSeriesChart: the one static, time-proportional SVG series chart on position-snapshot days"
  - "factsheet-exposure section id, predicate (document layout, not scenario mode, observations), contents-line entry and mount, after Trades & positions"
  - "GREEKS_TABLE_REPEATS: the five greeks repeats the census open arm pins under 196 D-13"
affects: [283-10]
tech-stack:
  added: []
  patterns:
    - "a mirrored figure derives nothing: it gathers the rail's and the strip's own hooks and calls the plan 283-06 selector, then pins printed text equal to both surfaces"
    - "state precedence read failure > absent (cause) > gated > populated for a figure the per-viewer strip can gate"
key-files:
  created:
    - src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx
    - src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx
    - src/app/factsheet/[id]/v2/StaticSeriesChart.tsx
  modified:
    - src/app/factsheet/[id]/v2/FactsheetView.tsx
    - src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx
    - src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx
key-decisions:
  - "Each greeks cell is its own one-pair dl inside a grid div, not one grid dl with div-wrapped pairs: the census counter reads 'dl > dt' (scripts/factsheet-census/count.ts), which a wrapped pair never matches, so the five repeats the plan pins would have gone uncounted"
  - "A comparator is selected but its block holds neither a joint nor a paired-floor verdict: the figure keeps its title and says 'No benchmark greeks are computed against {name} for this record.' (greeks-unavailable). The plan's no-comparator sentence is false in that state and the rail renders no section for it"
  - "Coordinates are rounded with Math.round, not toFixed, so display-sign-single-source needs no new allowlist row (acceptance: no new allowlist or exception row for the two new files)"
metrics:
  tasks: 2
  completed: 2026-12-10
status: complete
actuals:
  tokens: 26000
  tasks: 2
  commits: 2
plan_head_before: 4bccab727f9cbad764a93e231f64f27c390f7493
plan_head_after: 1fe267fafc151ee5382372fa7b8225edb81938d3
---

# Phase 283 Plan 09: Exposure and benchmark greeks Summary

The factsheet's Advanced disclosure now carries an "Exposure & benchmark greeks" section after Trades & positions, with Net & gross exposure and Turnover as static time-proportional SVG charts (or a cause line, or the amber could-not-be-read line, or the dollar gate line) and a Benchmark greeks table that prints the KPI strip's and the Detailed metrics rail's own values, reasons and withheld states.

## What was built

- `FactsheetView.tsx`: `factsheet-exposure` in `AdvancedSectionId` (false in `ALL_SECTIONS_PRESENT`), a contents-line entry after Trades & positions, the predicate `!scenarioMode && view.dates.length > 0` with its doc-comment row, and a `CollapsibleSection` (storage key `factsheet-collapse:{id}:exposure`, `defaultOpen`, no `LazyMount`) wrapping `<ExposureAndGreeksPanel />`.
- `ExposureAndGreeksPanel.tsx`:
  - Benchmark greeks gathers the rail's inputs through the rail's own hooks and exported helpers (`useWindowedView`, `useFullHistoryWithheld`, `isRangeWithheld`, `comparatorPartialThrough`, `COMPARATOR_CALENDARS`), calls `benchmarkJointState` and `relativeFiguresShown` (the strip's inputs: `mtmBundlePresent`, `smoothedBundlePresent`, `leverageApplies`, `isHeadlineWithheld`), and prints Alpha (ann) and Information Ratio as the strip does (`formatSignedPercent(.,1)`, `formatRatio(.,2)`) and Beta, Correlation, Treynor as the rail does (`ratio`). Reason and annualization lines come from the selector (`greeks-reason`, `greeks-annualization-note`). A whole-record withhold prints five dashes plus `PanelWithheldNote` (or the fixed sentence where the helper returns null); no comparator prints the no-comparator line.
  - Net & gross exposure and Turnover: read failure, then absent by cause (`EXPOSURE_WHY[cause]` / `TURNOVER_WHY[cause]`, `csv` resolved from `ingestSource` when no `panelSeries` was read), then gated (exposure only), then the chart plus a caption. `ScopeNote` "Full history" while a range is selected, `BaseLeverageNote` while levered, turnover approximation notes only while the chart draws. A present block with fewer than 2 points on real calendar days reads as the `too_few_points` absence, never an empty chart.
- `StaticSeriesChart.tsx`: x placed by UTC day (`parseIsoDay`), month ticks thinned with `fitXTickValues`, y ticks from `niceStepValues`, `ResponsiveChartFrame` 880x200 / 880x280, colours only through CSS custom properties (no `chart-tokens` import), no hover, focus or tab stop.
- Tests: `ExposureAndGreeksPanel.test.tsx` (28 arms), plus the section id in `FactsheetBody.advanced.test.tsx` and, in `FactsheetBody.census.test.tsx`, the `"factsheet-exposure": true` key, the exposure predicate expectations and `GREEKS_TABLE_REPEATS` (A and B gain alpha, beta, correlation, information ratio, treynor; C gains none).

## Verification

- `npm run test -- ExposureAndGreeksPanel.test.tsx FactsheetBody.advanced.test.tsx FactsheetBody.census.test.tsx TradesAndPositionsPanel.test.tsx benchmark-joint-state.test.ts`: 5 files, 123 tests passed (before Task 2's 15 arms were added; the panel file alone is 28 now).
- `npm run test -- ExposureAndGreeksPanel.test.tsx FactsheetBody.census.test.tsx display-sign-single-source.test.ts copy-census.test.ts`: passed.
- Broader: `npm run test -- src/lib/factsheet src/app/factsheet src/__tests__/display-sign-single-source.test.ts src/__tests__/copy-census.test.ts`: 231 files, 4326 tests, 4324 passed, 2 failed. The two are `compute.conventions.test.ts` fixtures B and C, which fail identically on the base commit (named in the brief as known).
- `npm run typecheck`: exit 0. `npm run lint`: exit 0, 0 errors, 4 pre-existing warnings (none in files this plan touches).
- Acceptance greps: `factsheet-exposure` in FactsheetView.tsx = 7, `benchmarkJointState(` = 1, `relativeFiguresShown(` = 1, `GREEKS_TABLE_REPEATS` = 3, `"factsheet-exposure": true` = 1, `export function StaticSeriesChart` = 1, `series-read-error` = 1, `EXPOSURE_WHY[` = 1, `chart-tokens` in StaticSeriesChart.tsx = 0. The census arm "a record with no observations, streaks, stress windows or correlations has no section with content" is byte-identical to `5e80c0e34` (diff prints nothing).
- `node_modules` is a shared symlink slightly older than this branch's lockfile (next 16.4.2 vs 16.5.0, knip 6.41 vs 6.44). Nothing run here calls into next or knip behaviour (vitest on jsdom, tsc, eslint and the repo's check scripts), so I do not expect the drift to matter, but I did not prove it.

## PROOF-01 records

Backups lived in the session scratchpad outside the repo. Every restore was `cp` back followed by `cmp` (never git checkout, restore or stash). Each record: edit, command, RED line, `cmp` line, GREEN line. Test command for the panel arms was `npm run test -- "src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx"` unless stated.

**Honesty note on Task 1's first RED.** I wrote the panel before running the new arms, so the initial RED against absent code was not observed. The pre-fix state was reproduced instead by neutering the one predicate (R0 below), which is exactly the pre-fix behaviour (the section is never mounted).

**R0: the section is never mounted (pre-fix equivalent).**
- Edit (`FactsheetView.tsx`, `advancedSectionContent`): `"factsheet-exposure": !scenarioMode && view.dates.length > 0,` to `"factsheet-exposure": false,`
- Command: `npm run test -- ExposureAndGreeksPanel.test.tsx FactsheetBody.advanced.test.tsx FactsheetBody.census.test.tsx`
- RED: `Test Files  3 failed (3)` / `Tests  15 failed | 60 passed (75)`; first line: `FAIL ... ExposureAndGreeksPanel.test.tsx > the section mounts only inside an opened Advanced, in the document layout > with Advanced opened, the contents line names it after Trades & positions and before Detailed metrics, and it follows #factsheet-trades` / `AssertionError: expected 'AdvancedPerformance · Distribution · …' to contain 'Trades & positions · Exposure & bench…'`; also `FactsheetBody.advanced.test.tsx > Advanced (D-04) > mounts its contents on the first open ...` / `AssertionError: factsheet-exposure: expected null not to be null` and `FactsheetBody.census.test.tsx > ... advancedSectionContent: each predicate flips on its own field and no other`.
- Restore: `CMP-OK-R0`. GREEN: `Test Files  3 passed (3)` / `Tests  75 passed (75)`.

**Task 1, Neuter A (one source: Beta from the block's raw joint, ignoring the selector's withhold).**
- Edit (`ExposureAndGreeksPanel.tsx`): `Beta: joint ? ratio(joint.beta) : DASH` to `Beta: block.joint ? ratio(block.joint.beta) : DASH`
- RED: `FAIL ... > Benchmark greeks: the other states > a Withheld headline row: five dashes and the page's panel withheld note` / `AssertionError: expected [ '—', '0.00', '—', '—', '—' ] to deeply equal [ '—', '—', '—', '—', '—' ]` (`Tests  2 failed | 11 passed (13)`; the fixed-sentence arm fails the same way).
- Restore: `CMP-OK-A`. GREEN: `Test Files  1 passed (1)` / `Tests  13 passed (13)`.

**Task 1, Neuter B (the strip-shown joint ignores `relativeFiguresShown`).**
- Edit: `const stripJoint = relativeShown ? joint : null;` to `const stripJoint = block.joint;`
- RED: `FAIL ... > Benchmark greeks: the strip's basis suppression > Mark-to-market with no MTM bundle: the strip dashes Alpha and Information Ratio (it would read the cash joint), so does the table, while Beta stays the rail's` / `AssertionError: expected '+47.3%' to be '—' // Object.is equality`; also `a Withheld headline row` / `AssertionError: expected [ '+47.3%', '—', '—', '0.52', '—' ] to deeply equal [ '—', '—', '—', '—', '—' ]` (`Tests  3 failed | 10 passed (13)`).
- Restore: `CMP-OK-B`. GREEN: `Tests  13 passed (13)`.

**Task 1, Neuter E (record gate: the overlap sentence is not printed).**
- Edit: `{state.annualizationNote ? (` to `{false ? (`
- RED: `FAIL ... > Benchmark greeks: the record gate (CONTEXT, Clarified 2026-12-09 at plan check) > a BTC-paired record under the 90-day minimum withholds Alpha, Information Ratio and Treynor with the rail's overlap sentence, shows Beta and Correlation, and leaves the trade figures unchanged` / `AssertionError: expected [] to have a length of 1 but got +0`.
- Restore: `CMP-OK-E`. GREEN: `Tests  13 passed (13)`.

**Task 1, Neuter F (unit and floor arms: the reason line is not printed).**
- Edit: `{state.reason ? (` to `{false ? (`
- RED: `FAIL ... > one source with the strip and the rail (CONTEXT one-source rule) > a native-unit strategy: the panel's reason equals the rail's, character for character, and every cell is a dash` / `AssertionError: expected [] to have a length of 1 but got +0`; and `... > below the paired floor (SPX active): the panel's reason equals the rail's` (`Tests  2 failed | 11 passed (13)`).
- Restore: `CMP-OK-F`. GREEN: `Tests  13 passed (13)`.

**Task 1, Neuter C (mount outside Advanced).**
- Edit (`FactsheetView.tsx`): `<DocumentAdvanced payload={payload} showSignatures={showSignatures} scenarioMode={scenarioMode} />` to `<><ExposureAndGreeksPanel /><DocumentAdvanced payload={payload} showSignatures={showSignatures} scenarioMode={scenarioMode} /></>`
- Command: `npm run test -- "src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx"`
- RED: `FAIL ... FactsheetBody.advanced.test.tsx > the opening view (D-04) > shows no chart outside the equity pair while Advanced is closed` / `AssertionError: expected <figure …(2)>…(3)</figure>` (`Tests  1 failed | 32 passed (33)`).
- Restore: `CMP-OK-C`. GREEN: `Tests  33 passed (33)`.

**Task 1, Neuter D (census: a sixth greeks label that repeats a rail label).**
- Edit: added `{ label: "R²", term: "r_squared" },` to `CELLS`.
- Command: `npm run test -- "src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx"`
- RED: `FAIL ... > SC-5 after-targets, fixture A (document layout) > open: no repeat beyond the pinned rolling-table and greeks-table lists, 1 hint, 0 on-request rows, at most 1 warning` / `AssertionError: expected [ Array(9) ] to deeply equal [ Array(8) ]`; fixture B: `expected [ Array(8) ] to deeply equal [ Array(7) ]` (`Tests  2 failed | 28 passed (30)`).
- Restore: `CMP-OK-D`. GREEN: `Tests  30 passed (30)`.

**Task 2, initial RED (before the figures existed).** `Test Files  1 failed (1)` / `Tests  15 failed | 13 passed (28)`; first line `FAIL ... > Net & gross exposure: a static, time-proportional chart > draws gross dashed and net solid ...` / `TypeError: Cannot read properties of null (reading 'querySelector')`. After the implementation and test-helper fixes: `Test Files  1 passed (1)` / `Tests  28 passed (28)`.

**Task 2, Neuter A (a failed read renders the not-stored sentence).**
- Edit: `<ReadError>{EXPOSURE_READ_ERROR}</ReadError>` to `<SayWhy testId="exposure-say-why">{EXPOSURE_WHY.not_stored}</SayWhy>`
- RED: `FAIL ... > Exposure and Turnover: a failed read is not an absence (UI-SPEC state precedence, T-283-17) > read_failed prints the amber could-not-be-read line, never a not-stored sentence` (`Tests  1 failed | 27 passed (28)`).
- Restore: `CMP-OK-T2A`. GREEN: `Tests  28 passed (28)`.

**Task 2, Neuter B (the gated state is not recognised, so it falls through to the empty-series branch).**
- Edit: `block.state === "gated" ? (` to `block.state === "never" ? (`
- RED: `FAIL ... > Exposure: the dollar gate (194 D-22, founder ruling 2026-12-09), end to end through withViewerAum > a viewer without AUM sees the gated line and not one seeded exposure number, while turnover still draws` / `AssertionError: expected undefined to be 'Exposure in dollars is shown to alloc…' // Object.is equality` (`Tests  1 failed | 27 passed (28)`).
- Restore: `CMP-OK-T2B`. GREEN: `Tests  28 passed (28)`.

**Task 2, Neuter C (points placed by index, not by date).**
- Edit (`StaticSeriesChart.tsx`): `x: X(p.t), t: p.t` to `x: plotL + (s.points.indexOf(p) / (s.points.length - 1)) * (plotR - plotL), t: p.t`
- RED: `FAIL ... > Net & gross exposure: a static, time-proportional chart > draws gross dashed and net solid, with the third point ten times as far from the second as the second from the first, and a caption of the latest values` / `AssertionError: expected 3555 to be less than 1` (`Tests  1 failed | 27 passed (28)`).
- Restore: `CMP-OK-T2C`. GREEN: `Tests  28 passed (28)`.

## Deviations from Plan

**1. [Rule 3 - Blocking] One `dl` per greeks cell.** The plan and UI-SPEC specify `<dl className="grid grid-cols-3 @md:grid-cols-5 gap-3">` holding `dt`/`dd` pairs. The census counter reads `dl > dt` (direct children), and with the Trades panel's `div`-wrapped pairs the greeks labels were invisible to it: the open census arm passed with the table mounted, so the five repeats the plan requires `GREEKS_TABLE_REPEATS` to name were not counted at all. The grid is now a `div` of five one-pair `dl` elements. Layout and classes per cell are as specified. Commit `85122118f`.

**2. [Rule 2 - Missing critical functionality] "No benchmark greeks are computed against {name} for this record."** When a comparator is selected but its block carries neither a joint nor a paired-floor verdict, `benchmarkJointState` returns null and the rail renders no section. The plan routes null to the no-comparator line, which would say "No comparator is selected" under an active comparator. New copy, `data-testid="greeks-unavailable"`, one arm. This sentence is not in the UI-SPEC Copywriting Contract; flagged for the planner of plan 283-10 and the verifier.

**3. [Rule 1 - Bug avoided] Withheld sentence only when the selector gave no reason.** `wholeRecordWithheld && !state.reason`: a native-unit or paired-floor state already carries its own reason, so the whole-record note would have printed a second `greeks-reason`.

**4. Added arm: Mark-to-market with no MTM bundle.** The plan's neuter B (strip-shown joint ignores `relativeFiguresShown`) has no bite on the whole-record arms alone, because `state.joint` is already null there. The one case only `relativeFiguresShown` decides is a persisted-overlay basis whose bundle is absent, so an arm in `ExposureAndGreeksPanel.test.tsx` clicks Mark-to-market on a composite payload with no bundle and pins strip dashes, table dashes and Beta equal to the rail. Neuter B bites there.

**5. `Math.round` for chart coordinates.** `toFixed` in the chart tripped `display-sign-single-source` R6 (an unpinned `toFixed` site); the acceptance criterion forbids a new allowlist row, so coordinates use `Math.round(n * 100) / 100`.

**6. Plan commit ledger.** The brief's tool guard refused the git-dir ledger write, so `plan_head_before` is the known base `4bccab727` (this worktree's HEAD before the first commit, verified by `git rev-parse HEAD`), and `commits: 2` is `git rev-list --count 4bccab727..HEAD` measured at write time.

Otherwise the plan executed as written.

## Known Stubs

None. Every figure reads the payload; nothing is hardcoded or mocked.

## Limits

- `panelSeries.exposure`/`turnover` have no PROD writer for turnover on the percent-of-NAV scale (the UI-SPEC records this): the turnover say-why line is the common state, the chart the rare one. Both are exercised by arms.
- The chart is measured by jsdom only (viewBox arithmetic and DOM). Nothing here was looked at in a browser; label collision on a narrow viewport rests on `fitXTickValues`/`fitTickLabel` and was not visually checked.
- Plan 283-10 edits this panel next (the rolling correlation goes between Turnover and the greeks). Plan 283-08 owns `MetricsColumn.tsx`; the panel imports `PanelWithheldNote`, `comparatorPartialThrough`, `headlineCoverageNote`, `isHeadlineWithheld`, `isRangeWithheld` and `useFullHistoryWithheld` from it, so 283-08 must keep those exports.

## Threat Flags

None. T-283-16 (AUM proxy in the DOM) is mitigated and pinned (end-to-end arm plus Task 2 neuter B), T-283-17 (a failed read is not an absence) by Task 2 neuter A, T-283-18 (a figure shown twice with two values) by Task 1 neuters A, B, E, F. No new endpoint, auth path or file access.

## Self-Check: PASSED

- ExposureAndGreeksPanel.tsx, ExposureAndGreeksPanel.test.tsx and StaticSeriesChart.tsx exist; commits `85122118f` and `1fe267faf` are ancestors of HEAD.
