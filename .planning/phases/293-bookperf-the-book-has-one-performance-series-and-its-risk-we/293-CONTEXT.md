# Phase 293: BOOKPERF — the book has one performance series, and its risk weighs each key by its capital - Context

**Gathered:** 2026-12-21
**Status:** Ready for planning

<domain>
## Phase Boundary

The allocator sees one performance series for the book. The Overview glance (`YTD TWR`, `Sharpe`, `Max DD 12m`), the factsheet KPIs, the equity curve and the S2 Contribution YTD column all read the one composed series, `allocator_equity_derived.payload.returns` / `payload.curve` (288 UI-SPEC §S4). Annualisation of risk follows the legs (PERF-02). The factsheet's freshness stamp is `allocator_equity_derived.computed_at` (`derivedCurveComputedAt`), never the load time (PERF-03). `RiskDecomposition` weighs each key by its capital share from 289's per-key terminals (`payload.key_terminals[].level_usd`), so a key with capital and no holdings rows gets its capital weight (EXPO-03). Built to the approved 288 UI-SPEC (§S2 Contribution YTD, §S4, §S7, rows G3 and G6).

Not in this phase: EUR series and the toggle (296), CSV strategies in the book (299, which extends the leg rule by `strategies.asset_class`), tombstones and recompute notes (294), the money-weighted and Modified Dietz scalars (stay unpublished, Future Requirements), the Scenario composer's own engine.

Requirements: PERF-01, PERF-02, PERF-03, EXPO-03, plus PROOF-01 (V-2) as a success criterion.

</domain>

<decisions>
## Implementation Decisions

Every decision below that the ROADMAP or the 288 UI-SPEC did not already settle was taken by the phase agent as its recommended default, because the founder could not be asked during the autonomous run (coordinator instruction, 2026-12-21). Each is marked **[ASSUMPTION — founder to confirm]** and is listed in the phase hand-back. A founder answer that differs replaces it here and in ROADMAP Phase 293 (deviation policy).

### Measured inputs (PROD, 2026-12-21, Supabase MCP, marker query answered PRODUCTION; read only)
- FIND-10 as relayed by the coordinator is a source defect, not a window defect: the 287 screen book id-17 stores `payload.returns` whose compounded product from 2026-01-01 is **+80.94 %**, exactly the factsheet's figure. The glance's +11.46 % is the TypeScript holdings-weighted blend. So the factsheet engine already computes a true YTD slice; PERF-01 is a re-source of the glance onto it.
- `payload.key_terminals` is **absent on all six PROD book payloads** (computed 2026-12-21 01:55–02:05Z). PR #1555 (289 backend) merged 2026-12-21 09:27Z, after that compose. Terminals first appear after the next nightly compose that runs on a Railway build containing #1555. Every 293 reader must render a defined state on a pre-289 payload (see EXPO-03 below).
- Whole-record compounded returns on three books read +3,768 % to +291,506 % with flags `skipped_nonpositive_denominator`, `emptied_stretch`, `window_truncated`. Not this phase's defect (the series itself is 289/300's and the founder UAT's, 298); recorded so the planner does not treat the whole-record factsheet figures as an oracle.

