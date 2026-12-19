---
phase: 283-factsheetpanels-the-factsheet-s-advanced-disclosure-carries
plan: 02
subsystem: factsheet
tags: [factsheet, advanced-disclosure, trade-metrics, allowlist-parser, record-gate, dollar-gate, proof-01]
requires: []
provides:
  - "parseTradeStats: allowlist parser of strategy_analytics.trade_metrics (src/lib/factsheet/trade-stats.ts)"
  - "payload.tradeStats on the native payload and on usdView.payload, absent when the row stores none"
  - "every Phase 283 payload and comparator type (TradeStats, TradeDollarFigures, TradeMixCounts, PanelSeries, PanelSeriesBlock, ExposurePoint, TurnoverPoint, the two absent-cause unions, FactsheetCommon.tradeStats / panelSeries, ComparatorBlock.rollingCorr / rollingCorrPaired)"
  - "factsheet-trades section id, predicate, contents-line entry and mount; advancedSectionContent(view, showSignatures, scenarioMode = false)"
  - "TradesAndPositionsPanel with the Trade statistics figure (plan 283-07 adds Trade mix to the same body)"
affects: [283-03, 283-04, 283-05, 283-07, 283-09]
tech-stack:
  added: []
  patterns:
    - "untrusted JSONB crosses the server boundary only through a named-key allowlist parser (parseMtmSeriesPayload idiom)"
    - "one predicate feeds both the section mount and the contents line"
key-files:
  created:
    - src/lib/factsheet/trade-stats.ts
    - src/lib/factsheet/trade-stats.test.ts
    - src/lib/factsheet/fetch-and-build-payload.panels.test.ts
    - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx
    - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx
  modified:
    - src/lib/factsheet/types.ts
    - src/lib/factsheet/fetch-and-build-payload.ts
    - src/app/factsheet/[id]/v2/FactsheetView.tsx
    - src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx
    - src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx
key-decisions:
  - "Trade figures take no record gate (counts and per-trade ratios are not annualized); proven on a 60-day BTC-paired record whose alpha and information ratio read withheld beside them"
  - "Expectancy per trade is null for a native-unit record (V-1): the producer's P&L unit is unverified for inverse contracts"
  - "The factsheet-trades predicate also requires observations, so the census arm 'a record with no observations ... has no section with content' stays byte-identical and green (196 D-04)"
metrics:
  tasks: 2
  completed: 2026-12-10
status: complete
actuals:
  tokens: 60000
  tasks: 2
  commits: 3
plan_head_before: 0cdb8e15b65fd9ec2643a4207366506f799aaf3b
plan_head_after: 83016f826b5caf6aa275f1a6732a14f2f5398c47
---

# Phase 283 Plan 02: Trades and positions, the phase tracer Summary

**A stored `strategy_analytics.trade_metrics` row now reaches a rendered, gated Trade statistics figure inside Advanced, through the real builder, an allowlist parser, the payload (native and USD view) and a mount predicate that also names the section in the contents line.**

## What was built

- **Tracer (Task 1).** `trade_metrics` rides the existing `strategy_analytics ( ... )` embed (no new query, no new route). `parseTradeStats(raw, flags, returnsUnit)` keeps only named keys, finite numbers, non-negative counts and `win_rate` inside [0, 1], reads each `trade_mix` bucket's `count` only, and never reads per-trade P&L or any `total_notional`. `buildFromResolved` parses it once and spreads `tradeStats` onto the native payload and onto `usdView.payload` (by spread, only when present, so a payload without trade metrics is byte-identical). Every Phase 283 payload and comparator type landed here, so the wave-2 plans touch no shared type file.
- **Section wiring.** `advancedSectionContent` gained `factsheet-trades` and an optional third parameter `scenarioMode = false`. The predicate is `!scenarioMode && view.dates.length > 0 && (ingestSource === "api" || total_positions >= 1)`. It feeds the `CollapsibleSection` mount and the `advancedSectionList` entry. `ALL_SECTIONS_PRESENT` carries `false` for it (the full layout never mounts the panel) and its comment says so. `tradeStats` survives `useBasisSeriesView` (it spreads the payload); the section arm opens Advanced on a real `FactsheetView` and reads the value.
- **Trade statistics figure (Task 2).** 21 rows in four groups (Trades, Positions, Risk-reward, Dollar figures), each printed once with the UI-SPEC label and formatter; a null cell prints an uncoloured em-dash; a group whose every cell is null prints "{Group} figures are not computed for this strategy."; the Dollar figures group prints the gated line (`dollar-gate-line`) when `dollars === "gated"`, with no dollar sign anywhere in the panel, and absent is decided before gated. `ScopeNote` "Full history" shows while a range is selected; `BaseLeverageNote` shows while the page is levered. The panel imports no record gate.

