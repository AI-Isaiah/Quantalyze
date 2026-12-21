---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
plan: 06
subsystem: ui
tags: [EXPO-04, holdings, open-positions, toggle, departed-keys, react]
requires: ["292-02", "292-04"]
provides:
  - rowIsHiddenByToggle({ sync_status, disconnected_at, departed }) in lib/key-toggle.ts, the one toggle predicate
  - HoldingRow.departed and OpenPositionRow.departed, with a data-departed row marker in both tables
  - OpenPositionsTable props departedRows, showRevoked, onShowRevokedChange and a hidden-count line
affects: [292-05, 292-07, 292-08, 292-11]
tech-stack:
  added: []
  patterns: ["one predicate for every filter, counter and flag map that follows the toggle (D-16)", "a marker the DOM readers skip, so an in-no-total claim cannot pass vacuously"]
key-files:
  created:
    - src/app/(dashboard)/allocations/lib/key-toggle.ts
    - src/app/(dashboard)/allocations/components/OpenPositionsTable.departed.test.tsx
  modified:
    - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
    - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
    - src/app/(dashboard)/allocations/components/OpenPositionsTable.tsx
    - src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.per-key-rows.test.tsx
key-decisions:
  - "Departed rows are built by the shipped row mappers (now module-level toSpotHoldingRow / toOpenPositionRow) with departed: true, so live and departed rows cannot differ in shape"
  - "Open Positions honours the panel's toggle: off hides departed and attention rows from the body only; the footer loop still iterates live rows only"
  - "The read-day notes date the departed rows exactly while the toggle shows them; the dating reference stays holdingsSummary"
requirements-completed: [EXPO-04]
status: complete
commits: 3
plan_head_before: 7bce495a559dd4ee3dd14930c879955b42f8ece9
plan_head_after: 08e495584dfbb3aeb69142a5716775ad0cc14589
actuals:
  tokens: 14500
  tasks: 3
  commits: 3
---

# Phase 292 Plan 06: departed keys' rows under the toggle Summary

A departed key's spot and derivative rows now render under the shipped "Show holdings from keys needing attention" toggle with their shipped chip, are hidden and counted when it is off, and enter no total. Every filter, counter and flag map that follows the toggle reads one predicate, `rowIsHiddenByToggle`.

`commits: 3` is the measured count of code commits before this SUMMARY's own commit (`git rev-list --count 7bce495a5..HEAD` at SUMMARY time). `plan_head_after` is the last code commit.

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `6fc8fbc39` | `rowIsHiddenByToggle`; `HoldingRow.departed`; legacy Holdings filter and counter; `data-departed`; panel builds departed spot rows from `departedHoldings`; agreement readers skip `tr[data-departed]` |
| 2 | `9239dfb39` | `OpenPositionsTable` departed rows, panel toggle state, hidden-count line, footer over live rows only; `OpenPositionsTable.departed.test.tsx` |
| 3 | `08e495584` | design-mode filter and counter on the predicate; `flagByRowId` and the read-day notes follow the rows shown; per-key-rows fixture re-pointed |

Tracer gate (Task 1): the slice (panel -> HoldingsTable -> DOM, over the real read and derive) was re-run end to end after the commit's code was in place: `HoldingsTabPanel.exposure-agreement.test.tsx` plus `HoldingsTable.test.tsx`, 2 files, 67 tests passed, before Task 2 began.

## What changed