### One series (PERF-01)
- The glance takes `YTD TWR`, `Sharpe` and `Max DD 12m` from the **same `FactsheetPayload`** the Overview factsheet renders (built once by `buildAllocatorPortfolioFactsheetPayload` from `equityDailyReturns`), never from a second computation over the same returns. A test fails if the glance reads any other engine, and it is shown RED by pointing the glance back at `liveBaselineMetrics` (PROOF-01). — **Reversibility:** costly — every glance consumer and the 289 S2 Total row (OI-5: "reads the same value the glance cell reads") follow this source.
- Windows are anchored to the composed series' **last day**, never the client or server clock: YTD = from Jan 1 of the last return day's UTC year; 12m = the factsheet's own trailing-year window. The stored contributions (below) use the same anchor, so render-time and compose-time figures agree across the year roll on 2027-01-01. [ASSUMPTION — founder to confirm]
- Precision: the glance prints at the factsheet formatter's precision (G3, founder ruling 2026-12-20, "1 decimal, match factsheet"). The glance caption replaces `BOOK_FIGURES_SERIES_CAPTION` with the S4 caption verbatim (G6).
- While the book is rebuilding or untrustworthy the glance's Return and Risk cells read `—` (288 §S4 "History rebuilding", which closes FIND-11's glance half). The all-or-nothing `allActiveKeysHavePerKeyDailies` blank rule stops governing the glance.
- **Scenario live strip stays on its own engine** (288 G3 left this to 293). `liveBaselineMetricsFromPerKeyDailies` keeps its Scenario readers; only the glance stops reading it. It is deleted only if the planner proves no reader remains. [ASSUMPTION — founder to confirm]
- `TODOS.md` "Overview 'your live book' baseline: consider a partial-blend baseline" (Phase 151 Q6) is closed by this phase (the glance reads the composed series, which is partial-coverage by construction) and deleted in the ship PR, named in the CHANGELOG (V-4 (b)).

### Contribution YTD (288 §S2, "added by Phase 293 (PERF-01, SC-1)")
- Computed in the Python compose (`analytics-service/services/allocator_equity_compose.py`) from the same prior-day USD levels the book return uses: daily contribution `w_{k,t−1} × r_{k,t}`, then **linked** over the YTD window so the per-key contributions add up exactly to the compounded YTD TWR of `payload.returns`. — **Reversibility:** costly — a persisted `payload` field read by the UI; changing the method or shape needs a coordinated compose + reader change and a nightly recompute.
- Linking method: **Carino** (logarithmic) linking, with the zero-return limit handled analytically (k = 1 when a period return is 0). Alternatives considered: GRAP / Menchero. [ASSUMPTION — founder to confirm; displayed money figure]
- Payload shape: a new top-level list (e.g. `key_contributions: [{api_key_id, contribution_ytd, ytd_from}]`) present on every payload (`[]` when there is no series), written for **every key that contributed any YTD day, departed keys included**, not folded into `key_terminals` (terminal membership means "in AUM"; a departed key has history but no terminal). The planner fixes the exact field names.
- Oracle (PROOF-01, independent invariant): Σ stored contributions = Π(1+r_t) − 1 over the YTD window of the stored `payload.returns` (to a stated float tolerance); a one-key book's contribution equals its own YTD return. Neither oracle calls the linking code.
- **Departed keys' YTD contribution in S2** (a design gap: 288 §S2 says the Total row's Contribution is "the sum of the contributions" and equals the YTD TWR, but S2 has no row for a departed key, which sits in S3). Default: the Total row prints the full linked sum (= YTD TWR), and when departed keys contributed, one muted caption under the table reads `Includes {±x.x} pts from keys no longer in your allocation.` [ASSUMPTION — founder to confirm; new user-visible copy, drafted by the phase agent]
- The S2 Contribution YTD column itself (UI) is built into 289's `AumByStrategyTable`, which is on the unpushed `phase-289-bookaum` branch. That plan is **gated on 289's UI PR merging to main**; it is not duplicated.

### Annualisation follows the legs (PERF-02)
- The legs are **every key that contributes any day to the composed series**, departed history included (the series is what is annualised). A pure-MT5 book whose history includes a crypto key annualises on 365. [ASSUMPTION — founder to confirm]
- Per leg, the shipped venue rule (155.2 G2, "the venue decides each leg's risk clock", `queries.ts`): MT5 → traditional (252), every other venue → crypto (365); any crypto leg → 365 for the book (house convention). Derived from the leg roster, never a literal: `ALLOCATOR_PORTFOLIO_ASSET_CLASS = "crypto"` is retired, and `AlphaBetaDecomposition` reads the same derived value so the two cannot drift. CAGR/returns stay on the calendar clock.
- **An MT5 account denominated in BTC** keeps the venue rule (252), as shipped code does today. Its USD series moves with BTC on weekends, which argues for 365 by frequency. [FOUNDER QUESTION — default taken: venue rule, 252; reported in hand-back]
- 299 extends the rule with CSV legs by `strategies.asset_class` (unknown → crypto); 293 leaves a seam for it, nothing more.

