# Phase 288: BOOKDESIGN — the portfolio screens have an approved design before any of them is built - Context

**Gathered:** 2026-12-20
**Status:** Approved by the founder 2026-12-20 ("Design approved"); see Founder rulings at the approval gate

⛔ **CORRECTED 2026-12-20 (after the UI research, measured at `cb1825722`); the text below is kept as lineage.**
- The `equity_curve` payload does NOT carry per-key anchors or exclusion reasons. Each key's `anchor_usd`, `anchor_null_reason` and `anchor_asof` live in separate `allocator_equity_derived` rows of kind `key_inputs:<api_key_id>`; the per-key AUM terminals in the compose payload are added by Phase 289 (288-UI-SPEC R1).
- `widgets/performance/EquityChart.tsx` is NOT a frozen chart island: it left `FROZEN_ISLANDS` in Phase 115.1 (`src/__tests__/phase-52-frozen-spine-guards.test.ts`); `TouchTooltip.tsx` and `useTapPin.ts` stay frozen. DESIGN.md's lint-scope paragraph that still calls it frozen is stale (288-UI-SPEC R4).
- The open founder questions are FQ-1..FQ-14, not FQ-1..FQ-9: the UI-SPEC added FQ-10..FQ-14 (its "Founder questions" section is the full list).

<domain>
## Phase Boundary

This phase delivers ONE document: `288-UI-SPEC.md`, the design contract for every portfolio screen the ROADMAP's Phase 288 goal names, written under `DESIGN.md`. It builds no UI and changes no code, no migration and no stored figure. The founder approves the spec before any screen phase (289, 291, 292, 293, 294, 296, 299) executes a plan that builds UI (SC-4); those phases' own UI step starts from this spec.

Screens and elements in scope (from the ROADMAP goal, quoted by element):
- the AUM headline with its as-of date and incomplete-day note;
- the per-key (per-strategy) breakdown and its "Not in AUM" list;
- the book's performance;
- Holdings, with exposure per key under the combined exposure;
- the risk section on Overview (`#risk`; there is no Risk tab);
- the USD/EUR toggle;
- the basis-change markers;
- key removal: the delete dialog, the include switch, and the note saying when the recomputed figures will appear.

Every screen is specified for a book with one strategy and for a book with several; with several, each strategy's contribution to AUM, performance and exposure has a place (SC-2). A strategy is one connected key or one CSV-dailies strategy (P-17), and the spec covers both kinds, including a CSV-dailies strategy with no capital figure and no holdings. Each figure names the stored field it reads (SC-1), reads in USD and in EUR, and has an incomplete-day, basis-change and empty-or-refused state (SC-3).

Out of the boundary: Deribit- and Binance-specific design (P-13: a later milestone; a Deribit or Binance key already in a book still shows as an ordinary key row, not made worse), the Scenario tab's own composer, the Mandate section, MWR/Modified Dietz (not surfaced in v1.25, REQUIREMENTS Future), and any built behaviour (DESIGN-02 is owned by 296).

</domain>

<decisions>
## Implementation Decisions

Decisions are quoted only from `.planning/REQUIREMENTS.md` (P-1..P-17) and the ROADMAP's Phase 288 section. Where those files settle a point, the spec follows them and nothing below reopens it:
- AUM is capital, not exposure: per key, balance plus unrealised PnL in USD counted once; the book's AUM is the book equity curve's last point; derivative notional never feeds AUM or its breakdown (P-3, EXPO-02).
- The EUR view converts every money amount at the P-4 rate AND recomputes returns and risk on the EUR-valued series, so EUR/USD moves show in the EUR performance (P-15 as amended 2026-12-20). The ROADMAP sentence "P-15 and FX-08 do not say which" that follows this in the Phase 288 goal is stale text left from before the amendment; P-15 governs.
- A missing price or FX rate for one key marks that day incomplete, naming the key; the AUM headline says so when the latest day is affected; the book is never put into "rebuilding" for it (P-9).
- Stored past NAV marks are not rewritten; the book names the date from which each new rule applies (P-7, FX-07).
- A delete removes the credentials and keeps the key's history; the unknown-identity default stays (history excluded), the dialog says so and offers the existing include switch; deleting a key still linked to a strategy is refused with a message naming the strategy, and disconnect stays available (P-10, KEY-02, KEY-03).
- Holdings shows exposure per key under the combined view (P-11, EXPO-01).
- A strategy is one connected key or one CSV-dailies strategy (P-17).

