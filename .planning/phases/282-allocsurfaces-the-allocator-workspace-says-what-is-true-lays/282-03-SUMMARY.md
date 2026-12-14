---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
plan: 03
subsystem: ui
tags: [react, allocations, scenario-composer, factsheet, copy]

requires:
  - phase: 282-02
    provides: the `isBlankSlate` boolean in ScenarioComposer (engineSet.strategies.length === 0)
provides:
  - BLANK_FACTSHEET_HEADING / BLANK_FACTSHEET_BODY module constants
  - isBlankSlate-gated factsheet slot (EmptyStateCard) and BTC Benchmark toggle
affects: []

actuals:
  tokens: 14000
  tasks: 2
  commits: 2
plan_head_before: c6d401b1160cce68580af7af4b8f21cf2fd4d2fc
plan_head_after: 0d6a2643c5689c6cd5fcf639be4aaa22b168f363

key-files:
  created: []
  modified:
    - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
    - src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx

key-decisions:
  - "Composer-side gate (the UI-SPEC's choice); ScenarioFactsheetChart.tsx and the factsheet engine are untouched"
  - "Heading and body are module constants, so copy-census rule B and PINNED_EXCEPTION_COUNT are untouched"

requirements-completed: [COPY-01]

duration: 40min
completed: 2026-12-14
status: complete
---

# Phase 282 Plan 03: Blank-slate factsheet Summary

**A Scenario that holds no strategy now shows the empty card "Scenario factsheet unavailable" in the factsheet slot, with no chart ("0 observations", the generic thesis) and no BTC Benchmark toggle; one added strategy brings both back on the next render.**

## Accomplishments

- `ScenarioComposer` renders `<EmptyStateCard heading={BLANK_FACTSHEET_HEADING} body={BLANK_FACTSHEET_BODY} />` when `isBlankSlate`, and the unchanged `<ScenarioFactsheetChart ... />` otherwise. The BTC Benchmark `<label>` is rendered only when `!isBlankSlate`, with its `disabled={!btcAvailable}` rule intact.
- Two new COPY-01 arms in the existing "blank slate (COPY-01)" describe: the empty-card arm (text, no chart call, no BTC checkbox) and the "one added strategy" arm (chart mounted, card gone, checkbox present).
- 21 pre-existing composer tests that sat on `makePayload`'s unreachable default (book mode, gate on, zero engine units) were repaired with a production-reachable constituent.

## Task Commits

1. **Task 1 (tracer)** - `4acf55257` (feat): constants, gated slot and toggle, the two arms.
2. **Task 2** - `0d6a2643c` (test): fixture repairs. PROOF-01 neuters are not commits (all restored byte-identical).

## Deviations from Plan

### Flagged for review: one assertion could not stay verbatim

**1. [Plan-sanctioned stop-and-report, resolved minimally] Test "assembled folded surface - own-book degenerate blend (0 constituents) ..."**
- The test is about a Scenario with ZERO constituents and reads the chart-bound props (`scenarioPeer`, `scenarioMandate`, `scenarioOwnBookDelta`, finite numerics). At zero constituents the chart is, by design, no longer mounted, so those props have no observable at that state (pinned by the COPY-01 arms instead).
- Repair: the test now has one added strategy (`strat-degenerate`, a three-day catalogue series, gate false so it stays blank mode), which is still a degenerate blend (below the n<10 and n<252 floors, no peer rank, no own-book delta, Diversification "Add a second strategy", blend panels in their status banners, Data-sources fold absent). Every `expect(` of the test is kept verbatim EXCEPT ONE:
  - removed: `expect(props.scenarioMandate ?? null).toBeNull();` ("no constituents -> no mandate panel"). With one constituent the composer's own `scenarioMandate` memo returns `{ constituents: [...] }` by design, so the line cannot hold.
  - added in its place: `expect(props.scenarioMandate).toEqual({ constituents: [{ name: "strat-degenerate", strategy_types: [], markets: [], leverage: 1 }] })`, i.e. the honest per-constituent metadata with no fabricated aggregate.