### Freshness stamp (PERF-03)
- The Overview factsheet's `computedAt` is `derivedCurveComputedAt` (`allocator_equity_derived.computed_at`); the `?? new Date().toISOString()` fallback in `src/lib/factsheet/allocator-portfolio-payload.ts` is removed.
- When no compute time exists, the payload carries the shipped `NEVER_COMPUTED_STAMP` (`src/lib/factsheet/never-computed-stamp.ts`), which `FreshnessChip` already renders as `Computed · not yet` / `N/A`. No new copy, and `FactsheetPayload.computedAt` stays a non-null string, so strategy factsheets that share the builder are untouched. The planner confirms the Overview mount actually shows that chip (it mounts `FactsheetBody` with `hideHeader`); if it does not, the S4 caption's `Computed {…}` is the stamp and is omitted, never clock-filled, when absent.

### Risk weights (EXPO-03)
- `RiskDecomposition` weights = each key's `key_terminals[].level_usd` ÷ Σ over the decomposed keys, the capital share the day before the next return (288 §S7). A key with capital and no holdings rows (e.g. Deribit, held in the book under P-13) gets its capital weight. Header `Weight (capital share)`. The test must fail first on today's holdings-weighted code (SC-4).
- Key set: keys with a terminal and per-key daily returns. A key with a terminal but no per-key returns cannot be decomposed and is named, not silently dropped (planner reuses an existing limitation line or flags new copy).
- **No holdings fallback and no silent equal weights.** On a payload without `key_terminals` (every PROD payload until the next nightly after the #1555 deploy) the decomposition renders its not-available state, never holdings weights (same rule as 288 §S2 "Never a holdings-based substitute"). [ASSUMPTION — founder to confirm: the not-available line is chosen by the planner from shipped copy; new copy is flagged]
- **Correlation half of SC-4:** Pearson correlation carries no weight. EXPO-03 is read as: the correlation matrix covers the **same key set** as the decomposition (every key with capital in the book, holdings rows or not), instead of the holdings-derived set. [ASSUMPTION — founder to confirm this reading]

### Delivery and the 155.2 freeze (P-12 as widened 2026-12-20)
- Slice: (1) an analytics-service PR adding the contribution field (and nothing that changes a displayed figure); (2) an app PR re-sourcing the glance, the leg clock, the freshness stamp and the decomposition weights; (3) the S2 Contribution YTD column, gated on 289's UI PR. The planner may merge (2) and (3) if 289 lands first, and must split (2) further if its gates call for it.
- Recommendation on P-12, the ruling being the founder's: PR (1) is **not held** (an additive payload field; no displayed MT5 figure moves — the 294 PR-1 ruling, "Not P-12, merge it", is the precedent). PRs (2) and (3) are **HELD until 155.2 passes**: they move the glance, annualisation and risk figures of books holding MT5 keys, and P-12 names PERF-03 explicitly. Each is opened with CI green and its hold stated.
- analytics-service changes pass `mypy --strict`; no migration is expected (payload is jsonb). If one becomes needed, it ships alone with clean `migration-reviewer` and `rls-policy-auditor` passes (V-3).

### Decided autonomously
- [One series] Q: "Where is the glance figure computed?" → Selected: "in TypeScript from the shared FactsheetPayload, not stored by Python" — the factsheet engine already computes these windows client/server-side; no stored field to migrate.
- [Contribution] Q: "Which per-key return feeds the contribution?" → Selected: "the compose's own USD per-key returns and prior-day levels" — internal to the compose; the S2 own-return column (289) keeps its source.
- [Annualisation] Q: "Where is the leg clock derived?" → Selected: "TypeScript, through one exported helper used by the factsheet build and AlphaBeta, from a leg roster the compose persists in the payload (an additive sorted list of contributing owner key ids, named by the planner) joined to `api_keys.exchange`" — CORRECTED 2026-12-21 after research: the stored payload holds no full leg roster (`key_terminals` is last-day keys only), so the roster is a new additive payload field written by the analytics PR; an empty, absent or unknown-exchange roster reads as crypto (365), never 252.
- [Tests] Q: "Test layers?" → Selected: "pytest for the compose field and its oracle; vitest for glance/factsheet parity, leg clock (one test per arm), stamp and weights; each gate neutered → RED → byte restore → GREEN" — test-only.

### Claude's Discretion
- Exact payload field names, the module that hosts the leg-clock helper, the not-available line for decomposition on a pre-289 payload (from shipped copy where one fits).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/lib/factsheet/allocator-portfolio-payload.ts::buildAllocatorPortfolioFactsheetPayload` — builds the Overview factsheet from `equityDailyReturns`; holds `ALLOCATOR_PORTFOLIO_ASSET_CLASS` (literal "crypto", line 22) and the `computedAt ?? new Date()` fallback (line 119).
- `src/lib/factsheet/build-payload.ts` — window metrics (`mtd`, `ytd`, `p1y`, …) the glance can read.
- `src/lib/factsheet/never-computed-stamp.ts` + `FreshnessChip` in `src/app/factsheet/[id]/v2/FactsheetView.tsx` — the shipped "Computed · not yet" form.
- `src/lib/closed-sets.ts::blendPeriodsPerYear`, `src/lib/figure-gate.ts` (KPI gate, `annualizedCell`).
- `analytics-service/services/allocator_equity_compose.py` — `key_terminals` (289, ~L1121–1170), `portfolio_returns` prior-day weights, `alloc.last_day_levels`.
- `src/app/(dashboard)/allocations/widgets/lib/book-risk-input.ts` — today's holdings weights (`current_weight`, ~L59–89).

### Established Patterns
- Freshness = `allocator_equity_derived.computed_at` (`derivedCurveComputedAt`), never `last_sync_at`.
- Uncomputable → null / `—`, never invented; no holdings substitute where the book reads terminals.
- Money-math gates prove they can fail (neuter → RED → `cp` restore → `cmp` → GREEN), recorded verbatim in each SUMMARY.

### Integration Points
- `src/lib/queries.ts` (~L6125–6175) builds `liveBaselineMetrics` for the dashboard payload; `GlancePanel.tsx` reads `figures.ytdTwr` etc.; `book-figures.ts` holds `BOOK_FIGURES_SERIES_CAPTION`.
- ⚠ `phase-289-bookaum` (unpushed, owned by another agent) rewrites `GlancePanel.tsx`, `book-figures.ts`, `queries.ts` (+496/−?) and adds `AumByStrategyTable.tsx`, `aum-breakdown.ts`. Every app-side 293 plan touching those files is gated on 289's UI PR merging; plan against main, rebase after.

</code_context>

<specifics>
## Specific Ideas

- 288 UI-SPEC §S2 (Contribution YTD), §S4 (one series, caption copy, states), §S7 (`Weight (capital share)`), rows G3 and G6 are binding and are quoted, not paraphrased, by the plans.
- FIND-10 / FIND-11 (287-FINDINGS) are routed here; the PROD reading above is the before-state for the verification.

</specifics>

<deferred>
## Deferred Ideas

- Whole-record compounded returns of +3,768 % to +291,506 % on three PROD books (flags `skipped_nonpositive_denominator`, `emptied_stretch`): a series-quality question for 298 BOOKUAT or a booked phase, not 293.
- Scenario live strip on the composed series: not done here (G3 left to 293; kept on its own engine).
- MWR / Modified Dietz scalars: stay unpublished (Future Requirements).

</deferred>