### Screen map (where each element lives)
- Provisional: the AUM headline, the per-strategy breakdown and the "Not in AUM" list sit at the top of the Overview tab, in place of the glance's "Allocation equity" figure, because BAUM-01 puts "one AUM figure on My allocation" and 289's goal says the holdings sum "stops standing as AUM". The spec draws this; the founder confirms it at the gate (FQ-1).
- Holdings carries the combined exposure, then the per-key exposure table under it, then the positions tables (EXPO-01; 289 goal: "Holdings become exposure only").
- The risk section stays on Overview at `#risk`, below the performance (ROADMAP goal; research §0.1).
- Key removal lives where keys are managed today, Profile → Exchanges (research §0.2, §7); the pending-recompute note appears both there and on My allocation (KEY-01: "the page says when the new figures will appear").
- Profile → Exchanges key rows (balance with its date, the named AUM basis) are included in the spec, because Phase 289 SC-4 builds them "to the 288 UI-SPEC" though the 288 goal does not list them. Founder confirms the inclusion (FQ-8).

### Strategy rows: one strategy vs several, key vs CSV-dailies
- Provisional: a one-strategy book shows the AUM headline with the single strategy named under it and no breakdown table, no contribution column and no correlation matrix; the "Not in AUM" list still shows when it has entries. A several-strategy book shows the breakdown table. The founder confirms (FQ-2).
- Provisional: each strategy's contribution to performance is shown as two columns in the breakdown, the strategy's own return over the window and its contribution in points (`w_{k,t-1} × r_k` summed; contributions sum to the book return; FEATURES.md "Contribution to return"). Founder picks between both columns, own return only, or contribution only (FQ-3).
- Open: how a CSV-dailies strategy enters the book and what its "capital figure" is. `+ Allocation` today records marketplace strategies with an amount (`portfolio_strategies.allocated_amount`, Phase 198 D-05), which P-17 does not mention; `csv_daily_returns` carries `strategy_id` XOR `api_key_id` with an `allocator_id`. The spec designs the row so it reads correctly whichever source the founder rules, and names the candidates (FQ-4).
- Open: how a CSV-dailies strategy WITHOUT a capital figure counts in the book's performance and risk. Book returns weight each strategy by its prior-day USD level, so a strategy with no capital has no weight; CSV-01 says it "counts in performance, risk and the per-strategy breakdown". The spec shows the provisional treatment and the alternatives side by side (FQ-5).

### Currency toggle and the EUR view
- Provisional: one USD/EUR segmented control in the My allocation header row, beside Export, governing every portfolio figure on Overview and Holdings (P-15 lists AUM, breakdown, performance, holdings, exposure, risk). Whether the Scenario tab follows it is open (FQ-6).
- Open: whether the choice persists, and how: a URL parameter (a public URL contract, hard to reverse), a per-user setting, or session-only (FQ-7). — **Reversibility:** costly — a URL parameter becomes a link shape other pages and shared links depend on.
- Open: the EUR number format. DESIGN.md's Numbers Contract defines currency only for dollars; a euro amount format (symbol position, separators) extends it and needs founder approval (FQ-9).
- The EUR view states its rate: each EUR amount surface carries the ECB fixing used and its fixing date (P-4: "stamped with its own fixing date").
- The EUR view's incomplete days differ from the USD view's: a day whose carried fixing is older than about 4 days is incomplete for every key in the EUR view, not only for EUR-denominated keys (P-4, P-9). The spec states both readings.

