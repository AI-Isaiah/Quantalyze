---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
plan: 05
subsystem: allocations-ui
tags: [glance, factsheet-payload, one-series, drawdown, parity, proof-01]
requires: ["293-02", "293-04"]
provides:
  - "The Overview glance (YTD TWR, Sharpe, Max DD 12m, header day) and the S2 Total Return YTD read bookGlanceFigures(factsheetPayload)"
  - "GlancePanel.factsheet-parity.test.tsx: the one-series gate, over the real builder and the real FactsheetBody"
  - "drawdowns() counts a loss on a range's first day from the opening level 1.0"
affects: [293-06, 293-09]
tech-stack:
  added: []
  patterns:
    - "one memo per payload above the no-key early return; the glance takes figures, never a baseline"
key-files:
  created:
    - "src/app/(dashboard)/allocations/components/GlancePanel.factsheet-parity.test.tsx"
  modified:
    - "src/app/(dashboard)/allocations/AllocationDashboardV2.tsx"
    - "src/app/(dashboard)/allocations/components/GlancePanel.tsx"
    - "src/app/(dashboard)/allocations/components/GlancePanel.test.tsx"
    - "src/app/(dashboard)/allocations/components/AumByStrategyTable.test.tsx"
    - "src/app/(dashboard)/allocations/AllocationDashboardV2.rebuilding.test.tsx"
    - "src/app/(dashboard)/allocations/HoldingsTabPanel.positions-header.test.tsx"
    - "src/app/factsheet/[id]/v2/MetricsColumn.worst-drawdowns-reflow.test.tsx"
    - "src/lib/factsheet/compute.ts"
    - "src/lib/factsheet/compute.dd.test.ts"
    - "src/lib/factsheet/build-payload.arithmetic.test.tsx"
    - "src/lib/factsheet/__snapshots__/build-payload.test.ts.snap"
  deleted:
    - "src/app/(dashboard)/allocations/components/GlancePanel.scenario-parity.test.tsx"
decisions:
  - "GlancePanel drops the allKeysStale prop: a stale key blanks nothing (OI-11), so the note pointer depends only on noteBelow and an absent series."
  - "The Sharpe keeps its shipped tone rule, which already rounds at the 2 decimals it prints."
requirements-completed: []
status: complete
commits: 5
plan_head_before: f7ec2a97a72562306b7d9abcab81a73d49deb315
plan_head_after: 2ce56dd7e29eddb07e2b7a986f1481e35c958d0b
actuals:
  tokens: 17194
  tasks: 3
  commits: 5
duration: 90min
completed: 2026-12-23
---

# Phase 293 Plan 05: the glance prints the factsheet's own figures, and a first-day loss counts

The Overview glance and the S2 Total read the `FactsheetPayload` the factsheet below renders. `drawdowns()` now starts its peak at the opening level, so a range that opens on a loss shows that loss.

**Status is `partial` for one reason: two test files outside this plan's list are RED** (see "STOP"). All product code of the three tasks is committed.

HELD under P-12 until 155.2 passes.

## STOP: two test files outside the plan's list are RED

Task 2 step 4 says a RED test outside the list is a stop and a note, so neither file was edited.

- `src/app/(dashboard)/allocations/AllocationDashboardV2.ready-empty-book.test.tsx`, 2 arms: `eligible key + ready + empty book: the curve and the factsheet render, never the empty card`; `no eligible key + empty book + ready history: the connect-a-key card, no curve (170.4 D-09)`.
- `src/app/(dashboard)/allocations/OverviewRisk.history-parity.test.tsx`, 4 arms: `no eligible key and an empty book gets the connect card when the history reads ready too (D-09)`; `ready history, non-empty book: ...six widgets in order...`; `ready history, eligible key, all-closed book: six widgets and the curve (D-04)`; `ready history: #mandate is the last section...`.

RED, all six: `TypeError: Cannot read properties of undefined (reading 'length')`. Cause: both files mock the payload builder with `{ stub: true }`. The dashboard now reads `payload.dates`, which a real payload always has. No assertion disagrees with the new behaviour.

