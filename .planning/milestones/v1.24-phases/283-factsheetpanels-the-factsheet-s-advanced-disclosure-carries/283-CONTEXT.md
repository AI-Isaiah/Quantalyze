# Phase 283: FACTSHEETPANELS — the factsheet's Advanced disclosure carries the trades and greeks panels, and a missing BTC day is never one day's return - Context

**Gathered:** 2026-12-09
**Status:** Ready for planning

<domain>
## Phase Boundary

Two deliverables, one phase (UPKP-02, VROB-03):

1. **UPKP-02.** The "Trades & positions" panel and the "Exposure & benchmark greeks" panel, deleted with `StrategyV2Shell` / `/strategy/[id]/v2` in Phase 196 plan 14 (D-06, founder "drop now, book a phase", 2026-11-08), live again inside the factsheet's one "Advanced" disclosure (`src/app/factsheet/[id]/v2/AdvancedDisclosure.tsx`) under the document layout. Each has a say-why line for an absent series and sits behind the same figure gates as the rest of the page. Tests include the record-gate and unit arms. The 13 `chart-tokens.ts` exports and the three `min-history.ts` constants plan 14 left behind (`196-ORPHANS-01` items R3 and R4 only) are each used or removed.
2. **VROB-03.** A BTC benchmark gap across a missing stored day is never stamped as one day's return in the metrics. Consumers build the cumulative overlay from closes or levels, and the inner-joined metrics from exactly-one-day returns, with a test for each across a missing day. `pricesToDailyReturns` in `src/lib/factsheet/benchmark-source.ts` (consumed by `alignCoveredReturns` in `src/lib/factsheet/align.ts`) is the named bridge. Verify at plan time which consumers already do this (169.4 ALLOCTRUTH was the old destination; `btc-closes` test helpers exist).

Out of scope: every other `196-*` TODOS entry (REQUIREMENTS out-of-scope table), `196-ORPHANS-01` items other than R3/R4, any Python engine change, any migration unless research proves the panels cannot be fed without one.

</domain>

<decisions>
## Implementation Decisions

### Founder rulings (2026-12-09, via the coordinator's AskUserQuestion)
- UPKP-02 scope, founder pick "Ship panels + book writers (Recommended)": both panels ship as specified, with honest reason lines where no data exists. PROD on 2026-12-09 (read-only, marker query first): 0 of 42 `strategy_analytics` rows carry `trade_metrics`; 3 `exposure_series` and 3 `turnover_series` rows, computed 2026-05-27 to 2026-06-01, with 7 to 21 points; no current writer for either. The writer restoration is booked as Phase 286 WRITERS (`/gsd-phase` add) and the ship CHANGELOG names it.
- Dollar figures, founder pick "Allocators + own manager (Recommended)": gross volume, mean trade size, dollar turnover, expectancy and the USD exposure chart are an AUM proxy under 194 D-22. They are stripped by `withViewerAum` for any viewer who may not see AUM (anonymous, share-token and non-allocator viewers), on both the native payload and `usdView.payload`. LP-report PDF, confirmed 2026-12-09 by reading `src/app/api/factsheet/[id]/pdf/route.ts`: it launches a fresh headless Chromium, sets only a renderer user agent and `page.goto`s `/factsheet/<id>` built from the id alone, with no cookie, header or session forwarded. It therefore renders as an anonymous viewer, so the dollar figures are stripped from the LP report too, as for any anonymous reader. A test pins the stripped case for an anonymous viewer.
- Recorded deviation (CLAUDE.md deviation policy; also in the ROADMAP Phase 283 entry): the Phase 196 UI-SPEC rule "an empty section is not rendered" decides whether a panel mounts. Trades & positions mounts for a record with observations that is API-sourced or whose trade metrics show at least one position (the observations clause added 2026-12-09 at plan check, so a record with no observations keeps an omitted Advanced per 196 D-04); Exposure & benchmark greeks mounts for any record with observations; neither mounts in the full layout (allocator and scenario mounts). Inside a mounted panel every absent series carries a reason line (UPKP-02, the more recent rule). Reason: with no writer at HEAD, hiding empty panels would make UPKP-02 invisible on every strategy.