### Dated states: freshness, incomplete days, basis changes
- Every book figure carries its as-of from the compose's `computed_at` and each strategy's priced-through date, never `last_sync_at` or page load time (289 SC-1, PERF-03).
- Provisional: an incomplete latest day reads as an amber line under the AUM headline naming the key and the missing input (amber = recoverable under DESIGN.md's colour gates). Founder confirms amber over muted (folded into FQ-1).
- Provisional: basis-change markers are dated vertical hairlines on the equity chart with a mono label, plus a dated list under the chart; the markers also appear in EUR and USD alike.

### Key removal
- The delete dialog states what a delete removes (credentials) and keeps (history), states the unknown-identity default when it applies, and offers the existing include switch inline (P-10, F-6).
- A delete of a strategy-linked key is refused in the dialog with the strategy named, and the Disconnect action stays offered (P-10, F-8).
- The pending-recompute note says when the recomputed figures will appear, as a dated statement, never a spinner (KEY-01).

### Decided autonomously
- [Spec scope] Q: "Run the ai-integration-phase plan:pre hook?" → Selected: "No; the phase builds no AI system, so an AI-SPEC has nothing to contract" — cheap to undo: the hook can be run later with no other artefact depending on its absence.
- [Spec scope] Q: "Reuse existing primitives or design new ones?" → Selected: "Reuse: GlancePanel strip cells, HoldingsTable and ExposureByClass data panels, DegradeLine/MissingDataMessage lines, TrustTierLabel pills, CoverageTimeline, the existing delete-confirm flow in AllocatorExchangeManager; a new component only where no primitive fits, named as new" — cheap to undo: a spec choice, no code exists yet.
- [Spec scope] Q: "Name a stored field that does not exist yet?" → Selected: "Name it as 'added by Phase N' with the requirement id, never as an invented column name" — cheap to undo: wording in the spec only.
- [Spec scope] Q: "Which numbers in mockups?" → Selected: "Invented round figures and generic key labels (OKX · Main, MT5 · EUR account, CSV · Desk A); nothing from PROD readings or research §1" — cheap to undo: mockups are throwaway.
- [Spec scope] Q: "Mockup tool?" → Selected: "One private HTML artifact with a state switcher, built from the spec after the checker passes; not the gsd-sketch flow, whose findings file ui-phase treats as locked before the founder has seen it" — cheap to undo: the artifact is private and disposable.
- [Strategy rows] Q: "Row label for a key that is also linked to a manager strategy?" → Selected: "Key label first, venue and unit second, the linked strategy's name as a secondary line" — cheap to undo: a copy and layout detail.
- [Strategy rows] Q: "Where does the 'Not in AUM' list sit?" → Selected: "Directly under the breakdown, always expanded, one line per key with its reason in words" — cheap to undo: layout only.

### Founder rulings at the approval gate (2026-12-20)
Answers collected by the coordinator session through AskUserQuestion on 2026-12-20, quoted verbatim. Every "Provisional" item elsewhere in this file is ruled here; where a ruling differs from the provisional answer (FQ-2, FQ-14), the ruling governs. The questions as first asked (FQ-1..FQ-9 here, FQ-10..FQ-15 added by the UI-SPEC and its checker round) are listed in `288-UI-SPEC.md` § Founder rulings.
- FQ-1 "Top of Overview (Recommended)": the AUM headline and breakdown sit at the top of Overview, replacing the glance's "Allocation equity"; an incomplete latest day reads in amber.
- FQ-2 "Same tables, one row": a one-strategy allocation shows every table with a single row, never hidden (AUM by strategy, Exposure by key, risk decomposition and the correlation matrix). This differs from the provisional answer.
- FQ-3 "Own return + contribution YTD (Recommended)".
- FQ-4 "+ Allocation, amount grown (Recommended)": a CSV strategy enters through `+ Allocation` of the allocator's own CSV strategy; its capital is the recorded amount grown by its uploaded returns since the allocation date.
- FQ-5 "Own row, not blended (Recommended)": a CSV strategy with no capital figure has its own row and a correlation row, and is not blended into the allocation's return, VaR or decomposition.
- FQ-6 "Stays USD, with a note (Recommended)": Scenario stays in USD with one note.
- FQ-7 "This visit only (Recommended)": the currency choice is client state for the visit; every load starts in USD. — **Reversibility:** reversible — no URL contract and no stored setting is created.
- FQ-8 "In this spec (Recommended)": the Profile → Exchanges key row is part of this spec.
- FQ-9 "€1,234,567 / 1 EUR = 1.1000 USD (Recommended)": the euro format extends DESIGN.md's Numbers Contract.
- FQ-10 "Every role (Recommended)": the refused delete of a strategy-linked key applies to every role, manager-only included.
- FQ-11 "Yes, line + list (Recommended)": a basis-change hairline on the Overview `EquityChart` plus the dated list.
- FQ-12 "Stay in USD (Recommended)": in the EUR view, entry and mark prices stay in USD.
- FQ-13 "No, separate list (Recommended)": a recorded allocation to a marketplace strategy is not a strategy of the allocation and not in AUM; it stays in the separate "Recorded allocations" list.
- FQ-14: the founder first picked "BTC valued in EUR", then corrected it in chat: "BTC in USD". The chat correction governs: in the EUR view the BTC benchmark stays in USD, with a caption, and Alpha/Beta compare the EUR-valued series against BTC in USD. This differs from the provisional answer.
- FQ-15 "Use the new labels (Recommended)": the removal dialog's buttons are `Keep key`, `Disconnect key` and `Retry check`, and the key row's own button on Profile → Exchanges becomes `Disconnect key` too.
- G3 "1 decimal, match factsheet (Recommended)": the glance prints returns at the factsheet's 1-decimal precision. This supersedes Phase 198 OQ-9 / TRUST-04 (the glance's 2-decimal byte match with the Scenario live strip) by founder ruling.
- **SC-4 approval gate, 2026-12-20:** the founder approved the whole spec in chat (relayed by the coordinator session), verbatim: "Design approved". `288-UI-SPEC.md` is `status: approved` from this date; the screen phases 289, 291, 292, 293, 294, 296 and 299 may now execute plans that build UI to it.
- The stale ROADMAP sentence "P-15 and FX-08 do not say which" was removed from the Phase 288 goal on 2026-12-20 (branch `phase-288-bookdesign`).