Proposed fix, one line in each file, no assertion touched: `{ stub: true }` becomes `{ dates: [], strategyMetrics: {} }`, the change already made in the in-list `AllocationDashboardV2.rebuilding.test.tsx`. It was applied temporarily and both files passed (inside a 7-file run, 255 of 255), then both were restored from byte backups. A tolerant `bookGlanceFigures` was not chosen: it would guard production code against a test double.

`AllocationsTabs.connect-key-predicate.test.tsx` uses the same stub and stays green.

## Tasks

| Task | What | Commits |
|---|---|---|
| 0 (gate) | `git merge-base --is-ancestor origin/ship/289-bookaum-ui HEAD` exit 0; `git ls-tree HEAD` prints a blob line for `AumByStrategyTable.tsx` | none |
| 1 (tracer) | glance memo, `figures` prop, 1-decimal cells, S2 Total, header day | `a81f60291` (test), `cdd89aa56` (feat) |
| 2 | states, re-pointed tests, scenario-parity test retired | `028a3e283` (test) |
| 3 | opening-level peak in `drawdowns()` | `6e8080453` (test), `2ce56dd7e` (fix) |

`node scripts/verify-plan-anchors.mjs <plan>`: exit 0, 4 claims, before the first edit.

## Verification

- Task 1 verify: 2 files, 14 passed.
- Task 2 files: green inside the 7-file run (255 passed, with the proposed two-file fix applied).
- Task 3: 17 files that exercise `drawdowns()` directly, 504 passed and 3 failed (the snapshot below). After the snapshot update `build-payload.test.ts` passes 33 of 33, and with the phase-29 and phase-52 guards 45 of 45.
- `npx tsc --noEmit -p .`: exit 0 on the final tree. `npx eslint` on the changed files: 0 errors.
- **Not run:** the folder-wide run and the plan's directory-wide verify commands (`allocations`, `src/lib/factsheet`, `widgets/performance`), including `copy-census`, `degrade-warning-scan`, `mt5-parity-surfaces` and `phase-63`. The coordinator limited runs to touched files during this plan. CI must cover them. A test that pins a drawdown on a series opening on a loss could still be RED there.
- A3 timing, 1,096-day fixture: one `bookGlanceFigures` call 40.0 to 43.2 ms; the builder itself 207.3 ms.
- Acceptance greps: `bookGlanceFigures(factsheetPayload)` 1; `totalYtdTwr={glanceFigures.ytd}` 1; the scenario-parity file is absent.

## TDD Gate Compliance

`check tdd-red-evidence` answered `RED_EVIDENCE_OK` (`target_test_failed`) for Task 1 (`Sharpe is the KPI strip's Sharpe, byte for byte`: `expected '9.87' to be '1.15'`) and Task 3 (`a first-day loss counts in full`: `expected +0 to be close to -0.1`). Both failed on the planned assertion. Task 2 changes tests only.

Task 1's RED before the implementation, first arm: `glance-ytd: expected '+11.46%' to be '+79.5%'`, the FIND-10 shape.

## PROOF-01 records

Byte backup in the session scratchpad, neuter, run, `cp` back, `cmp` exit 0, run again GREEN. No neuter is in a commit.

### N13 - the YTD cell fed from the live baseline

- Neuter: `figures={{ ...glanceFigures, ytd: props.liveBaselineMetrics?.ytdTwr ?? null }}`.
- First RED: `× YTD TWR is the factsheet's year-to-date return, and the S2 Total prints the same digits` / `AssertionError: glance-ytd: expected '+11.5%' to be '+79.5%' // Object.is equality` / `Tests  3 failed | 3 passed (6)`
- Restored, cmp 0. GREEN: `Tests  6 passed (6)`.

### N14 - Max DD 12m at 2 decimals

- Neuter: `formatUnsignedPercent(maxDdShown, 2)`.
- First RED: `× Max DD 12m is the strip's Max DD with the factsheet's range set to the trailing 365 days` / `AssertionError: Max DD string: expected '-8.95%' to be '-8.9%' // Object.is equality` / `Tests  3 failed | 3 passed (6)`
- Restored, cmp 0. GREEN: `Tests  6 passed (6)`.

### N15 - the stale collapse restored on YTD