### Panel content (UPKP-02)
- Trades & positions carries what the deleted panel carried (TODOS `196-V2-PANELS-REVIVAL-01`): trade counts (total, long, short, wins, losses, win rate), position counts (open, closed, average duration), risk-reward (R:R, weighted R:R, profit factor, payoff ratio, long and short profit factor, expectancy, SQN), volume (gross volume, mean trade size, daily and monthly turnover) and the Trade mix sub-panel. Source: `strategy_analytics.trade_metrics`, as before.
- Exposure & benchmark greeks carries the net and gross exposure chart, the turnover chart, the benchmark greeks table (alpha, beta, information ratio, Treynor, and the correlation cell 170.5 D-07 added) and the 90-day rolling correlation with BTC chart. Exposure and turnover come from `strategy_analytics_series` kinds `exposure_series` / `turnover_series` (the `fetch_strategy_lazy_metrics` 'exposure' mapping still exists in the baseline).
- The greeks table is kept even though the same figures sit in Detailed metrics: Phase 196 D-13 (founder, 2026-11-10) narrowed "no metric shown twice" to the opening view, so a repeat inside Advanced is not a defect. ⛔ The table must read the SAME values the Detailed metrics rail reads (one source, never a re-derivation), per Phase 194 FIGURETRUTH; a test pins that the two agree.
- Rebuilt in the factsheet's document idiom (DESIGN.md, Phase 196 UI-SPEC), not the deleted strategy-v2 card styling. History (`git show f4a2ab4ce~1:<path>`) is the reference for logic, formatters and say-why ladders; copy it where it still fits rather than reinventing.

