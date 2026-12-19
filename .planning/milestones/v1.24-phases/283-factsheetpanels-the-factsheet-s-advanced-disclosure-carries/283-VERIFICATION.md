---
phase: 283-factsheetpanels
verified: 2026-12-10T17:50:00Z
status: passed
score: 4/4 must-haves verified
verified_at_sha: b1717828dde5e195f9378ae34c3d648fc0ebefe2
drift_subjects:
  - src/lib/factsheet/align.ts
  - src/lib/factsheet/benchmark-source.ts
  - src/lib/factsheet/comparator-block.ts
  - src/lib/factsheet/build-payload.ts
  - src/lib/factsheet/fetch-and-build-payload.ts
  - src/lib/factsheet/panel-series.ts
  - src/lib/factsheet/trade-stats.ts
  - src/lib/factsheet/viewer-aum.ts
  - src/lib/factsheet/types.ts
  - src/lib/min-history.ts
  - src/components/charts/chart-tokens.ts
  - src/app/factsheet/[id]/v2/FactsheetView.tsx
  - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx
  - src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx
  - src/app/factsheet/[id]/v2/StaticSeriesChart.tsx
  - src/app/factsheet/[id]/v2/benchmark-joint-state.ts
  - src/app/factsheet/[id]/v2/chart-configs.ts
  - src/app/factsheet/[id]/v2/page.tsx
  - src/app/(dashboard)/allocations/lib/scenario-benchmark.ts
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "Greeks grid at 320px and 1440px with Advanced open"
    expected: "3 columns below the @md container width, 5 above; no clipped cell"
    why_human: "jsdom has no layout; the class contract is pinned by tests but the rendered width is only visible in a browser (plan 10 backstop 1)"
  - test: "Advanced contents line with all nine section names, on a fixture that mounts every section"
    expected: "Wraps under the title, never truncated"
    why_human: "Text wrapping is a layout fact (plan 10 backstop 2)"
  - test: "Longest say-why lines: exposure causes and the correlation short-history line"
    expected: "Wrap within the figure width, never truncated"
    why_human: "Text wrapping is a layout fact (plan 10 backstop 3)"
  - test: "Static Net & gross exposure and Turnover chart ticks at 320px"
    expected: "Mobile viewBox 880 x 280 with 16-unit ticks, x ticks thinned to 3, no overlap or clip"
    why_human: "SVG tick overlap is only visible rendered (plan 10 backstop 4)"
gaps: []
---

# Phase 283: FACTSHEETPANELS Verification Report

**Phase Goal:** The Trades & positions panel and the Exposure & benchmark greeks panel live again inside the factsheet's Advanced disclosure under the document layout, and a BTC benchmark gap across a missing stored day is never stamped as one day's return.
**Verified:** 2026-12-10 at `b1717828d` (the HEAD commit after the source reached `78b6ba8d2`; the one later commit adds `283-SECURITY.md` only)
**Status:** passed. The four open items are visual backstops only. Every automated criterion holds.
**Re-verification:** No, initial verification.

## Goal Achievement