- Neuter: `figures={allKeysStale ? { ...glanceFigures, ytd: null } : glanceFigures}`.
- First RED: `× with every key stale the glance prints what the factsheet below it prints (OI-11), through its last return day (OI-14)` / `AssertionError: expected '—' to be '+79.5%' // Object.is equality` / `Tests  1 failed | 5 passed (6)`
- Restored, cmp 0. GREEN: `Tests  6 passed (6)`.

### N15b - the old peak seed

- Neuter: `let peak = 1;` to `let peak = -Infinity;` in `compute.ts`.
- First RED: `× a first-day loss counts in full` / `AssertionError: expected +0 to be close to -0.1, received difference is 0.1, but expected 5e-13`. The glance arm: `expected '-2.0%' to be '-10.0%'` / `Tests  5 failed | 16 passed (21)`
- Restored, cmp 0. GREEN: `Tests  21 passed (21)`.

### N15c (extra) - YTD toned at 2 decimals

- Neuter: `signTone(ytd, 2, 100)`.
- RED: `× a figure that prints 0.0% is neutral: no green gain and no red loss the reader cannot see` / `AssertionError: glance-ytd: expected 'mt-1 font-mono text-lg font-medium ta…' not to match /text-(positive|negative)/`. Run together with Task 3's failing tests, `7 failed | 20 passed (27)`, of which this is one.
- Restored, cmp 0. GREEN in the 17-file run.

## PROOF-01 records for the review fixes (run 2026-12-23 at `232a5b486`)

Each neuter: byte backup, edit, run, `cp` back, `cmp`, run again.

### N27 - the glance's YTD dash loses its reason (`9848988ed`)

- Neuter in `src/app/(dashboard)/allocations/components/GlancePanel.tsx`: `(ytd === null && <span className="sr-only">{NO_RETURN_SR}</span>)` becomes `null`.
- Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/components/GlancePanel.test.tsx' 'src/app/(dashboard)/allocations/components/GlancePanel.factsheet-parity.test.tsx'`
- First RED: `× warm-up (one return): dashes, and the pointer only when a note renders below` / `AssertionError: expected '—' to be '—No return to show for this year yet.' // Object.is equality` / `Tests 4 failed | 57 passed (61)`
- Restored, cmp 0. GREEN: `Tests 61 passed (61)`.

### N28 - a compute time prints under withheld figures (`9848988ed`)

- Neuter in `src/app/(dashboard)/allocations/components/GlancePanel.tsx`: `{figures.seriesEndDay !== null && derivedCurveComputedAt` becomes `{derivedCurveComputedAt`.
- Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/components/GlancePanel.test.tsx' 'src/app/(dashboard)/allocations/components/GlancePanel.factsheet-parity.test.tsx'`
- First RED: `× rebuilding: three colourless dashes, each pointing at the missing-data note below` / `AssertionError: expected 'Allocation at a glanceAUM—AUM appears…' not to contain 'Computed'` / `Tests 1 failed | 60 passed (61)`
- Restored, cmp 0. GREEN: `Tests 61 passed (61)`.

### N29 - the factsheet cache key does not move (`9c8e68b7d`)

- Neuter in `src/app/factsheet/[id]/v2/page.tsx`: `"factsheet-v2-payload-v40"` becomes `"factsheet-v2-payload-v39"`.
- Command: `npx vitest run --maxWorkers=2 'src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx' 'src/app/factsheet-share/[token]/page.cache-isolation.test.tsx'`
- First RED: `× 3. the token lane does not shift the PUBLIC lane's key shape — a published sibling still caches under its own id and analytics run alone` / `AssertionError: expected [ 'factsheet-v2-payload-v39', …(5) ] to deeply equal [ 'factsheet-v2-payload-v40', …(5) ]` / `Tests 5 failed | 24 passed (29)`
- Restored, cmp 0. GREEN: `Tests 29 passed (29)`.

## Follow-up after verification: the return beside the equity curve (2026-12-23, PR-D)

The verifier and Phase 311 both found that `EquityChart.tsx` printed last level / first level - 1, so deposits and withdrawals counted. The coordinator ruled it a defect and asked for a held PR. `bookPeriodReturn` (`lib/book-period-return.ts`) now reads the factsheet payload. Commits `e81af4219`, `b0c2bb3a1`.