### Gates and say-why (UPKP-02)
- Clarified 2026-12-09 at plan check (Claude, not a founder ruling; this wording was Claude's own): "the same figure gates as the rest of the page" means each gate applies to the kind of figure it applies to on the rest of the page. The record gate covers the annualized keys (`ANNUALIZED_KEYS` in `src/lib/figure-gate.ts`: CAGR, volatility, Sharpe, Sortino, Calmar) and the annualized joint figures (alpha, information ratio, Treynor); counts and per-trade ratios are not annualized and take no record gate, exactly as the page's other non-annualized figures (beta, correlation) take none. This is a reading of the rule, not a narrowing of it.
- Both panels sit behind the same figure gates as the rest of the page: the record gate (short-track withholding; KPI gate = total record, withhold under ~3 months of TOTAL record, 60 obs / 90 d crypto) and the unit gates (returns-unit / native-unit handling the page already applies). A withheld figure shows as withheld, never re-derived (Phase 194 D-04/D-11/D-20/D-21).
- Every absent series renders a say-why line, never an empty chart or a silent omission. Uncomputable figures are null and render as such (never invented data).
- The panels mount only when Advanced is opened (the disclosure already mounts children on first open); they add their titles to the disclosure's `sections` list from the same conditions that mount them, so the contents line never names an absent section.

### Orphans (UPKP-02, `196-ORPHANS-01` R3/R4)
- Each of the 13 chart-token exports and the three min-history constants (`CORRELATION_90D_MIN_DAYS`, `BENCHMARK_ROLLING_WINDOW_DAYS`, `WORST_DRAWDOWNS_MIN_DAYS`) is either read by the rebuilt panels or deleted together with its pinning test rows in the same commit. The ship edits `196-ORPHANS-01` to drop R3/R4 (the other items stay open) and deletes `196-V2-PANELS-REVIVAL-01` and `[169.2-BTC-GAP-RETURN-STAMP]`, naming them in the CHANGELOG (CLAUDE.md TODOS rule (b)).

### BTC gap (VROB-03)
- Two clearly separated paths: the cumulative overlay is built from closes (levels), so it stays on BTC's real level across a missing day; the inner-joined metrics use only exactly-one-day returns (a return whose previous close is not the immediately preceding calendar day of the benchmark's calendar is not used as one day's return). The returns rule is fixed at its root (the bridge in `benchmark-source.ts` and its consumers), not patched per consumer.
- One test per path across a missing stored day: the overlay test proves the cumulative level matches the closes; the metrics test proves the bridged two-day move is not paired as one day. Each goes RED on pre-fix code (PROOF-01).

- Clarified 2026-12-09 at plan check (Claude; RESEARCH Open Question 4): "never stamped as one day's return in the metrics" reaches the benchmark's OWN per-day statistics too (its daily-return summary, rolling volatility, Sharpe and Sortino and `dailyReturns`-derived figures), not only the inner-joined metrics. Those are built from exactly-one-day returns (an additive per-index one-day flag on the alignment, or equivalent), while the cumulative overlay and any level-based figure (cumulative return, CAGR) keep building from closes. If a consumer cannot take the split without moving the overlay off BTC's level, the plan records that consumer by name as a known limit rather than guessing. Scope of this own-statistics split: seven-day comparators only (BTC, ETH), where a missing day is a missing close. For Monday-to-Friday comparators (SPX, GLD, IEF) the calendar carries no holiday list, so a gap may be a market holiday and a real one-trading-day move; their own statistics stay as at HEAD (dropping holiday moves would be a new wrong number). The inner-joined pairing rule is unchanged for every comparator.

### Decided autonomously
- [Data loading] Q: "Fetch the exposure/turnover series client-side on intersection (as before) or server-side with the page payload?" → Selected: "Server-side with the page payload, through the same authorization path the rest of the factsheet payload uses" — cheap to undo (one loader); needed because the LP-report PDF renders Advanced open in a server-only print-all mode (196 D-08) and a client lazy fetch would race the screenshot, and the deleted client mirror `queries-client.ts` is gone.
- [Placement] Q: "Where inside Advanced do the panels sit?" → Selected: "After the existing analytical sections and before the Detailed metrics rail, Trades & positions first" — cheap to undo (ordering only).
- [Test approach] Q: "How are gates proven?" → Selected: "Component tests per panel with record-gate (short record withholds) and unit (native-unit / USD) arms, plus a FactsheetBody-level test that the panels appear only inside Advanced; PROOF-01 neuter-RED-restore per gate" — cheap to undo (tests only).
- [Orphans] Q: "Keep unused tokens for future use?" → Selected: "No; an unread export is deleted with its test rows" — cheap to undo (git history).

### Claude's Discretion
- Exact layout, typography and copy of the two panels within DESIGN.md and the 196 UI-SPEC idiom (the UI-SPEC step for this phase settles them).
- Whether the window gesture (zoomed range) affects the panels or the panels state they cover the whole record; follow what the neighbouring Advanced panels do.
- Which existing chart primitive renders exposure, turnover and rolling correlation.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/app/factsheet/[id]/v2/AdvancedDisclosure.tsx` (mount-on-first-open, `sections` contents line), `LazyMount.tsx`, `chart-configs.ts`, `chart-hint.tsx`, `format.ts`, `basis-context.tsx`, `leverage-context.tsx`.
- `src/lib/figure-gate.ts`, `src/lib/min-history.ts`, `src/lib/chart-tokens.ts` (orphan exports), `src/lib/factsheet/display-sign.ts` (`formatFixedSigned`, `signTone`), `src/lib/factsheet/returns-unit.ts`.
- Deleted reference files at `f4a2ab4ce~1`: `src/components/strategy-v2/TradeAndPositionPanel.tsx`, `TradeMixSubPanel.tsx`, `ExposureAndGreeksPanel.tsx`, `BenchmarkGreeksTable.tsx`, `panel7-series.ts`, `src/components/charts/NetGrossExposureChart.tsx`, `TurnoverChart.tsx`, `CorrelationWithBenchmark.tsx`, `src/lib/benchmark-why.ts`, and their tests.
- RPC `fetch_strategy_lazy_metrics(p_strategy_id, p_panel_id)` (baseline; SECDEF, published-or-owner visibility).

### Established Patterns
- Factsheet panels are server-fed through the page payload; the factsheet share route and the tearsheet print view use the same layout (196 D-04/D-05/D-08).
- Census and repeated-metric rules apply to the opening view only (196 D-13).
- Benchmark alignment: `alignCoveredReturns` (169.5 D-54/D-58/D-64, engine rule 166.4 D-A) pairs only intervals whose point count equals the calendar's expected days.

### Integration Points
- `FactsheetView.tsx` (builds the Advanced `sections` list and children), the page loader for `/factsheet/[id]` and `/factsheet-share/[token]`, `src/lib/factsheet/build-payload.ts`.
- VROB-03 consumers of the BTC bridge: `src/lib/factsheet/align.ts`, `src/app/(dashboard)/allocations/lib/scenario-benchmark.ts`, `src/lib/factsheet/native-to-usd.ts`, `src/lib/factsheet/comparator-block.ts`, ScenarioComposer and the scenario-share page.

</code_context>

<specifics>
## Specific Ideas

- The TODOS entries `196-V2-PANELS-REVIVAL-01`, `196-ORPHANS-01` and `[169.2-BTC-GAP-RETURN-STAMP]` carry the close conditions verbatim; the planner reads them.
- PROOF-01 (V-2): every gate goes RED on pre-fix code or a neutered copy with its named arm, is restored from a byte backup (`cp` back, `cmp`), goes GREEN, all recorded verbatim in the plan SUMMARY.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.

</deferred>