### Claude's Discretion
- Exact panel order inside Overview and Holdings, spacing within DESIGN.md's 4px scale, and the per-state copy wording, subject to DESIGN.md's voice rules and the founder's approval of the whole spec.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/app/(dashboard)/allocations/AllocationsTabs.tsx` — three tabs (`TabKey = "overview" | "holdings" | "scenario"`), legacy `?tab=risk` → Overview `#risk`; header row holds the tablist, Export and `+ Allocation` (the toggle's natural home).
- `AllocationDashboardV2.tsx` — Overview: `GlancePanel`, `MissingDataMessage`, the departed/unpriced/failing-key notes (`DegradeLine`), the factsheet body with the equity slot, `#risk` (mounts `RiskTabPanel` only when the history gate is "ready") and `#mandate`.
- `components/GlancePanel.tsx` — the glance strip; prints "Allocation equity" from `lib/book-figures.ts::bookEquityUsd` today (the figure 289 retires as AUM).
- `HoldingsTabPanel.tsx`, `components/HoldingsTable.tsx`, `components/OpenPositionsTable.tsx`, `widgets/positions/ExposureByClass.tsx` — Holdings and the combined exposure card (Gross, Net, Long, Short, Cash, Spot/Derivatives share); no per-key exposure since Phase 198.
- `RiskTabPanel.tsx` + `widgets/risk/*` (VaR/ES, TailRisk, RiskDecomposition, CorrelationMatrix), `widgets/intelligence/RegimeDetector.tsx`, `widgets/attribution/AlphaBetaDecomposition.tsx`.
- `widgets/performance/EquityChart.tsx` is a frozen chart island (DESIGN.md: any byte edit reds the frozen-spine guard); basis-change markers must be specified so they can be built without editing it, or the spec names the exception for founder approval.
- `components/CoverageTimeline.tsx`, `components/CoverageStateChip.tsx` — membership bars and chips (three-state palette).
- `src/components/strategy/TrustTierLabel.tsx` — provenance pills; `csv_uploaded` is the CSV-dailies strategy's pill.
- Profile → Exchanges: `AllocatorExchangeManager` (`handleAddKey`, `openDeleteConfirm`, `runDeleteChecks`, `handleDeleteKey`), the departed-history switch (`set_departed_key_history_inclusion`).