- `lib/key-toggle.ts` (new): `rowIsHiddenByToggle` is `keyNeedsAttention(...) || departed === true`. Its docblock names the D-16 lockstep rule and says `isLiveKey`, not this, decides totals.
- `HoldingsTable.tsx`: `HoldingRow.departed?`; the four D-16 filter and counter sites (two legacy, two design) call the predicate; the legacy body row carries `data-departed`. The now-unused `keyNeedsAttention` import is removed.
- `OpenPositionsTable.tsx`: new props `departedRows`, `showRevoked` (default true), `onShowRevokedChange`; `OpenPositionRow.departed?`. The footer loop still iterates `rows` only, with a comment saying so. Body = live rows (minus dust, minus toggled) then departed rows while the toggle is on. The empty state tests `rows.length === 0 && departedShown.length === 0`. The Holdings table's hidden-count line is reproduced verbatim under the table (COPY-Q3).
- `HoldingsTabPanel.tsx`: the two row mappers are module-level (`toSpotHoldingRow`, `toOpenPositionRow`) and build live and departed rows; both tables get the departed rows and the one `showRevoked` state; `flagByRowId` follows the rows both tables draw (derivative rows now follow the toggle too); the two read-day note memos add the departed rows while the toggle shows them. `dustIds`, `bookEquity`, `readDay`, `exposureSnapshot` and `priceGapCount` are untouched and read only live rows. The Positions header span, dust control and `bookEquity`/`dustIds` hunks (Phase 289 G1, G2, G4, G5) are not touched.

## Verification (at 08e495584)