## Recorded facts

- **V-1, read from the producer.** `win_rate` is a fraction in [0, 1] (the producer emits `round(win_rate, 4)`; `pct` scales by 100), so the parser keeps it only inside [0, 1] and reads 60 as null. Expectancy is computed from `realized_pnl`, documented as dollar sums: quote-currency dollars for a USD-returns record, where it prints with `formatUsdSigned` in Dollar figures. It is **unverified for a native-unit (coin-margined) record** (no inverse-contract handling, fees summed in whatever currency charged), so the parser reads `expectancy` as null whenever `returnsUnit` is non-null and the cell prints an em-dash, never a `$` figure. **Open for Phase 286 WRITERS**: the writer must state the P&L unit.
- **The recorded founder deviation** (CONTEXT and ROADMAP Phase 283, 2026-12-09) is implemented as recorded: Trades & positions mounts for a record with observations that is API-sourced or whose trade metrics show at least one position, never in the full layout or scenario mode. API with no stored metrics shows "Trade metrics are not computed for this strategy."; zero positions shows "No trades are recorded for this strategy."; a CSV daily-returns record with no positions does not mount; a record with no observations mounts no Trades section (196 D-04).
- **Record gate.** Per the CONTEXT line "Clarified 2026-12-09 at plan check", trade figures take none. The arm builds a 60-day BTC-paired API record, asserts `recordClears(figureRecord) === false` first (a fixture that clears the gate would pass vacuously), then asserts all 21 cells print their values while the KPI strip's "α vs BTC" and "IR vs BTC" read "—" on the same record.
- **Dollar gated state.** This plan renders the gated state the payload carries. The per-viewer strip that writes `dollars: "gated"` is plan 283-04 (`withViewerAum`).

## Verification

| Command | Result |
|---|---|
| `npm run test -- src/lib/factsheet/fetch-and-build-payload.panels.test.ts "…/TradesAndPositionsPanel.test.tsx" "…/FactsheetBody.census.test.tsx" "…/FactsheetBody.advanced.test.tsx"` (Task 1, after the tracer) | 4 files, 69 tests passed |
| `npm run test -- fetch-and-build-payload.test.ts …single-key-conventions.test.ts …benchmark.test.ts` | 3 files, 201 tests passed |
| `npm run test -- trade-stats.test.ts fetch-and-build-payload.panels.test.ts TradesAndPositionsPanel.test.tsx FactsheetBody.advanced.test.tsx FactsheetBody.census.test.tsx` (Task 2) | 5 files, 96 tests passed |
| `display-sign-single-source`, `copy-census`, `FactsheetBody.no-demo-content` | 3 files, 68 tests passed; no allowlist or exception row added for the two new files |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0, 4 warnings, none in a file this plan touched; every `check-*` script OK |
| plan verification: `src/lib/factsheet` + `src/app/factsheet` + the two gate suites | 4,187 tests passed; 4 failed, see below |