### Observable Truths (the four ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | The two panels sit inside Advanced, each with a say-why line for an absent series, behind the same figure gates as the rest of the page; tests include the record-gate and unit arms (UPKP-02) | VERIFIED | `FactsheetView.tsx` adds `factsheet-trades` and `factsheet-exposure` to `advancedSectionList`, `advancedSectionContent` (document layout only, `scenarioMode` false, `ALL_SECTIONS_PRESENT` false for both) and `FactsheetSections` (inside `DocumentAdvanced`, no `LazyMount`, mounts on first open). Mount rules match the recorded deviation: Trades needs observations and (`ingestSource === "api"` or `total_positions >= 1`); Exposure needs observations. Say-why lines: `TradesAndPositionsPanel.tsx` (`trades-say-why`, `trade-group-say-why`, `trade-mix-say-why`, `dollar-gate-line`), `ExposureAndGreeksPanel.tsx` (cause ladders, read_failed line, correlation ladder). Gates: dollar gate via `withViewerAum` (strips `tradeStats.dollars` and `panelSeries.exposure`, native and `usdView.payload`, keeps the absence verdict), applied on the v2 page (`withViewerAum(payloadForView, canSeeAum)`), the share page (`withViewerAum(payload, false)`) and the tearsheet. Record gate: greeks read `benchmarkJointState` / `relativeFiguresShown`, shared with the rail and KPI strip (arms in `ExposureAndGreeksPanel.test.tsx` "record gate", "one source", "basis suppression"); Trades has an explicit no-record-gate arm per the CONTEXT clarification. Unit arms: TP "every cell reads the same before and after the toggle to USD", "native-unit record prints Expectancy as a dash", EG "the unit views". 261 of 262 files pass; the 2 failures are `compute.conventions` fixtures B and C, the known 1-ULP skew snapshot difference that also fails on base `0cdb8e15b`. |
| 2 | The 13 chart-token exports and three minimum-history constants (`196-ORPHANS-01`) are each used or removed (UPKP-02) | VERIFIED | `git diff 0cdb8e15b..HEAD` on `chart-tokens.ts` deletes exactly 13 exports (CHART_SURFACE, CHART_TRACK, CHART_NEUTRAL, CHART_POSITIVE_100/300/700/800, CHART_NEGATIVE_100/300/700/800, CHART_TEXT_ON_LIGHT_POSITIVE/NEGATIVE). `min-history.ts` deletes `CORRELATION_90D_MIN_DAYS` and `WORST_DRAWDOWNS_MIN_DAYS` and keeps `BENCHMARK_ROLLING_WINDOW_DAYS`, now read by `build-payload.ts`, `chart-configs.ts` and `ExposureAndGreeksPanel.tsx`. A repo-wide grep finds no reader of any deleted symbol (the one hit is a fixture string in `display-sign-single-source.test.ts`). `tsc --noEmit` exits 0. |
| 3 | Across a missing stored day, the cumulative BTC overlay is built from closes or levels and the inner-joined metrics from exactly-one-day returns, with a test for each (VROB-03) | VERIFIED | Root fix: `pricesToDailyReturns` stamps `prevDate`; `alignCoveredReturns` adds `isOneDayMove` on the benchmark's own calendar, the day-one refusal on seven-day calendars, and the additive `oneDay` flag. `comparator-block.ts` builds per-day statistics (summary vol/Sharpe/Sortino/win rate/profit factor, rolling series, vol-match scale, `dailyReturns`) from the one-day values and level figures (`cumulative`, `cumVsBench`, CAGR, EoY via `yearlyFromCumulative`) from every covered value. Weekday comparators keep their base behaviour (review WR-01 fixed to reading (a)). Overlay test: `comparator-block.coverage.test.ts` "VROB-03 overlay ... equals the close ratio" and the Scenario-level `btcLevelsFromCloses` arm. Metrics tests: `align.test.ts` day-one arm and the `oneDay` describe, `scenario-benchmark.pairing.test.ts` day-one arm, `comparator-block.one-day.test.ts`. Every consumer of the bridge goes through `alignCoveredReturns` (build-payload, scenario-benchmark, native-to-usd, AlphaBetaDecomposition, benchmark-read). Own-run neuter: removing the day-one conjunct gave RED on exactly the two named arms (see Behavioral Spot-Checks). |
| 4 | PROOF-01: every gate this phase's requirements rely on goes RED, restores by `cp` and `cmp`, goes GREEN, recorded verbatim in the plan SUMMARY | VERIFIED | All ten SUMMARYs carry a PROOF-01 section with neuter edit, command, RED line, `cmp` line and GREEN line (plan 01 neuters A-D; 02 R-1..R-3 and A-F; 03 A-D and the Task 3 degraded arm; 04 initial, A, B, C, P; 05 A-D, E, F; 06 records 1-4; 07 Task 1, A, B; 08 A-I; 09 R0, A-F and Task 2 A-C; 10 records 1-4). Three gates were re-run here on a byte copy (below) and all three went RED on the named arm and GREEN after `cp` and `cmp`. Plan 02 R-3 and plan 09 R0 are honest substitutes (a swapped earlier panel; a predicate neuter) and each says so. |

**Score:** 4/4 truths verified; 0 present but behavior-unverified.

### Review fixes after the plans