Pre-fix RED (parity test on the shipped code): `AssertionError: expected '-12.62%' to be '+4.16%'` (1M) and `expected '+62.42%' to be '+52.49%'` (YTD) / `Tests  5 failed | 1 passed (6)`.

Review round 1, two MEDIUMs, both fixed in `b0c2bb3a1`: a custom range from the curve's first day printed a dash (found by both reviewers), and so did a one-day range.

Neuters at `b0c2bb3a1`, each with a byte backup, `cp` back and `cmp`. Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/AllocationDashboardV2.curve-return-parity.test.tsx'`

### N37 - the chart is not given the factsheet payload

- Neuter in `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx`: `({ ...props, factsheetPayload })` becomes `(props)`.
- First RED: `× each period prints the compounded daily returns, and the digits the factsheet prints for that period` / `AssertionError: expected '—No return to show for this period.' to be '+4.16%' // Object.is equality` / `Tests 4 failed | 4 passed (8)`
- Restored, cmp 0. GREEN: `Tests 8 passed (8)`.

### N38 - 1M printed on a shorter record

- Neuter in `src/app/(dashboard)/allocations/lib/book-period-return.ts`: `recordCoversWindow(dates, 30)` becomes `true`.
- First RED: `× null without a payload, without a range, for a range outside the record, and under 1M of record` / `AssertionError: expected 0.02832813080590202 to be null` / `Tests 1 failed | 7 passed (8)`
- Restored, cmp 0. GREEN: `Tests 8 passed (8)`.

### N39 - a custom range starting before the record

- Neuter in `src/app/(dashboard)/allocations/lib/book-period-return.ts`: `customRange && recordCoversWindow(dates, new Date(`${customRange.start}T00:00:00Z`))` becomes `customRange`.
- First RED: `× null without a payload, without a range, for a range outside the record, and under 1M of record` / `AssertionError: expected 0.046978522655554134 to be null` / `Tests 1 failed | 7 passed (8)`
- Restored, cmp 0. GREEN: `Tests 8 passed (8)`.

### N40 - the round 1 defect: the curve's first day refused

- Neuter in `src/app/(dashboard)/allocations/lib/book-period-return.ts`: `recordCoversWindow(dates, new Date(`${customRange.start}T00:00:00Z`))` becomes `customRange.start >= dates[0]`.
- First RED: `× the custom picker's default range is the whole curve, so it prints what ALL prints` / `AssertionError: expected '—No return to show for this period.' to be '+97.96%' // Object.is equality` / `Tests 1 failed | 7 passed (8)`
- Restored, cmp 0. GREEN: `Tests 8 passed (8)`.

### N41 - 1M one day too long

- Neuter in `src/app/(dashboard)/allocations/lib/book-period-return.ts`: `- 29 * DAY_MS` becomes `- 30 * DAY_MS`.
- First RED: `× each period prints the compounded daily returns, and the digits the factsheet prints for that period` / `AssertionError: expected '+3.73%' to be '+4.16%' // Object.is equality` / `Tests 1 failed | 7 passed (8)`
- Restored, cmp 0. GREEN: `Tests 8 passed (8)`.

### N42 - the round 1 defect: a one-day range refused

- Neuter in `src/app/(dashboard)/allocations/lib/book-period-return.ts`: `days.length === 0` becomes `days.length < 2`.
- First RED: `× a range of one day is that day's return, never a dash` / `AssertionError: expected null to be close to 0.006432153671988353, received difference is 0.006432153671988353, but expected 5e-13` / `Tests 1 failed | 7 passed (8)`
- Restored, cmp 0. GREEN: `Tests 8 passed (8)`.

### N43 - the dash without its reason

- Neuter in `src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx`: `{periodReturn === null && <span className="sr-only">{NO_PERIOD_RETURN_SR}</span>}` becomes `(removed)`.
- First RED: `× a record that starts after the period does: a dash with its reason, never a part-period figure` / `AssertionError: expected '—' to be '—No return to show for this period.' // Object.is equality` / `Tests 1 failed | 7 passed (8)`
- Restored, cmp 0. GREEN: `Tests 8 passed (8)`.

Not changed, for the founder: the drawn line and its hover text still show the account level as a percentage.

## Tests whose expectation changed (RED on the Task 1 tree)