Acceptance greps (all met): `tradeStats?: TradeStats` 1, `panelSeries?: PanelSeries` 1, `rollingCorr` 4, `trade_metrics` in the builder 2, `parseTradeStats` in the builder 2, `factsheet-trades` in `FactsheetView.tsx` 7, `view.dates.length > 0` 4 (HEAD 3), `"factsheet-trades": true` in the census test 1, `dollar-gate-line` 1, `trades-say-why` 1, `factsheet-trades` in the advanced test 4, `recordClears` in the panel test 3 and **0 in the panel**. The census arm "a record with no observations, streaks, stress windows or correlations has no section with content" is byte-identical to `0cdb8e15b` (`diff` of the sed-extracted arm prints nothing).

### Failures in the plan-verification run, none caused by this plan

- `src/lib/factsheet/compute.conventions.test.ts` (2 tests, fixtures B and C): a FROZEN snapshot mismatch on the `skew` field. The file and `compute.ts` are untouched by this plan (`git diff 0cdb8e15b..HEAD` over them is empty); it failed identically in the first full run, taken after Task 1. It reads as a last-digit floating-point difference on this machine. **The shared `node_modules` is older than this branch's lockfile (next 16.4.2 vs 16.5.0, knip 6.41 vs 6.44; vitest, react and typescript match)**, so I cannot say whether the drift contributes; I did not run the file on an unmodified base, so "pre-existing" is an inference from the untouched code, not a measurement.
- `FactsheetView.headline-coverage.test.tsx` (Test E) and `FactsheetView.window-kpis.test.tsx` ("one index short…"): `Test timed out in 5000ms` in the one full run that overlapped a background `npm run lint`. Both passed in the first full run and passed when rerun alone (2 files, 238 tests). A load timeout, not an assertion failure.

## PROOF-01 records

Every neuter edited a byte-backed copy (`cp` to a scratch backup, edit, run, `cp` back, `cmp` printed no difference, rerun GREEN). No `git checkout`, `restore` or `stash` was used on uncommitted work. The first RED of each arm is the verbatim line below (vitest prints it as `FAIL  |jsdom| <file> > <describe> > <test>`; long names are truncated at 230 characters by my filter, nothing else is edited).

### R-1 and R-2, the tracer arms against HEAD (before any implementation)

- Edit: none; the tests were written first against `0cdb8e15b`.
- Command: `npm run test -- src/lib/factsheet/fetch-and-build-payload.panels.test.ts "src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx"`
- RED: `FAIL |jsdom| src/lib/factsheet/fetch-and-build-payload.panels.test.ts > 283-02 tracer: strategy_analytics.trade_metrics reaches payload.tradeStats > an embedded trade_metrics row builds tradeStats through the allowlist, never leaking per-trade P&L or notional` / `AssertionError: expected undefined to be 12`; the native-unit arm the same. The section and census files failed to load: `Error: Failed to resolve import "@/lib/factsheet/trade-stats"`.
- After adding the parser (before the wiring), the arm-named REDs: `FAIL … TradesAndPositionsPanel.test.tsx > the Trades & positions section mounts inside Advanced (283-02 tracer) > with Advanced opened, the contents line names it after Streaks and the Total trades row reads the stored count` / `AssertionError: expected 'AdvancedPerformance · Distribution · …' to contain 'Streaks · Trades & positions'`; and `FAIL … FactsheetBody.census.test.tsx > empty sections are not rendered (D-04) > advancedSectionContent: each predicate flips on its own field and no other` / `AssertionError: expected { 'factsheet-perf': true, …(5) } to deeply equal { 'factsheet-perf': true, …(6) }`.
- GREEN: `Test Files 4 passed (4)`, `Tests 69 passed (69)` after the wiring.

### R-3, the Task 2 panel arms against the Task 1 panel

- Edit: the Task 1 panel (`git show HEAD:…/TradesAndPositionsPanel.tsx`) swapped in over the full panel, which was backed up first.
- Command: `npm run test -- src/lib/factsheet/trade-stats.test.ts "src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx"`
- RED: `Test Files 1 failed (1 of 3)`, `Tests 10 failed | 53 passed (63)`; first line `FAIL … TradesAndPositionsPanel.test.tsx > Trade statistics: every UI-SPEC row prints once with its formatter > prints the 21 rows with their labels in reading order, and nothing else is a row` / `AssertionError: expected [ [ 'Total trades', '4' ] ] to deeply equal [ [ 'Total trades', '4' ], …(20) ]`.
- Restore: `cmp` against the backup printed no difference. GREEN: `Test Files 5 passed (5)`, `Tests 96 passed (96)`.
- Note: the parser arms and the Advanced arms were already GREEN here, because Task 1 had landed the parser and the wiring; their REDs are neuters D and E.