The code review (`283-REVIEW.md`, two rounds, status clean) found CR-01 (dollar gate keyed on a stored AUM), WR-01 (weekday day-one after a holiday), WR-02 (expectancy for a unit-switched record) and SFH M2 (composite CSV claim). All four are fixed at HEAD (`43256f565`, `ef8227f5f`, `aa60bf4d2`, `d107eed14`) with new arms. Their PROOF-01 evidence is in the round 2 section of `283-REVIEW.md` (RED on pre-fix source with the new tests kept, a second neuter for the fail-closed arm), not in a plan SUMMARY, because they landed after the plans closed. I re-ran two of them myself (CR-01 and WR-02 below).

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `TradesAndPositionsPanel.tsx` (303 lines) | VERIFIED | 21 rows in four groups, Trade mix figure, dollar gate line, say-why ladders; reads `usePayload().tradeStats` |
| `ExposureAndGreeksPanel.tsx` (426 lines), `StaticSeriesChart.tsx` (192) | VERIFIED | Exposure and turnover static charts, greeks grid, BTC-pinned rolling correlation with a ladder |
| `trade-stats.ts`, `panel-series.ts` | VERIFIED | Allowlist parser (no raw spread), cause ladders, 10,000-point cap |
| `benchmark-joint-state.ts` | VERIFIED | One selector read by the rail, strip and greeks table |
| `viewer-aum.ts` `withViewerAum` | VERIFIED | Strips dollars and exposure points on both payloads, never mutates the cached object |
| `align.ts`, `benchmark-source.ts`, `comparator-block.ts` | VERIFIED | `prevDate`, `isOneDayMove`, `oneDay`, per-day versus level split, `rollingCorr` |

### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| `fetch-and-build-payload.ts` | `payload.tradeStats` / `payload.panelSeries` | embedded `trade_metrics` through `parseTradeStats`; `resolvePanelSeries` for API single-key builds only; failed read becomes `read_failed` | WIRED |
| `page.tsx` | `FactsheetView` | `withViewerAum(payloadForView, canSeeAum)`; `canSeeAum` no longer depends on stored AUM (CR-01) | WIRED |
| `page.tsx` `unstable_cache` | degraded-build refusal and key `v35` | `read_failed` panel series throws `FactsheetDegradedBuildError`, nothing stored | WIRED |
| `FactsheetView.tsx` | both panels | `advancedSectionContent` -> `advancedSectionList` -> `FactsheetSections` inside `DocumentAdvanced` only | WIRED |
| `MetricsColumn.tsx`, KPI strip, greeks panel | `benchmarkJointState` / `relativeFiguresShown` | one selector | WIRED |
| `build-payload.ts` BTC call | `rollingCorr` | `BENCHMARK_ROLLING_WINDOW_DAYS` passed as the fixed window | WIRED |

### Data-Flow Trace (Level 4)

| Artifact | Variable | Source | Real data | Status |
|----------|----------|--------|-----------|--------|
| Trades panel | `payload.tradeStats` | `strategy_analytics.trade_metrics` via allowlist parser | Yes when stored; PROD stores none (0 of 42 rows), so the panel shows its stated reason line until Phase 286 | FLOWING (reason line by design) |
| Exposure and Turnover | `payload.panelSeries` | `strategy_analytics_series` kinds `exposure_series` / `turnover_series` | Yes when stored; PROD has 3 stale rows, so reason lines | FLOWING (reason line by design) |
| Rolling correlation | `comparators.btc.rollingCorr` | `rollingCorrOverPaired` on the paired alignment | Yes, computed in TypeScript | FLOWING |

### Behavioral Spot-Checks (own runs, byte-copy neuter, `cp` back, `cmp`)

| Gate | Neuter | RED line | Restore | GREEN |
|------|--------|----------|---------|-------|
| Dollar strip, `viewer-aum.ts` | `if (p.tradeStats && ...` to `if (false && p.tradeStats && ...` | `Failed Tests 7`; `viewer-aum.test.ts > dollars present: tradeStats.dollars becomes 'gated'...` / `AssertionError: expected { gross_volume_usd: 987654321.5, ...(4) } to be 'gated'`; also the `page.aum-gate` anonymous arm | `cp` back, `CMP-OK` | `Test Files 2 passed (2)`, `Tests 26 passed (26)` |
| VROB-03 day-one rule, `align.ts` | removed `&& (!sevenDay \|\| isOneDayMove(points[p0], calendar))` | `Tests 2 failed | 72 passed (74)`: `align.test.ts > day one whose previous close is missing: the bridged two-day move is not paired (VROB-03)` / `expected true to be false`, and `scenario-benchmark.pairing.test.ts > day one bridged across a missing BTC close is not paired (VROB-03)` / `expected [ '2024-01-03', '2024-01-04' ] to deeply equal [ '2024-01-04' ]` | `cp` back, `CMP-OK` | `Test Files 4 passed (4)`, `Tests 74 passed (74)` |
| CR-01 dollar gate follows the viewer's right, `page.tsx` | `canSeeAum = payloadWithTrust.aum != null && (...)` | `Tests 2 failed | 12 passed (14)`: `Phase 283 CR-01 ... an allocator on an aum:null payload keeps the whole dollars and exposure` / `expected 'gated' to deeply equal { gross_volume_usd: 987654321.5, ...(4) }`, and the owner arm | `cp` back, `CMP-OK` | `Tests 14 passed (14)` |
| WR-02 unit-switched expectancy, `fetch-and-build-payload.ts` | `unit ?? unitSwitch?.toUnit ?? null` to `unit` | `Tests 1 failed | 13 passed (14)`: `a unit-switched record reads expectancy as null, while the volume figures are kept` / `expected 12.5 to be null` | `cp` back, `CMP-OK` | `Tests 14 passed (14)` |