- Plan vitest commands (Task 1, Task 2 and per-file Task 3 sets) all green with `--testTimeout=60000`: e.g. exposure-agreement 21 tests, HoldingsTable 51, per-key-rows 10, OpenPositionsTable.departed 7 (+ all-columns 23, unchanged and not in this plan's files).
- `npx vitest run --testTimeout=60000 "src/app/(dashboard)/allocations"`: 5 failed | 189 passed files, 14 failed | 3490 passed tests. All 5 failing files are in the Step 0 baseline failing set (below); none touches this plan's code. Re-run alone at `--testTimeout=120000`: 4 of those 5 files pass; `RiskTabPanel.book-series.test.tsx` still fails 2 tests (not touched by this plan).
- `npx tsc --noEmit`: exit 0, no output. `npm run lint`: exit 0 (eslint over `src/` and the planning-hygiene, route and domain checks). `npx eslint --no-cache` on the 4 source files: exit 0.
- Acceptance greps (`grep -a -c`): `rowIsHiddenByToggle(` in HoldingsTable.tsx = 4 (>=4); `data-departed` in HoldingsTable.tsx = 1; `departedHoldings` in HoldingsTabPanel.tsx = 7; `departedRows` in OpenPositionsTable.tsx = 4 (>=2); `data-departed` in OpenPositionsTable.tsx = 1; `rowIsHiddenByToggle` in HoldingsTabPanel.tsx = 3.
- `OpenPositionsTable.all-columns.test.tsx` (the 7-header guard) is byte-unchanged by this plan and green; the new departed test also pins 7 headers with departed rows shown.
- `node scripts/verify-plan-anchors.mjs <plan>`: `claims: 16 checked`, `OK: 1 plan file(s), no stale claims`, exit 0.

### Step 0 baselines (HEAD 7bce495a5, before any edit)

- `npm ci`: NOT run. The plan worktree's `node_modules` is a symlink to the phase checkout's install of the same lockfile, and the task prompt forbids install commands. No package was added or changed (T-292-SC).
- `npx vitest run "src/app/(dashboard)/allocations"` (default 5 s timeout, machine load average about 24): `69 failed | 124 passed` files, `126 failed | 3361 passed` tests (193 files, 3487 tests), duration 1067 s. 109 of the failure messages are timeouts; the rest are fixture and environment reads (`/api/benchmark/btc/prices` URL parse, missing `daily_returns`, missing `data-testid`s). The failing-file list is saved in the scratchpad only; the comparison done at the end is by file name: every file that fails after this plan is in that baseline set (`comm -13` empty).
- `npm run typecheck` at baseline: exit 0.
- Because the default-timeout baseline is load noise, every gate in this plan was run with `--testTimeout=60000` and, where one failed, re-run alone.

AGENTS.md: no Next API is used (plain React client components and a pure TS module). `node_modules/next/dist/docs/` exists (listing seen) but no Next-specific code was written, so no guide was consulted.

## PROOF-01 records

Method for every record: `cp <file> /private/tmp/claude-501/s/552213121432/scratchpad/292-p06/<name>.bak`, neuter the repo file, run the named file(s), `cp` the backup back, `cmp` it (printed `CMP_OK_*`), run GREEN. `git status` after the last neuter showed only the intended modifications. No `git checkout`, `restore`, `stash` or `reset` was run.

**Pre-fix RED (Task 1, before any production edit).** `npx vitest run --testTimeout=60000 HoldingsTabPanel.exposure-agreement.test.tsx` with the three new arms in place:
```
× with the toggle on, the departed key's spot row renders with its chip and enters no total
× with the toggle off, the departed spot row is hidden and counted
× with the toggle on, the departed swap renders and the footer is the live key's P&L
Tests  3 failed | 18 passed (21)
```
(The swap arm was then moved into Task 2's commit so Task 1's verify command is green on its own.)

**Pre-fix RED (Task 2).** `OpenPositionsTable.departed.test.tsx`, `all-columns`, exposure-agreement:
```
× departed rows count in no footer total
× toggle off hides departed and attention rows and counts them
× the hidden-count line is singular for one row and absent when the toggle is on
× only departed rows: the table is not the empty state
× only departed rows with the toggle off: the shipped empty state and the count
× an inactive-only departed key renders under the toggle with no chip, and leaves with it (OI-1)
× with the toggle on, the departed swap renders and the footer is the live key's P&L
Tests  7 failed | 44 passed (51)
```

**Pre-fix RED (Task 3).** `HoldingsTabPanel.per-key-rows.test.tsx`:
```
× a flag on a departed row marks it while shown and moves to the list when hidden
TestingLibraryElementError: Unable to find an element with the text: Flagged.
× every shown departed row is dated
TestingLibraryElementError: Unable to find an element by: [data-testid="holdings-read-day-note"]
Tests  2 failed | 59 passed (61)   (with HoldingsTable.test.tsx)
```
The HoldingsTable "filter and counter agree" arms were already green here, because Task 1 had already put the legacy pair on the predicate; N6-E below is what proves they bite.

**N6-A** (`HoldingsTable.tsx`: delete the `data-departed` attribute), `npx vitest run HoldingsTabPanel.exposure-agreement.test.tsx`:
```
× Holdings: only the live key's BTC spot row is in the table, total 40000 (EXPO-04)
× the departed key's row leaves the card and both table totals
× with the toggle on, the departed key's spot row renders with its chip and enters no total
× with the toggle off, the departed spot row is hidden and counted
AssertionError: expected [ …(2) ] to deeply equal [ 'Binance — Alpha|binance|BTC|spot' ]
AssertionError: expected 140000 to be 165000 // Object.is equality
AssertionError: expected [] to have a length of 1 but got +0
AssertionError: expected [] to have a length of 2 but got +0
Tests  4 failed | 16 passed (20)
CMP_OK_A
```
The unmarked departed row is read as a live row by the DOM helpers, which is the vacuity this marker exists to prevent (the `[ …(2) ]` token list carries the departed Beta row). GREEN after restore: `Test Files 2 passed (2)  Tests 67 passed (67)` (with HoldingsTable.test.tsx).

**N6-B** (`lib/key-toggle.ts`: drop `|| row.departed === true`), same file:
```
× with the toggle off, the departed spot row is hidden and counted
AssertionError: expected [ <tr …(4)>…(7)</tr> ] to have a length of +0 but got 1
Tests  1 failed | 19 passed (20)
CMP_OK_B
```
GREEN after restore: same 2 files, 67 passed. (See Deviations 3: the first N6-B attempt, on the plan's revoked-key fixture, stayed green, so the arm's fixture was extended.)

**N6-C** (`OpenPositionsTable.tsx`: footer loop over `[...rows, ...(departedRows ?? [])]`), `OpenPositionsTable.departed.test.tsx` + exposure-agreement:
```
× departed rows count in no footer total
× toggle off hides departed and attention rows and counts them
× only departed rows: the table is not the empty state
× Open Positions: only the live key's swap row is in the table, no untrusted note (EXPO-04)
× with the toggle on, the departed swap renders and the footer is the live key's P&L
AssertionError: expected <td colspan="7" …(2)></td> to be null
AssertionError: expected 'Total unrealized P&L (equity contribu…' to contain '+$1,200.00'
AssertionError: expected 'Total unrealized P&L (equity contribu…' to contain '+$500.00'
AssertionError: expected 'Total unrealized P&L (equity contribu…' to contain '—'
Tests  5 failed | 23 passed (28)
CMP_OK_C
```

**N6-D** (`OpenPositionsTable.tsx`: `const toggleHiddenCount = 0;`, rows still hidden), same files:
```
× toggle off hides departed and attention rows and counts them
× the hidden-count line is singular for one row and absent when the toggle is on
× only departed rows with the toggle off: the shipped empty state and the count
TestingLibraryElementError: Unable to find an element with the text: /2 holdings hidden from keys needing attention/.
TestingLibraryElementError: Unable to find an element with the text: /1 holding hidden from keys needing attention/.
Tests  3 failed | 25 passed (28)
CMP_OK_D
```
GREEN after both: `Test Files 3 passed (3)  Tests 51 passed (51)`.

**N6-E** (`HoldingsTable.tsx`: the legacy hidden counter calls bare `keyNeedsAttention` while the filter keeps `rowIsHiddenByToggle`), `npx vitest run HoldingsTable.test.tsx`:
```
× the filter and the counter agree on departed rows: an inactive-only departed key's row (no chip)
AssertionError: expected +0 to be 1 // Object.is equality
Tests  1 failed | 50 passed (51)
CMP_OK_E
```
The other three cases (live, sign-in-failing, revoked departed) stay green under the neuter, correctly: bare `keyNeedsAttention` already counts those. Only the chip-less inactive-only departed row separates the two predicates.

**N6-F** (`HoldingsTabPanel.tsx`: leave the departed rows out of `renderedIds`), `npx vitest run HoldingsTabPanel.per-key-rows.test.tsx`:
```
× a flag on a departed row marks it while shown and moves to the list when hidden
TestingLibraryElementError: Unable to find an element with the text: Flagged.
Tests  1 failed | 9 passed (10)
CMP_OK_F
```

**N6-G** (`HoldingsTabPanel.tsx`: compute both read-day note memos over live rows only), same file:
```
× every shown departed row is dated
TestingLibraryElementError: Unable to find an element by: [data-testid="holdings-read-day-note"]
Tests  1 failed | 9 passed (10)
CMP_OK_G
```
GREEN after N6-E, N6-F, N6-G restores: `Test Files 2 passed (2)  Tests 61 passed (61)` (HoldingsTable.test.tsx + per-key-rows).

## Founder copy questions

**COPY-Q3 (Open Positions hidden-count line).** Open Positions now hides rows under the Holdings toggle, so it needs the same disclosure line. This plan reuses the Holdings table's shipped string verbatim, same element and classes: `{n} {holding|holdings} hidden from keys needing attention · Show all` (noun from `UNTRUSTED_KEY_SET_NOUN`), with `Show all` calling `onShowRevokedChange(true)`. The founder may want the noun "position" under the Open Positions table. **Merge gate: PR-C does not merge until COPY-Q3 (here) and COPY-Q1/COPY-Q2 (292-05) are answered.** The phase agent asks them at PR-C time. If the founder supplies a different string, it is an edit to `OpenPositionsTable.tsx` with the hidden-count arms in `OpenPositionsTable.departed.test.tsx` and the per-key-rows arm re-pinned to those words. No other user-visible copy was invented.

## Deviations from Plan

1. **[Rule 3 - blocked] `npm ci` not run** (see Step 0): symlinked `node_modules`, installs forbidden by the prompt. Lockfile unchanged, no package touched.
2. **[Rule 1 - verification noise] Step 0 baseline is load noise.** The default-timeout baseline shows 69 failing files, mostly timeouts at load average about 24. The final comparison is by failing file name against that set, with every gate run at 60 s timeouts. No file fails after the plan that did not fail at baseline.
3. **[Rule 1 - a gate that could not fail] N6-B on the plan's fixture.** The plan's toggle-off arm uses the revoked key Beta. `keyNeedsAttention` is already true for a revoked key, so neutering the `departed` term left that arm green (recorded: `Tests 20 passed (20)`), which is exactly the unfalsifiable gate PROOF-01 forbids. Fix: the toggle-off arm now adds an inactive-only departed key (`is_active: false`, healthy status, so no chip) to the world, so only the `departed` term hides and counts its row. The arm therefore reads `2 holdings hidden from keys needing attention` (Beta revoked plus Gamma inactive-only) where the plan said `1 holding`. The `1 holding` wording is still pinned by the Open Positions and per-key-rows arms. `KeyFx` gained an optional `is_active` field, defaulting to active, so no existing arm changed.
4. **Task 2's agreement arm lives in Task 2's commit.** It was written with Task 1's arms but moved, so each task's verify command is green at its own commit.
5. **per-key-rows.test.tsx** gains a `next/navigation` mock (the unmatched-flag list mounts a banner that reads the router, as `HoldingsTabPanel.flagged-rows.test.tsx` already mocks) and `payload`/`renderPanel` take an optional `extra`. Existing arms are unchanged except the two re-pointed ones.
6. **Commit trailers omitted.** The attribution reminder asked for AI trailers; the founder's standing memory rule "No AI authorship attribution" (2026-10-20) takes precedence, so none were added.

## Findings (not edited)

- **Other fixtures describing a payload the read no longer produces.** These hand-build a departed key's rows (disconnected or revoked) into `holdingsSummary`. They still pass, because the live attention filter still hides such rows, but they no longer describe what the read returns after 292-04:
  - `HoldingsTabPanel.key-read-notes.test.tsx` (disconnected or revoked keys' rows at lines 120, 220, 447, 535)
  - `HoldingsTabPanel.flagged-rows.test.tsx` and `HoldingsTabPanel.dust.test.tsx` (a live revoked key `key-bad`)
  - `HoldingsTabPanel.test.tsx` and `components/HoldingsTable.derivatives-only.test.tsx` (revoked-key rows passed straight to the tables)
- **Empty body under the toggle.** With the toggle off and every live Open Positions row on an attention key (and no dust), the table renders its header and footer with an empty body; the hidden-count line under it is the only explanation. No copy was invented for that state (the Holdings table prints "No holdings to display." there). If the founder wants one, it is a copy question for PR-C.
- **Behaviour change by design.** With the toggle off, Open Positions now also hides live attention rows from its body (before: spot only). Its footer still counts them, disclosed by the shipped key-trust note, so no figure moves.

## Deferred Issues (out of scope, not fixed)

- `RiskTabPanel.book-series.test.tsx` fails 2 to 3 tests (`var-expected-shortfall`, `correlation-matrix` not found, "ready, empty legacy strategies"), also at Step 0 baseline, and still fails when re-run alone at `--testTimeout=120000`. It does not render Holdings code. Not investigated.
- Four other baseline-failing files (`AllocationsTabs.connect-key-predicate`, `AllocationsTabs.scenario-state-preservation`, `ContributionWizardOverlay`, `ScenarioFactsheetChart.period-presets`) fail only under the full-directory load and pass alone.

## Known limits reported (from the plan, unchanged)

- Departed rows are the key's last read: not re-priced, not in any total, dated by the read-day notes only while the toggle shows them.
- An inactive-only departed key has no chip, so its rows render under the toggle with normal figure styling and are hidden when it is off. PROD holds 0 such keys (2026-12-20 reading).
- `size_at_decision_usd`, the Scenario composer's disclosure parts and the two over-time series are not touched by this plan (see the 292-04 summary).

## 155.2 classification

PR-C, HELD, stacked on PR-A (this plan builds on 292-02's Open Positions unit cell). It changes which rows render under the toggle and moves no figure of its own. It ships only with 292-04, 05, 06, 07, 08 and 11, and only after COPY-Q1, COPY-Q2 and COPY-Q3 are answered.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path, file access or schema change. T-292-19 and T-292-20 are mitigated and pinned by N6-C to N6-G; T-292-SC: no package added.

## Self-Check: PASSED

Files found: `src/app/(dashboard)/allocations/lib/key-toggle.ts`, `src/app/(dashboard)/allocations/components/OpenPositionsTable.departed.test.tsx`. Commits `6fc8fbc39`, `9239dfb39` and `08e495584` are ancestors of HEAD. STATE.md and ROADMAP.md were not modified.