**`GlancePanel.scenario-parity.test.tsx`, deleted (G3 supersedes 198 SC-2).** 8 arms RED: the seven payload cases and the 289 G1 arm, `TypeError: Cannot destructure property 'ytd' of 'figures' as it is undefined.` The RED is the removed prop, not a string comparison. N14 is the record that the old 2-decimal string fails the new contract.

**`GlancePanel.test.tsx`.** The builder is real here now; expected figures are hand literals (+4.5%, -5.0%, Sharpe 0.43 and 0.60, arithmetic in the file).

| Case | RED | Now |
|---|---|---|
| 400-day record | `expected '—' to be '+4.21%'` | series figures at 1 decimal |
| 60-day record withholds Sharpe | `expected undefined to be 'Withheld until the record reaches 90 …'` | same rule, record from the payload |
| 200-day record | `expected '—' to contain '1.37'` | `0.60` with the marker |
| C7 rebuilding prints figures | `expected '—No live figures yet. See the note be…' to be '+4.21%'` | dashes, no tone (supersedes 198 C7) |
| both stamp cases | `expected 'Allocation at a glance…' to contain 'Figures through Nov 6, 2026…'` | same strings, from the series |
| 198-UAT-01, nine reasons | `expected '—No live figures yet. See the note be…' to be '+4.21%'` | dashes that point at the note; the note still names neither return nor risk |
| all keys stale, rebuilding | `glance-ytd: expected '—No live figures yet. See the note be…' to be '—'` | the dashes point at the note |
| a printed value carries no pointer | `expected 'Allocation at a glanceAUM—AUM appears…' not to contain 'No live figures yet. See the note bel…'` | ready history with a note below |
| withheld Sharpe carries no pointer | `expected '—No live figures yet. See the note be…' not to contain 'No live figures yet. See the note bel…'` | same, ready history with a note |

Three cases stayed green while the builder was mocked to null and were re-pointed so they keep testing something: `allKeysStale collapses…` (now: values print), `a missing live baseline…` and `a ready book with no live baseline…` (now: a book with no returns yet).

**`AumByStrategyTable.test.tsx`.** `the Total's Return YTD reads the glance's YTD TWR source`: `expected undefined to be '+4.2%'`; now both print `+4.5%`. The stale case (green under the null builder) now expects both values; a new case pins dash with dash.

**`AllocationDashboardV2.rebuilding.test.tsx`.** Two `ready` arms: `TypeError: Cannot read properties of undefined (reading 'length')`; the builder stub is now an empty payload.

**`HoldingsTabPanel.positions-header.test.tsx`.** The mount passes `figures` instead of the removed props; no expectation moved.

**`build-payload.test.ts` snapshot (TypeScript only; nothing under `analytics-service` reads it).** Three pins RED: `Snapshot … single-key geometric payload is byte-identical (whole-payload pin) 1 mismatched`, and the composite and api pins. A structural diff shows only `bootstrapCI.max_dd` (interval and histogram; not in the arithmetic composite) and `styleDrift.h2` `longest_dd`, `pain_index`, `ulcer_index` moved. Example: the second half's longest drawdown 9 to 13 days.

**`build-payload.arithmetic.test.tsx`.** Comments only. Its arm `DIFFERS from the geometric drawdowns` did not go RED: the two rules still differ on day 2 (-0.10 against -0.12).

No golden shared with Python pinned the old behaviour in the files run here.

## Task 3: callers and what moves

Every non-test caller of `drawdowns` passes `cumEq` output, which opens at 1.0. None passes dollars or a re-based slice of equity.

| Caller | Input |
|---|---|
| `compute()` in `compute.ts` | `cumEq(rets)`, geometric arm |
| `calmarByYear` | `cumEq` of that year's returns |
| `headlineStats` in `bootstrap.ts` | `cumEq(rets)`; the point and every resample use this one function |

Through `compute()` this reaches the strategy and Overview factsheets, `windowView` ranges, the Scenario factsheet body, `style-drift` halves and `comparator-block`. **Benchmark drawdowns move too.** Figures that move when a range opens on a loss: Max DD, Calmar, recovery factor, pain and ulcer index, longest drawdown, the drawdown chart, the Worst 10 list and bands, the per-year Calmar row. The bootstrap Max DD interval moves for almost every geometric series, because some resamples open on a loss. The arithmetic composite rule already counted a first-day loss.