### Neuter A, the record gate must not apply

- Edit: in `TradesAndPositionsPanel.tsx`, import `recordClears` and print an em-dash for every value whenever `payload.figureRecord` fails it (a module flag set in the component, read in `StatRows`).
- Command: `npm run test -- "src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx"`
- RED (first): `FAIL |jsdom| …/TradesAndPositionsPanel.test.tsx > Trade statistics: no record gate (CONTEXT, Clarified 2026-12-09 at plan check) > a BTC-paired API record under the 90-day minimum prints every trade figure unchanged while its alpha and information ratio are withheld` / `AssertionError: expected [ [ 'Total trades', '—' ], …(20) ] to deeply equal [ [ 'Total trades', '4' ], …(20) ]`. Also RED: `… > a CSV record under the minimum with a position mounts the section and prints every trade figure unchanged`. `Tests 2 failed | 19 passed (21)`. The arm fails on its trade half; its strip half (`α vs BTC` / `IR vs BTC` read "—") sits after it and is satisfied by the page's own gate independent of the panel.
- Restore: `cp` back, `cmp` printed no difference. GREEN: `Test Files 1 passed (1)`, `Tests 21 passed (21)`.

### Neuter B, the unit arm

- Edit: `const stats = payload.convertedFrom ? undefined : payload.tradeStats;` (the USD view's payload reads no trade stats).
- RED: `FAIL |jsdom| …/TradesAndPositionsPanel.test.tsx > Trade statistics: the unit views > every cell reads the same before and after the toggle to USD` / `AssertionError: expected [] to deeply equal [ [ 'Total trades', '4' ], …(20) ]`; `Tests 1 failed | 20 passed (21)`.
- Restore: `cmp` no difference. GREEN: 21 passed.

### Neuter C, the dollar gate

- Edit: when `dollars === "gated"`, render the five dollar rows with a dash cell instead of the gated line.
- RED: `FAIL |jsdom| …/TradesAndPositionsPanel.test.tsx > Trade statistics: the dollar gate (194 D-22, founder ruling 2026-12-09) > a gated payload shows the one line in the Dollar figures group and no dollar sign anywhere in the panel` / `AssertionError: expected undefined to be 'Dollar figures are shown to allocators and to the strategy's manager.'`; `Tests 1 failed | 20 passed (21)`.
- Restore: `cmp` no difference. GREEN: 21 passed.

### Neuter D, the allowlist

- Edit: in `trade-stats.ts`, `...(raw as object),` spread into the returned object.
- Command: `npm run test -- src/lib/factsheet/trade-stats.test.ts src/lib/factsheet/fetch-and-build-payload.panels.test.ts`
- RED: `FAIL |jsdom| src/lib/factsheet/trade-stats.test.ts > parseTradeStats: the allowlist > never outputs a key outside the allowlist, whatever the blob carries` / `AssertionError: avg_roi: expected '{"total_positions":12,"open_positions…' not to contain 'avg_roi'`; and `FAIL |jsdom| src/lib/factsheet/fetch-and-build-payload.panels.test.ts > 283-02 tracer: strategy_analytics.trade_metrics reaches payload.tradeStats > an embedded trade_metrics row builds tradeStats through the allowlist, never leaking per-trade P&L or notional` / `AssertionError: expected '{"strategyId":…' not to contain 'realized_pnl_per_trade'`. `Tests 2 failed | 14 passed (16)`.
- Restore: `cmp` no difference. GREEN: `Tests 16 passed`.

### Neuter E, the mount predicate

- Edit: `"factsheet-trades": true,` in place of the predicate.
- Command: `npm run test -- "…/FactsheetBody.advanced.test.tsx" "…/FactsheetBody.census.test.tsx" "…/TradesAndPositionsPanel.test.tsx"`
- RED: `FAIL |jsdom| …/FactsheetBody.advanced.test.tsx > Trades & positions is named exactly when it is mounted (Phase 283, UPKP-02) > a CSV record with no trade metrics mounts neither the section nor its name`; `FAIL |jsdom| …/FactsheetBody.census.test.tsx > empty sections are not rendered (D-04) > a record with no observations, streaks, stress windows or correlations has no section with content`; also the seventh-key arm and four predicate arms. `Tests 7 failed | 73 passed (80)`.
- Restore: `cmp` no difference. GREEN: `Test Files 5 passed (5)`, `Tests 96 passed (96)`.

### Neuter F, the scope note (added beyond the plan's five)

- Edit: `selected` forced to never be true. RED: `FAIL |jsdom| …/TradesAndPositionsPanel.test.tsx > Trade statistics: every UI-SPEC row prints once with its formatter > says the figure is whole-record only while a range is selected, and keeps every value`; `Tests 1 failed | 20 passed (21)`. Restore: `cmp` no difference; GREEN: 21 passed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug in my own test] a substring assertion that matched float noise**
- **Found during:** Task 1 GREEN run.
- **Issue:** the leak arm asserted `not.toContain("99000")`; the serialised payload's float digits contain it.
- **Fix:** the seeded notional is the distinctive `7731942`, asserted absent. **Files:** `fetch-and-build-payload.panels.test.ts`. Same commit as the tracer.