`git status --short` was empty after every restore. My first CR-01 neuter had an operator-precedence slip (`a && b || c`) and stayed GREEN, which is the neuter being wrong, not the gate; the corrected parenthesised neuter went RED as shown.

Full affected suites at HEAD: `src/lib/factsheet`, `src/app/factsheet`, `src/app/(dashboard)/allocations/lib`, `figure-gate-census`, `degrade-warning-scan`: 261 of 262 files, 5050 of 5052 tests. The two failures are `compute.conventions.test.ts` fixtures B and C (`"skew": 0.036844507138639` against `0.036844507138638946`), the known host-specific 1-ULP difference that also fails on the phase base; `compute.ts` is untouched by this phase. `tsc --noEmit`: no output.

### Requirements Coverage

| Requirement | Plans | Status | Evidence |
|-------------|-------|--------|----------|
| UPKP-02 | 02-07, 09, 10 | SATISFIED | Truths 1 and 2. The founder rulings are implemented as written: panels ship with reason lines, dollar figures stripped for anonymous, share-token and non-allocator viewers (the LP report renders anonymous, so it carries the stripped form), Phase 286 WRITERS booked in the ROADMAP. |
| VROB-03 | 01, 08 | SATISFIED | Truth 3. The verify-at-plan-time mark resolved: the overlay half was already on closes and is now pinned across a missing day; `pricesToDailyReturns` did bridge and now stamps `prevDate`. |
| PROOF-01 | all | SATISFIED for this phase | Truth 4 (the milestone-level closure belongs to the v1.24 audit). |

No orphaned requirement: REQUIREMENTS.md maps only UPKP-02 and VROB-03 to Phase 283.

### Anti-Patterns Found

No TBD, FIXME or XXX in the files this phase touched. The `grep` hits for `return null` and empty arrays in the panels are guarded absent-state branches that render a say-why line, not stubs. No blocker.

### Warnings and known limits (not gaps)

1. **WR-03 (pre-existing, outside this phase's diff):** database grants let the `anon` role read `strategy_analytics.trade_metrics`, `volume_metrics`, `exposure_metrics` and the `'exposure'` arm of `fetch_strategy_lazy_metrics` for a published strategy, so the dollar strip is a page-level control, not an access control. The same class already exists for `strategies.aum`. `283-SECURITY.md` records it (`threats_open: 0`, status verified). It is not booked in `TODOS.md` or the ROADMAP yet; the booking decision is the founder's, and the CHANGELOG entry should state it as a known limit rather than claim T-283-03, T-283-04 and T-283-16 are closed at the database.
2. **Post-plan review fixes have their PROOF-01 record in `283-REVIEW.md` round 2, not a plan SUMMARY.** I re-ran CR-01 and WR-02 myself, so the criterion holds in substance.
3. **Ship hand-off (not this phase's work):** delete `196-V2-PANELS-REVIVAL-01` and `[169.2-BTC-GAP-RETURN-STAMP]` from `TODOS.md`, remove R3 and R4 from `196-ORPHANS-01`, name all three and Phase 286 WRITERS in the CHANGELOG, re-pick the cache-key number from `origin/main`.
4. LOW items IN-01..IN-06 and R2-IN-01 are recorded in the REVIEW only, per the repo rule.

### Human Verification Required (visual backstops, not blocking)

See the `human_verification` list in the frontmatter: the four held-out visual checks named by the UI-SPEC and plan 10 (greeks grid at 320 and 1440px, the nine-name contents line, the longest say-why lines, static chart ticks at 320px). Their class contracts are pinned by tests; only the rendered result needs a browser.

---

_Verified: 2026-12-10_
_Verifier: Claude (gsd-verifier)_