- The plan's acceptance criterion "removes no `expect(` line from a pre-existing test" is therefore not met for exactly this one line (`git diff c6d401b11 -- ScenarioComposer.test.tsx | grep '^-' | grep 'expect('` prints that single line). The test title was edited to say "one constituent too short to blend; the zero-constituent Scenario is the COPY-01 empty card". The `memo` still returns `undefined` at zero constituents; nothing now observes that. Reviewer decision: accept, or route the zero-constituent mandate pin elsewhere.

**Total deviations:** 1 (above), no production deviations.

## Repaired tests (name, constituent received)

Helper added: `oneKeyBook()` = `winUnits([{ id: "repair-key-a", dates: WIN_DATES }])`, one per-key unit with a full-window series (the existing `perKeyBook` idiom).

| # | Test | Constituent |
|---|---|---|
| 1 | D-02 rebuilding: no own-book series reaches the chart ... (and not in blank mode) | `...oneKeyBook()` |
| 2-5 | D-02 equityHistoryState missing / null / empty string / unrecognised -> withheld and disclosed (fail-closed), 4 rows | `...oneKeyBook()` |
| 6 | D-02 ready (regression guard): own-book series and delta flow | `...oneKeyBook()` |
| 7 | D-02 ready + a 2-point book | `...oneKeyBook()` |
| 8 | D-02 ready + a deposit day | `...oneKeyBook()` |
| 9 | D-02 ready + a non-finite persisted return | `...oneKeyBook()` |
| 10-11 | D-02 rebuilding + a non-null count of 3 / a null count with no source (D-15), 2 rows | `...oneKeyBook()` via `producerRebuildingPayload` overrides |
| 12 | T_C2 holdingsSummary present -> KpiStrip + charts + list + footer | `makePayload(oneKeyBook())` |
| 13 | T_C3b Blank slate gates the live equity baseline out of the scenario chart | `...oneKeyBook()` for book mode, then one `addStrategy` after switching to blank so the chart is mounted when the blank-mode gate is read |
| 14 | T_C4 ScenarioFactsheetChart receives scenarioSeries | `makePayload(oneKeyBook())` |
| 15 | ScenarioFactsheetChart receives NO sync-stamp props | `...oneKeyBook()` |
| 16 | T_C5 receives the scenario wealth series | `makePayload(oneKeyBook())` |
| 17 | T_C19 scenarioSeries values are wealth-form | `makePayload(oneKeyBook())` (the for-loop is now non-vacuous) |
| 18 | BENCH-01 benchmark wired as BTC close level | one per-key unit dated 2024-01-01..04: the overlay is anchored at the scenario's first date (169.4 WR-01), so a 2026 series would clip it to one point |
| 19 | D-67 closes with no close leaves the toggle disabled | `makePayload(oneKeyBook())` |
| 20 | SC11 / D-66 overlay is the close level after a dropped close | `makePayload(oneKeyBook())` |
| 21 | GUARD-01 assembled folded surface - own-book degenerate blend | one added strategy (see Deviation 1) |

The saved pre-fix failing set was exactly these 21 (D-02 describe 11, T_C2, T_C3b, T_C4, T_C5, T_C19, BENCH-01, D-67, SC11, NO-sync-stamp, GUARD-01 assembled). No test outside the set started failing.

## PROOF-01 records

Backups under the session scratchpad (`.../scratchpad/p03/F.bak`, `T.bak`), restored with `cp`, checked with `cmp`. No git checkout, restore or stash.

Command (all neuters): `npx vitest run "src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx" -t "COPY-01"`

**Pre-fix (Task 1, plan 282-02 code, new arms added):**
```
 FAIL  |jsdom| ...ScenarioComposer.test.tsx > ScenarioComposer — blank slate (COPY-01) > COPY-01 blank slate: the factsheet slot is the empty card, with no chart and no BTC toggle
TestingLibraryElementError: Unable to find an element with the text: Scenario factsheet unavailable. ...
      Tests  2 failed | 5 passed | 490 skipped (497)
```
After the gate: `Tests  7 passed | 490 skipped (497)`. Whole composer file pre-repair: `Tests  21 failed | 476 passed (497)`; post-repair: `Tests  497 passed (497)`.

**Neuter A (slot ignores isBlankSlate):** edit `{isBlankSlate ? (` -> `{false ? (` at the factsheet slot.
```
 FAIL ... > COPY-01 blank slate: the factsheet slot is the empty card, with no chart and no BTC toggle
TestingLibraryElementError: Unable to find an element with the text: Scenario factsheet unavailable.
 FAIL ... > COPY-01 one added strategy mounts the factsheet and the BTC toggle   (same precondition line)
      Tests  2 failed | 6 passed | 489 skipped (497)
```
Restore: `cp F.bak ScenarioComposer.tsx; cmp F.bak ScenarioComposer.tsx` printed no difference (CMP_OK). GREEN: `Tests  8 passed | 489 skipped (497)` (8 = 7 COPY-01 arms plus the renamed GUARD-01 test, whose title now contains "COPY-01").

**Neuter B (toggle unconditional):** edit `{!isBlankSlate && (` before the BTC `<label>` -> `{true && (`.
```
 FAIL ... > COPY-01 blank slate: the factsheet slot is the empty card, with no chart and no BTC toggle
AssertionError: expected <input disabled …(2)></input> to be null
      Tests  1 failed | 7 passed | 489 skipped (497)
```
Restore: `cp` + `cmp` clean (CMP_OK). GREEN: `Tests  8 passed | 489 skipped (497)`.

**Neuter C (repair is real):** in T_C4, `makePayload(oneKeyBook())` -> `makePayload()`; ran `-t "T_C4 ScenarioFactsheetChart"`.
```
 FAIL ... > ScenarioComposer — Phase 10 Plan 06b > T_C4 ScenarioFactsheetChart receives scenarioSeries (DailyPoint[])
AssertionError: expected "vi.fn()" to be called at least once
      Tests  1 failed | 496 skipped (497)
```
Restore: `cp T.bak` + `cmp` clean (CMP_OK). GREEN: `Tests  1 passed | 496 skipped (497)`.

## Verification

- Task 2 verify 1 (seven files incl. `copy-census.test.ts`): `Test Files  7 passed (7)`, `Tests  637 passed (637)`.
- `AllocationsTabs`: `Test Files  8 passed (8)`, `Tests  146 passed (146)`.
- `npx tsc --noEmit`: no output. `npx eslint` on both files: no output.
- `git diff c6d401b11 -- src/__tests__/copy-census.test.ts scripts/copy-census ScenarioFactsheetChart.tsx` is empty. `grep -ac 'heading="Scenario factsheet unavailable"'` on the composer: 0.
- Starting commit `c6d401b11`, last commit `0d6a2643c` (`commits: 2`, measured with `git rev-list --count`).

## Observation for review (not acted on, per the plan)

The "Illustrative shape only - no live capital connected" line is gated on `scenarioAum <= 0` and sits in the same wrapper, so for an allocator with no live capital (`scenarioAum` 0) it will render beneath the empty factsheet card. For a blank slate that holds a live book's holdings it will not. I did not render this case (no dev server per the dispatch); it is read from the source (`scenarioAum = sanitizedManualAum ?? liveHoldingsSum`, the conditional after the toggle). The UI-SPEC does not list it for a blank slate, and it was left unchanged.

## Known Stubs

None.

## Self-Check: PASSED

Both commits exist (`4acf55257`, `0d6a2643c`), both modified files exist, `isBlankSlate` count in the composer is >= 4, `BLANK_FACTSHEET_HEADING` count >= 2, STATE.md and ROADMAP.md untouched.