### Additions

- A sixth neuter, and the scope-note arm rewritten to cover the selected-range state (the "Full history" note), because the plan's figure spec carries that note and the arm first written only covered its absence. Commit `83016f826`.
- The plan listed `FactsheetBody.census.test.tsx` as a Task 1 file and `FactsheetBody.advanced.test.tsx` as a Task 2 file; both edits landed in those tasks as listed.

### Process notes

- The commit protocol's allow-list expects an `agent-*` branch; this plan ran on `wt/283-p02`, the branch the brief named, with HEAD verified as not the default branch and the base commit an ancestor.
- Task 2's RED was taken against the Task 1 panel swapped in temporarily (the full panel had been written before the tests, an ordering slip), and the full panel restored byte-equal. The parser and Advanced arms were not RED at that point for the reason stated under R-3; their RED records are neuters D and E.

## Known limits

- `dollars: "gated"` has no way to say "figures exist" versus "no figures were stored". The UI-SPEC state precedence (absent before gated) is therefore implemented as: an all-null `dollars` object reads absent, and `"gated"` reads gated. Plan 283-04's strip may need to carry the absence verdict; if it does, the type and `DollarGroup` change together.
- `panelSeries`, `rollingCorr` and `rollingCorrPaired` exist as types only; nothing sets them (plans 283-03 and 283-05).
- Expectancy for a native-unit record prints an em-dash (V-1, above), open for Phase 286 WRITERS.
- PROD holds no stored trade metrics, so on PROD the section shows "Trade metrics are not computed for this strategy." for every API strategy until Phase 286 restores the writer.

## Known Stubs

None. The say-why lines are the specified empty states, not placeholders.

## Threat Flags

None. No new endpoint, auth path, file access or schema change; the one new read is a column on the existing admin embed behind the injected visibility predicate (T-283-06), and no read was added to the share page.

## Self-Check: PASSED

- Files exist: `trade-stats.ts`, `trade-stats.test.ts`, `fetch-and-build-payload.panels.test.ts`, `TradesAndPositionsPanel.tsx`, `TradesAndPositionsPanel.test.tsx` (all created and committed).
- Commits on `wt/283-p02`: `093bdc301` (Task 1, tracer), `de29e100a` (Task 2), `83016f826` (scope-note arm); `git rev-list --count 0cdb8e15b..HEAD` measured 3 before this SUMMARY's own commit.