**Day-one periods.** The opening level has no date in the series, so the table names the record's first day as the peak, and also as the trough when the loss is only that day (`0d` to trough). A drawdown that never recovers still prints `Unrecovered` with dashes (#1575 holds). Both are pinned by a new arm in `MetricsColumn.worst-drawdowns-reflow.test.tsx`.

## Deviations from Plan

1. **[STOP] The two out-of-list test files above.**
2. **[Coordinator limit] No directory-wide run**, see Verification.
3. **`allKeysStale` removed from `GlancePanel`.** OI-11 leaves it nothing to do, and the rebuilding pointer must render whenever the note does.
4. **`MetricsColumn.worst-drawdowns-reflow.test.tsx` gained an arm** (additive; not in the frontmatter list).
5. **The dead `peak !== 0` guard in `drawdowns()` is gone**: a peak seeded at 1 cannot be 0.
6. Commits are on `phase-293-bookperf` directly (isolation `none`). `STATE.md` and `ROADMAP.md` are untouched, and no `WINDOWS.md` entry was written.

## Open questions

1. **Scenario now disagrees with itself on a series that opens on a loss.** `computeScenario` (`src/lib/scenario.ts`) and `sampleBasisRatios` (`src/lib/sample-basis-ratios.ts`) still start the peak at the first day's close, so Scenario's KPI strip can print a shallower Max DD than the Scenario factsheet body, which moved. Both used the old rule before. Not changed here: Scenario's engine is outside this plan.
2. The header comment of `lib/book-figures.ts` still says the glance reads it. The file is not in this plan; plan 06 removes its caption.
3. 155.2 owner (RESEARCH Q8): `mt5-parity-surfaces.test.ts` labels `allocations_live_baseline` as the live baseline; that is now Scenario's strip, not the glance.
4. OI-1, OI-2, OI-11, OI-14, OI-16 and OI-17 stay assumptions for the founder to confirm.

## Founder-facing copy

None new. The sr-only `No live figures yet. See the note below.` now also renders when a rebuilding history coincides with a live baseline or with every key stale.

## Ship notes

- [ ] Delete the `TODOS.md` entry "Overview 'your live book' baseline: consider a partial-blend baseline" (Phase 151 Q6), closed by this plan because the glance now reads the composed series, which is partial-coverage by construction.
- [ ] Name that deleted entry in the PR-B CHANGELOG entry.
- [ ] The PR text says Task 3 moves the drawdowns of any strategy, book or benchmark whose range opens on a loss.

## Known Stubs

None.

## Threat Flags

None. T-293-14 is covered by N13 to N15.

## Self-Check: PASSED

- The created test, `compute.ts` and the snapshot are present; the scenario-parity test is absent.
- `a81f60291`, `cdd89aa56`, `028a3e283`, `6e8080453`, `2ce56dd7e` are ancestors of HEAD.

## Orchestrator close-out (2026-12-23)

- The two RED stub files were approved and fixed with the proposed one-line change each (`{ stub: true }` to `{ dates: [], strategyMetrics: {} }`). No assertion changed.
- **Deviation, scope extended by one line in each of two files.** 293-CONTEXT leaves "the Scenario composer's own engine" out of this phase. Task 3 changed the shared `drawdowns`, which the Scenario factsheet body reads, while `computeScenario` (`src/lib/scenario.ts`) and `sampleBasisRatios` (`src/lib/sample-basis-ratios.ts`) kept the old first-day seed. The Scenario tab would then have printed two different Max DD figures for one blend. Both now seed the peak at the opening level 1. Nothing else in the Scenario engine moved.
- RED before the change: `a blend whose range opens on a loss counts that loss in the drawdown ... expected +0 to be -0.1` and `-10% then +2% a day is a -10% drawdown from the opening level, not 0: expected +0 to be -0.1`. GREEN after: 34 files, 1155 tests (every test importing either module). The oracle is a hand literal.
- `max_dd_days` follows the same seed: a range that opens on a loss counts its first days as underwater until the opening level is passed again.