### Established Patterns
- Figures: `.font-metric`, the em-dash null rule, signed 1dp percentages, whole-dollar amounts (DESIGN.md Numbers Contract; one formatter module per surface family; `src/lib/dollar-validation.ts`).
- Degrade lines name the key, the days and the action (Phase 198 D-01); a key's problem affects only that key.
- Phase 198 D-06: glance figures show whenever they exist, independent of the history state; two YTD figures from different series carry distinct labels.
- Data panels are square, flat and hairline-divided; cards are only for interactive containers.

### Integration Points
- Stored sources the spec cites: `allocator_equity_derived` (`kind`, `payload`, `computed_at`; the `equity_curve` row's payload carries per-key `key_inputs` anchors and exclusion reasons), `csv_daily_returns` (`api_key_id` or `strategy_id`, `allocator_id`), `allocator_holdings`, `api_keys` (`account_balance_usdt`, `account_balance_usdt_close_date`, `account_currency`, `disconnected_at`, `history_inclusion`), `portfolio_strategies.allocated_amount`. Fields that later phases add (per-key AUM terminals in the compose payload, the ECB rate store, the EUR-valued series, per-strategy contribution) are named by the phase that adds them.

</code_context>

<specifics>
## Specific Ideas

Acceptance matrix the UI-SPEC must fill (SC-1..SC-3). Every cell is a row or a clearly marked "not applicable, because …":

| Screen / element | 1 strategy (key) | 1 strategy (CSV) | several (keys) | several (keys + CSV, incl. CSV with no capital) | USD | EUR | incomplete day | basis-change date | empty / refused |
|---|---|---|---|---|---|---|---|---|---|
| AUM headline + as-of | | | | | | | | | |
| Per-strategy breakdown | | | | | | | | | |
| "Not in AUM" list | | | | | | | | | |
| Book performance (glance + factsheet + equity chart) | | | | | | | | | |
| Holdings: combined exposure | | | | | | | | | |
| Holdings: per-key exposure | | | | | | | | | |
| Holdings: positions | | | | | | | | | |
| Risk section `#risk` | | | | | | | | | |
| USD/EUR toggle | | | | | | | | | |
| Basis-change markers | | | | | | | | | |
| Delete dialog + include switch | | | | | | | | | |
| Pending-recompute note | | | | | | | | | |
| Key-list row (Profile → Exchanges), if FQ-8 holds | | | | | | | | | |

Each figure in the spec names its stored field. A figure that cannot be computed shows the em-dash and says why with its threshold, never a made-up zero.

</specifics>

<deferred>
## Deferred Ideas

- Venue concentration (AUM share by exchange), reconciliation residual per key, book membership timeline, net exposure per underlying across venues: FEATURES.md "Add After Validation" / "Future"; the spec leaves room but does not design them.
- Money-weighted return for the book: REQUIREMENTS Future.
- Deribit and Binance holdings, options exposure, EURR depeg warning: P-13, a later milestone.

</deferred>
