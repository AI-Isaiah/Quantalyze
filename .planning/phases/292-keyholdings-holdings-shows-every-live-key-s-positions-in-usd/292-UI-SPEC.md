---
phase: "292"
slug: "keyholdings-holdings-shows-every-live-key-s-positions-in-usd"
status: approved
reviewed_at: 2026-12-20
shadcn_initialized: false
preset: none
created: "2026-12-20"
---

# Phase 292 — UI Design Contract

> A **scoped derivative** of the approved 288 UI-SPEC. It is not a new design. gsd-ui-researcher wrote it and gsd-ui-checker verifies it.
>
> **Parent contract.** `288-UI-SPEC.md` (in this worktree at `.planning/phases/288-bookdesign-the-portfolio-screens-have-an-approved-design-bef/`). The founder approved it on 2026-12-20, verbatim "Design approved". The ROADMAP says the screen phases "build to this spec, and their own UI design step starts from it instead of designing again." The Phase 292 ROADMAP goal ends "Built to the 288 UI-SPEC."
>
> **Precedence** (the Phase 289 derivative's rules, plus one tag for the rulings that came after this spec's first draft):
> - Where this file and 288 differ, 288 wins, and the difference is a defect in this file. The only exceptions are the rows in § Corrections to 288. Each of them corrects 288 against the code or by an orchestrator ruling, and is named there.
> - Every copy string, token, size, state and read below is quoted verbatim from 288, with its 288 section in brackets, for example [288 §S6].
> - A reading fixed by `292-CONTEXT.md`'s decisions is tagged (292-CONTEXT).
> - A reading fixed by the CONTEXT section "Resolved after UI research (2026-12-20, phase agent)" is tagged **(292-CONTEXT ruling)**. Those rulings answer this spec's first-draft Open items. They supersede the CONTEXT lines they name.
> - Where a point is still open, it is in § Open items. It is not filled with new design.
>
> **What 292 builds** (292-CONTEXT, "Binding sources"):
> - 288 §S6, USD view only. The EUR view is 290, 291 and 296.
> - The S6 rows of the Acceptance matrix and of § UI Considerations.
> - Row G11: the heading `Recorded allocations`. The tab badge that counts S2 strategies travels with the Capital column plan.
> - § Corrections R6 and R7 where they touch S6.
>
> **Not built here:**
> - G2, the Positions header `Positions · read {day}`, and G4, the dust caption and its denominator. Phase 289's UI PR owns both (289-CONTEXT). The source filter below changes what the shipped header figure and the dust denominator add up. It does not change their strings.
> - The CSV-strategy rows of the per-key table (Phase 299, P-17), beyond a table that can take them.
> - Deribit holdings work (P-13).
> - Same-account dedupe across departed keys (295, KEY-04). Tombstones (294).
>
> **Data** (292-CONTEXT ruling, "Filter at the source"):
> - `holdingsSummary` carries live keys' rows only.
> - Departed keys' rows travel in a separate payload field, read only by the Positions tables.
> - A per-key read signal is added to the dashboard payload (OI-4's ruling). It is not added to the scenario mode.
> - The Capital column reads Phase 289's per-key terminal. That field is not on main, and 289 has not fixed its name. This file calls it "the per-key terminal (289 backend PR)".
> - The planner names the new fields once in the plan.
>
> **155.2 freeze (P-12, widened 2026-12-20).**
> - The FX-05 poll PR is opened, kept green and held unmerged until 155.2 passes.
> - The Capital-column plan is held under the same test (292-CONTEXT).
> - Any other PR that moves an MT5 figure is held too. The source filter is measured: no MT5 key is departed on PROD (292-CONTEXT, PROD reading 2026-12-20).
> - The freeze does not change the design.
>
> **DESIGN.md** was read in this worktree for Typography, Color and its semantic gates, Spacing, Component Patterns (tables are square data panels) and the Numbers Contract. The hexes (#1B6B5A, #F8F9FA, #FFFFFF, #B45309, #DC2626) and the type steps used below (14, 12 and 10px) match 288's.
>
> **Researched at** `6426ffb67` (branch `phase-292-keyholdings`) on 2026-12-20. That commit descends from 288's research base `cb1825722`. The phase commits on the branch change only planning files:
> - `acfd488eb` adds `292-CONTEXT.md` and `292-DISCUSSION-LOG.md`;
> - `d39e58ee2` adds the PROD reading;
> - `f48cd4b52` and `6426ffb67` add the rulings and their wording.
>
> So `src/` and `analytics-service/` are the same as at `acfd488eb`'s parent. The symbols below were found by grep at `6426ffb67`. Cite code by symbol, because line numbers drift.

---

## Scope map: 288 element → 292

| 288 element [288 §S6 unless stated] | Built in 292 | Later (owner, from 288's text, 292-CONTEXT or the ROADMAP) |
|---|---|---|
| Holdings order (Exposure, Positions, Recorded allocations, the rest) | yes | — |
| Combined exposure (`ExposureByClass`) over live keys only | yes, through the source filter (292-CONTEXT ruling) | EUR: 296 |
| Combined exposure heading `Exposure · {key label}` for one strategy | yes, in the Capital plan (292-CONTEXT ruling) | — |
| Exposure by key (`KeyExposureTable`): Gross, Net, Long, Short and Cash per key, and the Total row | yes | CSV rows and their captions: 299. EUR: 296. |
| Exposure by key: the Capital column and the Capital Total | yes, in the held Capital plan, after 289's backend PR is on origin/main (292-CONTEXT) | — |
| Over-time charts (`NetExposureChart`, `AllocationOverTime`): the live-key rule | yes, through the one shared supersession helper (292-CONTEXT) | EUR conversion: 296. The `BasisChangeList` under Exposure: 296 (FX-03 cash rule, [288 §S5]). |
| Positions: OKX coin-margined and BTC-native rows in USD with their quantity unit (FX-04) | yes, in both Positions tables (292-CONTEXT ruling) | — |
| Positions: USDT or USDC MT5 accounts (FX-05) | yes, in the held FX-05 PR | — |
| Positions: departed keys' rows under the shipped toggle, in no total (EXPO-04) | yes (292-CONTEXT ruling) | — |
| Positions: header `Positions · read {formatDay(read day)}` (G2) | no | 289 |
| Positions: dust caption and its AUM denominator (G4) | no | 289 |
| Positions: `Entry (USD)` / `Mark (USD)` headers | no | 296 (FQ-12 applies with the EUR view) |
| Recorded allocations: the rename and the move below Positions (G11) | yes | — |
| Holdings tab badge counting S2 strategies (G11) | yes, in the Capital plan (292-CONTEXT ruling) | — |
| Outcomes, Watchlist & Optimizer, Notes | unchanged | — |

---

## Corrections from 288 that bind 292 (quoted)

| # | 288 text (verbatim, consequence column) | What it means for 292, measured at `6426ffb67` |
|---|---|---|
| R6 | "A My allocation surface that needs one of them, such as the S3 history reason or the S2 unit, widens the payload in the phase that builds it (289, 294)." | The departed predicate reads `is_active`, `sync_status` and `disconnected_at`. All three are already on `MyAllocationDashboardPayload.apiKeys` [288 R6 measured list]. 292 widens the payload twice, in the R6 pattern: the departed rows field and the per-key read signal (292-CONTEXT ruling). |
| R7 | "Each one is re-pointed in § Superseded and re-pointed rows. None of them may keep reading the holdings sum as capital (289 goal, EXPO-02)." | 292 adds no reader of `bookEquityUsd`. The Capital column reads the per-key terminal (289 backend PR), never a holdings or exposure sum. The G2 and G4 re-points are still 289's. The source filter makes `bookEquityUsd` sum live rows only in the meantime (§ The source filter). |

The ROADMAP's Phase 292 goal says "Capital and exposure stay in separate columns, and no exposure figure feeds AUM (289)". Two 288 statements carry the same rule and bind S6:
- "**Capital** is the S2 capital (the same stored figure, 289), in its own column, beside and never inside the exposure columns (292 goal)." [288 §S6]
- "No exposure figure appears in S1 or S2, and no S1 or S2 figure is derived from exposure (EXPO-02)." [288 §S6]

---

## Corrections to 288 (this phase)

Each row changes 288's text or example. 288 otherwise wins (§ Precedence). Each is flagged for the 288 owner under Rule 7.

| # | 288 says (verbatim) | Measured at `6426ffb67` | Correction (source) |
|---|---|---|---|
| C-1 | §S6: "A key on a venue with no positions path (a Deribit key, P-13) prints `—` with the caption `no positions are read for this venue yet`." The acceptance matrix repeats "Deribit key: `—` + `no positions are read for this venue yet`". | `CCXT_POSITION_VENUES` (`HoldingsTabPanel.tsx`) includes `deribit`. The poll reads Deribit derivative positions (`allocator_positions.py`), and PROD holds 6 Deribit rows (292-CONTEXT, PROD reading). A `—` row for a key that has rows would break 288's own sum invariant ("the column sums equal them"). | A Deribit key prints its rows like any key. The caption `no positions are read for this venue yet` is kept verbatim. It is only for a key on a venue with no positions path at all, and no in-scope venue matches at HEAD. P-13: Deribit "is not made worse". **(292-CONTEXT ruling)** |
| C-2 | §S6 names "the shipped "Show revoked-key holdings" toggle". | The shipped label is `Show holdings from {UNTRUSTED_KEY_SET_NOUN}` ("keys needing attention"). 288's string exists only in a `closed-sets.ts` comment, which records it as a retired defect: the old label "NAMED A NARROWER SET THAN IT HID". | The shipped toggle is kept as it is: its label, its `keyNeedsAttention` filter and its default (on). 288's name for it is stale text. Departed rows come under that toggle. **(292-CONTEXT ruling)** |
| C-3 | §S6 example: the MT5 key, read with no cash row, prints Cash `$0`. | `exposureSnapshotFromHoldings` returns `cashUsd: null` when no cash row was read, and the card prints that as `—`, by the shipped 198 cash rule. | Per-key Cash follows the card's rule: `—` when that key has no cash row. The Total row prints the card's figure. The sum test treats `—` as no amount. 288's example cell is superseded. **(292-CONTEXT ruling)** |

---

## Founder rulings that bind 292 (quoted from 288 § Founder rulings, 2026-12-20)

| Id | Founder's answer (verbatim) | Binds 292 as |
|---|---|---|
| FQ-2 | "Same tables, one row" | [288 §S6]: "With one strategy, the table has that strategy's one row and the Total row. Every Total cell equals the row and the combined card, and the Capital Total equals S1." "The rounding caption never renders for one row." |
| FQ-12 | "Stay in USD (Recommended)" | Not built in 292. It applies with the EUR view (296). The USD view's Entry and Mark headers stay as shipped. |
| FQ-13 | "No, separate list (Recommended)" | [288 §S6]: "The heading changes from `Strategies` to `Recorded allocations`". [288 G11]: "the badge counts S2 strategies". |

The rulings tagged (292-CONTEXT ruling) are orchestrator rulings recorded in `292-CONTEXT.md` and reported to the coordinator. They are not founder rulings.

---

## Design System

| Property | Value |
|----------|-------|
| Tool | none. There is no `components.json` (measured at `6426ffb67`). As in [288 § Design System]: "The project uses hand-authored primitives under `src/components/ui/`, with `DESIGN.md` as its design system. shadcn gate: not applicable." |
| Preset | not applicable |
| Component library | Project-authored primitives [288] |
| Icon library | none. Inline SVG only. Permitted glyphs `— · × ✓ ⚠`, each only beside text [288]. 292 uses `—` and `·`. |
| Font | Instrument Serif (page title only), DM Sans (prose and interactive labels), Geist Mono (`.font-metric` / `font-mono` tabular-nums: figures and uppercase eyebrows). No new font [288]. |

No new package is added (292-CONTEXT).

---

## Component Inventory

Enumerated by `ls src/components/ui/*.tsx | grep -v '\.test\.tsx$' | wc -l` — 25 components — src/components/ui@6426ffb67 (a project-authored directory, not an installed package, so the version slot is the HEAD it was read at) — 2026-12-20.

The tool lookup does not apply (Tool: none), so the filesystem count is the only source. The 25 files are: Badge, Button, Card, CardShell, CollapsibleSection, Disclaimer, EmptyStateCard, Field, InfoBanner, Input, LiveRegion, Modal, NowrapWords, PrintButton, ScopedBanner, Select, Skeleton, Table, Tabs, Term, Textarea, TimeframeSelector, Tooltip, VerifiedBadge, WarningBanner. The count matches 288's, taken at `cb1825722`.

This list is **non-exhaustive**: it names the known-good parts S6 needs, including the feature-level parts outside `src/components/ui/`. Look for an existing part before you write a new one.

| Component | Import path | Use in 292 (from [288 § Component Inventory] and HEAD) |
|-----------|-------------|------------------|
| `ExposureByClass` | `src/app/(dashboard)/allocations/widgets/positions/ExposureByClass.tsx` | [288]: "S6 combined card (Gross, Net, Long, Short, Cash and the Spot/Derivatives bar)". Its cells are unchanged. It reads the live-only `holdingsSummary`. |
| `exposureSnapshotFromHoldings` | `src/app/(dashboard)/allocations/lib/exposure-snapshot.ts` | The card's builder. [288 §S6]: the per-key split is "computed by the same `exposureSnapshotFromHoldings` rule over that key's rows". Its grain is `(api_key_id, holding_type, venue, symbol, side)` and "never merges two keys", so the per-key sums add up to the card by construction. |
| `NetExposureChart`, `AllocationOverTime` | `…/widgets/positions/`, `…/widgets/allocation/` | [288]: "S6, unchanged position". Their series gain the live-key rule (292-CONTEXT). |
| `HoldingsTable` (legacy mode for spot rows; strategy-row mode for Recorded allocations), `OpenPositionsTable` | `…/allocations/components/` | [288]: "S6 Positions, unchanged apart from the header and the EUR columns". The departed rows, the quantity unit and the heading rename touch them (below). |
| `ResponsiveTable` | `src/components/ResponsiveTable` | [288]: "S2 and S6 tables, so each scrolls inside its own region". `KeyExposureTable` sits in one. |
| `apiKeyLabelById` | `src/lib/api-key-label.ts` | The key label `{Exchange} — {nickname}` for the Key cell and for `Exposure · {key label}` |
| `isLiveKey` / `isDepartedKey` | `src/lib/departed-history.ts` | The one departed predicate (292-CONTEXT) |
| `keyNeedsAttention`, `keyAttentionChipLabel` | `src/lib/closed-sets.ts` | The shipped toggle filter and chip, unchanged (292-CONTEXT ruling). The chip labels are `Key revoked`, `Sign-in failed` and `Key disconnected`. |
| `parseReturnsUnit`, `nativeAmount` | `src/lib/factsheet/returns-unit.ts` | The shipped quantity-unit parse and print (§ Positions) |
| Formatters `formatUsd`, `formatUsdSigned`, `formatUsdPrice`, `formatDay` | `src/lib/dollar-validation.ts`, `src/lib/utils.ts` | The only formatters [288]. 292 adds none. |

**New component in 292** (anatomy quoted from 288):

| New component | Anatomy [288] | Where |
|---|---|---|
| `KeyExposureTable` | "A data panel: Key, Capital, Gross, Net, Long, Short, Cash, plus a Total row" | S6, under `ExposureByClass` |

---

## Spacing Scale

Declared values (DESIGN.md 4px base; the subset of [288 § Spacing Scale] that S6 uses):

| Token | Value | Usage in 292 [288] |
|-------|-------|-------|
| xs | 4px | "caption under a table cell value" (the Key cell's caption line) |
| sm | 8px | Not used by new elements |
| md | 16px | "Panel cell horizontal padding (`px-4`); gap between a table and its caption; gap inside a Holdings section (`gap-4`)" |
| lg | 24px | Not used |
| xl | 32px | "Gap between … Holdings sections (`mt-8` / `gap-8`, the shipped rhythm)". The tab root is the shipped `grid grid-cols-1 gap-8`. |
| 2xl | 48px | Not used |
| 3xl | 64px | Not used |

Exceptions [288]:
- 12px (`py-3`): "the shipped `GlancePanel` cell vertical padding. It is reused by … `KeyExposureTable` header cells."
- 44px minimum height for every tappable row and control: "the table rows of S2 and S6" (DESIGN.md table-row height and touch target).
- `--space-grid-gap` (10px) is not used.

Every grid inside the Exposure section keeps `grid-cols-1` (`minmax(0, 1fr)`). This is the shipped Phase 170.2 rule in `HoldingsTabPanel`: without it a `ResponsiveTable` grows with its table, and `#main-content` scrolls sideways.

---

## Typography

New elements use three of 288's four sizes and both of its weights [288 § Typography]. The 24px headline is S1's and is not used in 292.

| Role | Size | Weight | Line height | Where in 292 |
|------|------|--------|-------------|-------|
| Micro eyebrow | 10px (`text-micro`, Geist Mono, uppercase, `tracking-[0.18em]`; `tracking-[0.14em]` in the dense table headers) | 600 | 1.4 | `EXPOSURE BY KEY`, the `KeyExposureTable` column headers |
| Caption | 12px (`text-caption`, DM Sans; Geist Mono for a figure inside it) | 400 | 1.5 | The Key cell's caption line, the rounding caption under the Capital column |
| Body | 14px (`text-sm` / `text-body` min, DM Sans; table figures in Geist Mono tabular-nums) | 400 for figures, 600 for key labels and the Total row label | 1.5 | `KeyExposureTable` cells |

Shipped exceptions, kept byte for byte [288]:
- ⛔ **CORRECTED 2026-12-21 (axe `heading-order`, fix `9b3fbefa4`) — the heading LEVELS in this spec are superseded; the classes are not.** On the Holdings tab the section headings (`Exposure`, `Positions`, `Recorded allocations`, `Outcomes`, `Watchlist & Optimizer`, Notes) are `<h2>` directly under the page `<h1>`, and the cards under them (`Exposure by asset class`, `Exposure by key`, `Net exposure over time`, `Allocation over time`) are `<h3>`, the Overview tab's convention. Every later mention of `<h3>` / `<h4>` for these headings below (and in 288-UI-SPEC's matching line) reads as h2 / h3. A new heading on this tab, such as 292-10's one-strategy `Exposure · {label}`, takes the card level h3. The text below is kept as lineage.
- Section headings use the shipped idiom `text-sm font-semibold uppercase tracking-wider text-text-primary`, as an `<h3>` on Holdings (`Exposure`, `Positions`, `Recorded allocations`). "`Exposure by key` is an `<h4>` in the micro-eyebrow style."
- `ExposureByClass` keeps its shipped classes:
  - heading `<h4 className="text-small font-semibold">`;
  - KPI values `text-h3 font-semibold font-metric`;
  - KPI labels `text-micro uppercase tracking-wider`.
  - The `Exposure · {key label}` heading takes the same `<h4>` classes as the label it replaces.
- The Positions tables and the Recorded allocations table keep their shipped classes, including the `font-medium` row label in the Positions tables.

---

## Color

| Role | Value | Usage |
|------|-------|-------|
| Dominant (60%) | #F8F9FA (`bg-page`) | Page background behind the Holdings tab [288] |
| Secondary (30%) | #FFFFFF (`bg-surface`) | "S2 and S6 tables" [288]; the shipped `ExposureByClass` card and Positions tables |
| Accent (10%) | #1B6B5A (`accent`) | Only the elements listed below |
| Destructive | #DC2626 (`negative`) | No destructive action in 292. `negative` appears only as the shipped tone of a finite negative P&L in the Positions tables. |

Accent reserved for (the subset of [288 § Color] on the Holdings tab):
1. The header `+ Allocation` button (existing).
2. The active tab's underline and text (existing).
3. Focus rings (`outline-accent`, full opacity).

The Holdings tab also has shipped accent uses that 292 does not add and 288 does not list:
- the `Show all` link in the toggle's hidden-count footer;
- the `Record outcome…` row action;
- the spot segment of the `ExposureByClass` bar (`CHART_ACCENT`, `#1B6B5A` in `src/components/charts/chart-tokens.ts`).

No new element of 292 takes the accent.

Semantic gates [288, binding]:
- "A `—` cell is colourless. A withheld figure is a `—` with no tone."
- "Capital, share of AUM, gross, long, short and cash carry no tone. Net carries no tone either, because its sign is a direction, not a gain." So every `KeyExposureTable` figure is `text-text-primary` and never toned.
- **Amber** (`text-warning` #B45309) in 292 is used for two readings only:
  - the S2 `not priced for {day}` caption, which the Capital cell takes "(as S2)" [288 Acceptance matrix, per-key exposure, incomplete day] (gate a);
  - the shipped key-attention chip (`AMBER_CHIP_STYLE`: `--color-warning` on `--color-warning-bg` with `--color-warning-border`), unchanged. Departed rows wear it.
- **Muted** (`text-text-muted`): the Key cell caption, the rounding caption, the card's shipped read-day stamp, and the shipped struck-through figures of a row on a key needing attention.
- "**Red** is never used for absence, a zero, an exclusion, a refusal or an incomplete day." A departed key's rows are an exclusion, so they never take red.

---

## Words and number formats (USD view only) [288 § Words, labels and number formats]

- "allocation" ("your allocation") replaces book and portfolio in every user-visible string (R8).
- A row of `KeyExposureTable` is a strategy (P-17). In 292 every row is one connected key, because CSV rows arrive in 299. A key is named by the key-label rule `{Exchange} — {nickname}` (`apiKeyLabelById`).
- "capital" is a key's part of AUM. "exposure" is never used for capital.
- Money: "amounts in whole dollars (`$1,250,000`) via `formatUsd`; P&L at 2 decimals, signed (`+$0.37`, `−$0.21`) via `formatUsdSigned`; prices via `formatUsdPrice`; null is `—`."
- Dates: `formatDay` (`Mar 15, 2027`). All dates are UTC.

---

## S6 — Holdings (EXPO-01, EXPO-04, FX-04, FX-05, P-11) [288 §S6]

### The source filter (292-CONTEXT ruling, "Filter at the source")

This is data, not design. It decides what every S6 figure adds up, so the contract states it.

**Order inside the dashboard read** (the per-key collapse in `src/lib/queries.ts`):
1. Build `holdingsFingerprintRows` from every key's rows, unchanged. The client token set must still equal `commit_scenario_batch`'s `contributing` CTE.
2. Drop departed keys' rows (`!isLiveKey`).
3. Then apply `oneKeyPerAccountDay` for the dollar rows. Departed keys are dropped before it, so a departed key can never win an account-day tie (292-CONTEXT).

**Effect.** `holdingsSummary` is live-only, so every holdings-derived surface reads current holdings with no edit of its own:
- the card;
- the per-key table;
- `bookEquityUsd`, the shipped `Allocation equity` cell and Positions header. FIND-06's figure leaves the screen before 289's G2 lands.
- the dust denominator.

**Departed rows.** They travel in a separate payload field. Only the Positions tables read it, and only while the toggle shows them. No total reads it.

**The false comment.** The collapse comment "Departed and superseded keys are already removed by the read" (`src/lib/queries.ts`, above the per-key collapse) is corrected in the same change. FIND-06 measures the opposite.

**Every `holdingsSummary` consumer at `6426ffb67`, and what live-only rows do to it.**
- The ruling asks for this list. Reading the code: a consumer whose figure must keep departed rows is a finding to report, not a reason to widen the field (292-CONTEXT ruling).
- The planner re-confirms each row.

| Consumer (by symbol) | What it reads | With live-only rows |
|---|---|---|
| `HoldingsTabPanel` | the card input, the Positions tables, `bookEquityUsd`, `holdingsReadDay`, `unreportedDerivativeCount`, the dust set, the read-day, price-gap and partial-read notes | All of them describe live rows. The departed rows shown under the toggle come from the separate field (§ Positions). |
| `GlancePanel` | `bookEquityUsd`, `unreportedDerivativeCount` | The `Allocation equity` cell drops departed rows. FIND-06 clears there (G1 later replaces the cell). |
| `AllocationsTabs` | `bookEquityUsd` for the `AddAllocationFlow` share line; passes `holdingsSummary` to Scenario | The share line's denominator drops departed rows (G5 later re-points it). Scenario: next row. |
| `ScenarioComposer`, `useScenarioState`, `ScenarioComparePanel` | the default weights and the live-book check (`hasLiveBook`) | Departed keys leave the Scenario defaults. The commit fingerprint stays on `holdingsFingerprintRows`, so the parity tests (`fingerprint-*-parity`, `route.holdings-identity.test.ts`) are untouched. **Report:** the default weights change for an allocation that holds departed rows (FIND-06's books id-20 and id-22). |
| `history-gate` (`historyGate`) | `holdingsSummary.length === 0` as "book empty" | An allocation whose only rows are departed reads empty. With no connected key it reaches `no_eligible_key`, the shipped `EmptyState`. **Report:** this is a visible state change, and it is consistent with EXPO-04. |
| `mandate-gates` (`minAumGate`) | the sum of `value_usd` | The mandate's minimum-AUM gate drops departed rows. **Report.** |
| `book-risk-input` (`perKeyStrategies`) | per-key holdings weights | Departed keys get no risk weight. 293 retires this read (EXPO-03). **Report.** |
| `live-holdings-summary` | the composer's excluded-holdings parts (`excludedUntrusted`, the inactive-key part) | Its comment says "`holdingsSummary` is not filtered by key eligibility", which becomes false. Departed keys' holdings no longer reach these disclosure parts. **Report:** the composer's disclosure loses departed rows. The comment is corrected with the change. |
| `AllocationDashboardV2` | passes the field on; gates the `holdingsUnpricedCheckFailed` note on `length > 0` | The note is gated on live rows. |
| `holdings-adapter` (`toDesignHoldings`), `exposure-snapshot`, `book-figures` | helpers over the rows they are given | No change of their own. |
| `src/app/api/allocator/scenario/commit/route.ts` | a comment only. The route reads `fetchLatestHoldingsPerKey` itself. | No change. Its persisted `size_at_decision_usd` keeps departed rows, the known limit recorded in 292-CONTEXT. |

### Order

[288 §S6]: "Order (CONTEXT screen map; exact order inside the tab is Claude's discretion)":
1. "**Exposure**: `ExposureByClass` (combined), then **Exposure by key** (`KeyExposureTable`), then `NetExposureChart` and `AllocationOverTime`."
2. "**Positions**: spot table, derivatives table, one dust control. This is the only place a position is listed."
3. "**Recorded allocations**: the shipped `HoldingsTable` strategy rows (`portfolio_strategies` with `allocated_amount`), moved below Positions because the tab now leads with exposure".
4. "Outcomes, Watchlist & Optimizer and Notes, unchanged."

At HEAD `HoldingsTabPanel` renders Strategies, Positions, Exposure, Outcomes, Watchlist & Optimizer, Notes. 292 moves Exposure to the top and the strategy-row table below Positions.
- The `AllocateDialog` host stays with the Recorded allocations table.
- The `#positions` and `#outcomes` anchors keep their ids.

**Layout inside the Exposure section** (Claude's discretion, 292-CONTEXT: "The exact order of sections inside the Holdings tab, beyond S6's top-to-bottom list"):
- The section keeps its shipped `<h3>` `Exposure` and its `grid grid-cols-1 gap-4`.
- The four parts render in 288's order: card, per-key table, `NetExposureChart`, `AllocationOverTime`.
- All four stack in one column, each at the full width of the section, 16px apart (`gap-4`). The shipped `lg:grid-cols-2` wrapper is removed.
- Why: at HEAD the card shares an `lg:grid-cols-2` row with `NetExposureChart`, and `AllocationOverTime` spans both columns. In 288's order the full-width table comes between the card and the charts, so two columns would leave the card or `NetExposureChart` beside an empty cell. The one-column stack leaves no empty cell.

### Combined exposure (`ExposureByClass`) [288 §S6]

- "The cells are unchanged: Gross exposure, Net exposure, Long, Short, Cash, and the Spot/Derivatives bar."
- "After 292, the inputs are the **live** keys' rows only (EXPO-04)."
  - Departed means `!isLiveKey` (292-CONTEXT): not active, or `sync_status = 'revoked'`, or `disconnected_at` set.
  - The card reads the live-only `holdingsSummary`, whatever the toggle state (292-CONTEXT ruling).
  - A live key needing attention (a failing sign-in) counts, as shipped (292-CONTEXT ruling).
- **Heading.**
  - "In a one-strategy allocation, the card's heading reads `Exposure · {key label}`."
  - The one-strategy heading waits for the Capital plan, because one strategy is one S2 row (289's per-key terminal) (292-CONTEXT ruling). Until then, and with several strategies, the shipped heading `Exposure by asset class` stays.
- The shipped read-day stamp (`as of {day}` / `as of {day} to {day}`) is computed over the card's input, so it dates live rows only.
- Honest-empty, shipped and unchanged: "No current positions." and "Exposure appears once a key's latest sync reads a position."

### Exposure by key (`KeyExposureTable`, new) [288 §S6]

**Place.** Directly under `ExposureByClass`, inside the Exposure section. "It renders for every allocation that has at least one strategy (ruled — FQ-2)."

**Anatomy** (USD view, keys only; the several-strategy example in [288 §S6] without its CSV rows, and with the MT5 key's Cash per C-3):

```
EXPOSURE BY KEY
Key                       Capital      Gross        Net          Long         Short        Cash
OKX — Main                $500,000     $700,000     $300,000     $500,000     $200,000     $100,000
Bybit — Hedge             $250,000     $500,000     -$100,000    $200,000     $300,000     $50,000
MT5 — EUR account         $440,000     $880,000     $880,000     $880,000     $0           —
──────────────────────────────────────────────────────────────────────────────────────────────
Total                     …            …            …            …            …            …
```

- The 288 example's Total row (`$1,250,000   $2,080,000   $1,080,000   $1,580,000   $500,000   $150,000`) includes the two CSV rows, so it is not repeated here.
- In 292 the Total row is the combined card's figures.
- Until the Capital plan, the Capital column is absent (§ Columns).

**Visual contract.**
- Eyebrow: `Exposure by key` as an `<h4>` in the micro-eyebrow style (rendered `EXPOSURE BY KEY`) [288 § Typography].
- Panel: a data panel, `bg-surface`, inside `ResponsiveTable`. DESIGN.md Tables: "square corners, wrapped in a 1px hairline outer border (`border border-border`), no radius, no shadow. Header row with bottom border. Rows separated by hairline borders".
- Header cells: micro mono, `tracking-[0.14em]`, 600, `px-4 py-3`, `<th scope="col">`. The figure columns are right-aligned.
- Key cell: the key label, 14px 600, `text-text-primary`. An optional caption line under it (12px, muted, 4px gap) carries only the captions 288 defines for this table.
- Figure cells: Geist Mono tabular-nums 14px 400, `text-text-primary`, no tone, whole dollars via `formatUsd`.
- Rows: at least 44px tall.
- Total row: `<tfoot>` with `<th scope="row">Total</th>`, label at 600 [288 § Responsive and accessibility].

**Rows** (292-CONTEXT ruling, "Per-key table rows"):
- Until the Capital plan, the rows are the live keys of the allocation that either hold rows in `holdingsSummary` or that the reader says were read with no positions.
- The Total row equals the card.
- Departed keys have no row, with the toggle on or off.
- **The allocation's keys.** The ruling asks the researcher to confirm what `apiKeys` is. It is every key the user owns: `getUserApiKeys` selects `api_keys` with `.eq("user_id", userId)`, manager-only keys included. So `apiKeys` alone does not name the allocation's keys.
  - The reader `fetchLatestHoldingsPerKey` starts from the same owned-key list. It keeps a key only when that key has a reading for `allocator_id = userId`: rows, or a clean poll.
  - The table filters to the allocation's keys by that rule: a key with a reading.
- After the Capital plan, S2 rows (289's per-key terminals) join the row set.
- **Sort** is still open (OI-2).

**Columns** [288 §S6]:
- **Capital.**
  - [288 §S6]: "**Capital** is the S2 capital (the same stored figure, 289), in its own column, beside and never inside the exposure columns (292 goal). The Capital column's Total is the S1 AUM, under the same rounding caption rule as S2."
  - It reads the per-key terminal (289 backend PR).
  - The column, the one-strategy heading and the tab badge wait for the Capital plan (292-CONTEXT ruling). Until it merges, the table has no Capital column. It is never printed as `—`, and never filled from holdings.
- **Gross, Net, Long, Short, Cash.**
  - [288 §S6]: they "are the per-key split of the combined card, computed by the same `exposureSnapshotFromHoldings` rule over that key's rows. The Total row prints the combined card's `totalGrossUsd`, `totalNetUsd` and `cashUsd`, and the column sums equal them". "A test pins the equality."
  - 292-CONTEXT adds Long and Short to the pinned equality ("A test pins that each column's sum equals the card"). The card derives Long and Short from the same slices, so they add up too.
  - The sum test treats a `—` cell as no amount (292-CONTEXT ruling).

**Cells that are not a figure:**
- **`$0` or `—`** [288 §S6, ruling OI-4]:
  - 288: "A key whose positions were read and summed to zero prints `$0`. A key with no read prints `—`".
  - A key whose newest clean poll read no positions prints `$0`. This uses the reader's existing clean-empty-poll evidence, carried to the dashboard payload as the per-key read signal.
  - A key with no reading prints `—`.
  - The signal is not added to the scenario mode (`auditEvidence: false`) (292-CONTEXT ruling).
  - Under the row rule above, a key with no reading has a row only once S2 rows join (after the Capital plan).
- **Cash** (C-3): `—` when that key has no cash row, as on the card. The Total row prints the card's `cashUsd` (292-CONTEXT ruling).
- **No positions path** (C-1): `—` with the caption `no positions are read for this venue yet`. This is only for a key on a venue with no positions path at all. A Deribit key prints its rows (292-CONTEXT ruling).

**Total row.**
- Gross, Net and Cash print the combined card's `totalGrossUsd`, `totalNetUsd` and `cashUsd`. Long and Short print the card's Long and Short [288 §S6, 292-CONTEXT].
- Capital prints the S1 AUM [288 §S6], once the Capital plan lands.
- The label is `Total`, as in 288's S6 example. 288 gives this table no `Total · {m} of {n} …` form.

**Rounding caption** (caption, muted, under the table).
- It applies to the Capital column only, under the S2 rule: "It renders only when the printed rows do not add up to the printed total: `Rows are rounded to whole {dollars|euros}; their sum can differ from the total by at most {currency}{⌈rows ÷ 2⌉}.`"
- 292 uses the `dollars` arm.
- "The rounding caption never renders for one row." [288 §S2, §S6]

**One strategy (ruled — FQ-2).** "With one strategy, the table has that strategy's one row and the Total row. Every Total cell equals the row and the combined card, and the Capital Total equals S1. The combined card keeps its heading `Exposure · {label}`." [288 §S6] The one-strategy fact, and with it the heading, comes with the Capital plan (292-CONTEXT ruling).

### Over-time charts (`NetExposureChart`, `AllocationOverTime`)

- [288 §S6 Order]: "unchanged position". Their visual design, copy and empty states are unchanged.
- EXPO-04: "the over-time charts follow the same rule".
  - 292-CONTEXT takes the plain reading: a departed key's rows leave both series on every day, not only after it departed ("The over-time charts on past days").
  - This is an interpretation reported to the coordinator, not a founder ruling. The alternatives (a) and (b) are recorded there. A later ruling changes one function and its tests.
- The series read through the one shared supersession helper, as the card does (292-CONTEXT). Departed keys are dropped before `oneKeyPerAccountDay`.
- A day whose only rows were a departed key's leaves the series. When nothing is left, the shipped honest-empty cards render, with no new copy:
  - `No exposure history yet.` (`NetExposureChart`);
  - `No allocation history yet.` and `No non-zero-gross days in this window.` (`AllocationOverTime`).
- [288 §S5]: "Over-time exposure charts (S6) draw no hairlines." The `BasisChangeList` under Exposure is 296's.

### Positions [288 §S6]

"The tables are unchanged apart from three things":
1. The header line `Positions · read {formatDay(read day)}`. That is G2, owned by 289. 292 leaves the header string as it finds it. Its figure now sums live rows (§ The source filter).
2. "an OKX coin-margined row and a BTC-native row print USD values with their quantity unit (FX-04, `allocator_holdings.quantity_unit`)".
3. "USDT- or USDC-denominated MT5 accounts appear (FX-05)."

The dust caption and its denominator are G4, owned by 289. Departed rows join the tables under the toggle (EXPO-04, below).

**The quantity unit (FX-04)** (292-CONTEXT ruling, "Units"). One rule for both tables, taken from the spot table's shipped rendering:
- **Quantity cell, unit known.**
  - The cell prints `nativeAmount(quantity, unit)` when `parseReturnsUnit(quantity_unit)` returns a code. `parseReturnsUnit` uses `/^[A-Z]{2,10}$/`, the same pattern as the `allocator_holdings_quantity_unit_code` CHECK.
  - The output is `{amount} {unit}`, for example `1,234.57 BTC` or `0.05231 BTC`. `|v| >= 1` prints 2 decimals, and a fraction prints 4 significant digits.
- **Quantity cell, unit NULL or unparseable.** The cell prints `formatQuantity(quantity)` with no unit.
  - This covers stored OKX rows until their next poll, and every USD-family row whose unit is NULL.
  - It never prints a guessed unit (292-CONTEXT). The unit is never inferred from the symbol or the mark. The `allocator_holdings.quantity_unit` column comment reads: "The Holdings page renders a unit only from this column, never inferred from the symbol or the mark".
- **Derivatives table.** `OpenPositionsTable` gains the same cell. At HEAD `OpenPositionRow` has no unit field and prints a bare `formatQuantity`. The row now carries `quantity_unit`, which `holdingsSummary` already parses.
- **Value (USD).**
  - Value (USD) and Unrealized P&L stay `formatUsd` / `formatUsdSigned`, so a coin amount never sits in a USD column.
  - The inverse-swap fixture reads `$200`, not 0.002 (292-CONTEXT, SC-2).
- **The backend contract the cell relies on.**
  - The column comment reads "The unit this row's quantity is in". A row that carries `quantity_unit` must hold a `quantity` counted in that unit, never a contract count labelled with a coin.
  - The FX-04 Python PR writes the pair together.
- **The conversion hover** (`nativeValueBasis`: `title` and sr-only text on the Value cell, `{amount} {unit} × {mark}, converted from {unit} at the stored daily {unit} close`):
  - It is shown only on rows our code converted from a native unit at a stored close: the MT5 native-account path.
  - An OKX row valued at the venue's own USD field (`notionalUsd`) gets no hover. Neither does a USDT or USDC row valued 1:1 (292-CONTEXT ruling).
  - At HEAD the helper fires on any parsed unit with a finite mark, so the planner names the discriminator. No new text is added.

**FX-05 rows** (292-CONTEXT ruling):
- A USDT- or USDC-denominated MT5 account is valued 1:1 as USD (292-CONTEXT).
- The poll writes the account's deposit currency (`USDT` or `USDC`, MQL5 `ACCOUNT_CURRENCY`) into `quantity_unit`.
- **Confirmed at `6426ffb67`:** both codes match `RETURNS_UNIT_RE` (`/^[A-Z]{2,10}$/`) and the DB CHECK, so `parseReturnsUnit` accepts them and `nativeAmount` prints `1,000.00 USDT`. No widening is needed.
- The row renders as the shipped MT5 account row does: venue `MT5`, the shipped `ACCOUNT-{8 chars}` symbol, type `Spot`, Value via `formatUsd`. It has no conversion hover.
- EURR and DAI keep the shipped `MT5_NON_USD_NOTE` skip (292-CONTEXT).

**Departed rows and the toggle** (EXPO-04; 292-CONTEXT ruling, "The toggle", which supersedes CONTEXT's "The toggle and the totals"):
- **The shipped toggle is kept exactly as it is:**
  - its label `Show holdings from {UNTRUSTED_KEY_SET_NOUN}`;
  - its `keyNeedsAttention` filter;
  - its default (on, `useState(true)` in `HoldingsTabPanel`);
  - its hidden-count footer `{n} {holding|holdings} hidden from {UNTRUSTED_KEY_SET_NOUN} · Show all`.
- **How departed rows reach the tables.** They come from the separate payload field. When the toggle shows attention rows, they render in the tables with their shipped chip (`keyAttentionChipLabel`) and the shipped struck-through muted figures. The spot rows go in the spot table, and the derivative rows in Open Positions.
- **Open Positions** lists departed derivative rows under the same panel-level toggle state.
- **Totals.** Departed rows enter no total: the card, the per-key table, any Holdings table total, and the Open Positions footer `Total unrealized P&L (equity contribution)`.
- **Live keys needing attention.** A live key needing attention (a failing sign-in) renders and counts, as shipped. Its P&L stays in the footer total and is disclosed by the shipped key-trust note.
- **Inactive-only departed keys.** A departed key that is only inactive has no chip, so it renders under the toggle with no chip. PROD holds 0 such keys (2026-12-20 reading). What the toggle-off state does with it is OI-1.
- **Filters and counters stay in lockstep.** Both `HoldingsTable` filter sites (legacy and design mode), their counters and the `flagByRowId` memo in `HoldingsTabPanel` see the same departed rows (the shipped D-16 rule: "a filter that hides a row a counter does not count is a row that vanishes from the surface").
- **The agreement test** (`HoldingsTabPanel.exposure-agreement.test.tsx`) keeps its invariant over live rows. A departed-key fixture row is added, and it must fail first on HEAD (292-CONTEXT).

### Recorded allocations (G11) [288 §S6]

- "The heading changes from `Strategies` to `Recorded allocations`, because "strategy" now names the S2 concept (P-17: a key or a CSV strategy). Two different counts under one name would break 201's one-name rule."
- The section moves below Positions. Its `<h3>` keeps the shipped idiom, inside the strategy-row table's shipped header bar.
- "A recorded allocation to a marketplace strategy that is neither a key of the allocator nor a CSV strategy is **not** an S2 row and is not in AUM (ruled — FQ-13)."
- "The Holdings tab badge counts the S2 strategies."
  - At HEAD `holdingsCount` in `AllocationsTabs.tsx` is `props.strategies?.length`.
  - The change ships with the Capital plan, because the S2 rows are 289's per-key terminals (292-CONTEXT ruling). Until then the badge is unchanged.
- The rest of the table is shipped and unchanged: its columns, its five empty-state arms and the `Allocate…` / Edit dialog. The `Go to Strategies →` link and the `Set the mark from Strategies` text name the Strategies page, not this table, so they stay.
- The table's `ResponsiveTable label="Strategies"` is OI-3.

### Reads (stored fields) [288 §S6 Reads, USD column]

| Figure | Source |
|---|---|
| Combined card and per-key split | "`holdingsSummary` (`allocator_holdings.value_usd`, `unrealized_pnl_usd`, `holding_type`, `side`, `quantity`, `quantity_unit`, `asof`, `api_key_id`) through `exposureSnapshotFromHoldings` → `ExposureSnapshot` {`totalGrossUsd`, `totalNetUsd`, `cashUsd`, `slices`, `asof`, `oldestAsof`}. The live-key filter is **added by Phase 292 (EXPO-04)**. The per-key grouping is **added by Phase 292 (EXPO-01)**." The live-key filter runs at the source (292-CONTEXT ruling). |
| Capital column | "the per-key terminal, **added by Phase 289 (BAUM-03)**". This file calls it the per-key terminal (289 backend PR). |
| Per-key read state (`$0` / `—`) | the reader's clean-empty-poll evidence, carried to the dashboard payload as a new per-key field (292-CONTEXT ruling). The scenario mode does not get it. |
| Positions rows | "`holdingsSummary` (`symbol`, `quantity`, `quantity_unit`, `mark_price_usd`, `value_usd`, `unrealized_pnl_usd`, `entry_price`, `side`, `asof`)". Departed rows come from the separate departed-rows field (292-CONTEXT ruling). |
| Departed predicate | `MyAllocationDashboardPayload.apiKeys` `is_active`, `sync_status`, `disconnected_at` through `isLiveKey` (292-CONTEXT; [288 R6] lists all three on the payload) |
| Over-time series | `getNetExposureSeries`, `getAllocationSeries` (`src/lib/portfolio-exposure.ts`) through the shared supersession helper (292-CONTEXT) |

---

## Acceptance matrix: the S6 rows, USD view (quoted from [288 § Acceptance matrix])

The CSV columns are Phase 299's and the EUR column is Phase 296's. Their cells are left out, as § Scope map says. A bracketed note marks a cell that § Corrections to 288 or a ruling changes.

| Screen / element | 1 strategy (key) | several (keys) | USD | incomplete day | basis-change date | empty / refused |
|---|---|---|---|---|---|---|
| Holdings: combined exposure | "card over that key; heading `Exposure · OKX — Main`" [the heading comes with the Capital plan] | "card over live keys only (EXPO-04)" | "`formatUsd`" | "a price-gap row keeps the shipped `No price`" (the EUR half of this cell is 296's) | "over-time charts: `BasisChangeList` for the FX-03 cash rule only; the card is a current snapshot, so it has no marker" (the list is 296's) | "no live positions: the shipped honest-empty copy; departed rows only behind "Show revoked-key holdings"" [the toggle is the shipped `Show holdings from keys needing attention`, C-2] |
| Holdings: per-key exposure | "one row + Total row; Totals equal the row and the combined card (FQ-2)" | "`KeyExposureTable`; columns sum to the combined card (S6)" | "`formatUsd`; Capital Total = AUM" [Capital with the Capital plan] | "the affected key's Capital `—` (as S2); exposure cells keep their own price-gap rule" | "n/a: a current snapshot restates no past day" | "key read with zero positions: `$0`; key not read: `—`; Deribit key: `—` + `no positions are read for this venue yet`" [C-1: a Deribit key prints its rows; the caption is for a venue with no positions path] |
| Holdings: positions | "shipped tables; header `Positions · read {day}`" (the header is 289's G2) | "shipped per-key rows" [plus departed rows under the toggle, in no total] | "shipped formatters" [plus the quantity unit on both tables] | "shipped `No price` / `—` price-gap rows" | "n/a: current positions restate no past day" | "shipped empty copy per table; dust control hidden when n = 0" |

---

## Copywriting Contract

The S6 subset of [288 § Copywriting Contract], verbatim. Every string here exists in 288 or in shipped code. 292 adds no degrade-registry entry and no action id.

| Element | Copy |
|---------|------|
| Primary CTA | No new primary CTA in 292. The shipped `+ Allocation` (header) stays [288]. |
| Per-key table eyebrow | `Exposure by key` (rendered uppercase) [288 §S6] |
| Per-key table headers | `Key`, `Gross`, `Net`, `Long`, `Short`, `Cash`; `Capital` with the Capital plan [288 §S6 anatomy] |
| Per-key table total label | `Total` [288 §S6 anatomy] |
| Combined card heading, one strategy | `Exposure · {key label}`, for example `Exposure · OKX — Main` [288 §S6, Acceptance matrix], with the Capital plan |
| Combined card heading, otherwise | the shipped `Exposure by asset class`, unchanged |
| Key read with no positions | `$0` [288 §S6] |
| Key with no reading; key with no cash row (Cash) | `—` [288 §S6; C-3] |
| Venue with no positions path | `—` + caption `no positions are read for this venue yet` [288 §S6; C-1] |
| Capital incomplete on the latest day | Capital `—` + amber `not priced for {day}` ("as S2") [288 Acceptance matrix, §S2 States] |
| Capital rounding caption | `Rows are rounded to whole {dollars|euros}; their sum can differ from the total by at most {amount}.`, `dollars` arm [288 §S2, §S6] |
| Recorded allocations heading | `Recorded allocations` (was `Strategies`; FQ-13) [288 § Copywriting Contract, S6 Holdings heading] |
| Empty state heading (combined card) | shipped `No current positions.` |
| Empty state body (combined card) | shipped `Exposure appears once a key's latest sync reads a position.` |
| Empty state (over-time charts) | shipped `No exposure history yet.` / `No allocation history yet.` / `No non-zero-gross days in this window.` |
| Error state | 292-CONTEXT, Established Patterns: "Fail loud: a read error throws to `allocations/error.tsx`. It is never an empty card." [288 § UI Considerations]: "A holdings read failure keeps the shipped Holdings error envelope; no figure is invented." |
| Toggle label and hidden-count footer | shipped, unchanged: `Show holdings from {UNTRUSTED_KEY_SET_NOUN}`; `{n} {holding|holdings} hidden from {UNTRUSTED_KEY_SET_NOUN} · Show all` (C-2) |
| Departed-row chip | shipped `keyAttentionChipLabel`: `Key disconnected`, `Key revoked`, `Sign-in failed`; none for an inactive-only key |
| Quantity with unit | `nativeAmount` output, for example `0.05231 BTC`, `1,000.00 USDT` |
| Destructive confirmation | none in 292. The removal dialog (§S8) is 294's. |

**Copy that leaves the page in 292.** It goes RED in a test before it is removed (Rule 9) [288 § Copy that leaves the page]:
- the Holdings table heading `Strategies` (FQ-13).

Voice [288]: "declarative, sentence case, active voice, a number wherever one exists, each limitation stated with its threshold, no exclamation marks (DESIGN.md Voice, AI-Slop Ban)."

---

## Responsive and accessibility (the S6 subset of [288])

- "S2 and S6 tables sit in `ResponsiveTable` and scroll inside their own region. `#main-content` never scrolls sideways at 320px (`e2e/reflow-sweep-authed.spec.ts` covers `/allocations`; add … a one-strategy fixture and a several-strategy fixture)." The EUR state 288 also lists is 296's.
- "Table semantics: `<th scope="col">` headers. The Total row is `<tfoot>` with a `<th scope="row">Total</th>`. A `—` cell carries sr-only text naming why."
  - For a Capital `—` the reason is `not priced for {day}`.
  - For the no-positions-path cell it is `no positions are read for this venue yet`.
  - 288 gives no reason string for a no-reading `—` or a no-cash `—` (OI-4).
- `KeyExposureTable`'s `ResponsiveTable` takes a `label` that names the table (OI-3).
- The toggle stays the shipped native checkbox inside a `<label>`, so its name is its visible text.
- axe: "`/allocations` (Overview and Holdings, USD …, one and several strategies) … must report zero `wcag2a`, `wcag2aa` and `best-practice` violations." 292 covers the Holdings tab in the USD view, with one strategy and with several, with the toggle on (the default) and off, and with a departed row shown.
- Contrast [288]: "amber text `#B45309` on white is 5.05:1".

---

## Open items (still open after the 2026-12-20 rulings; not filled with new design)

The first draft's OI-5, OI-7, OI-8, OI-10 and OI-11 are resolved by the rulings and moved into the body. OI-1, OI-2, OI-4 and OI-6 are resolved in part, and only their remaining parts are listed here. The numbers are new; each row names the old item it continues. The reading in the last column is an assumption for the planner to confirm. It is not a ruling.

| # | Topic (old item) | 288 / ruling says | Gap | Reading this spec assumes until ruled |
|---|---|---|---|---|
| OI-1 | An inactive-only departed key under the toggle (old OI-1 b) | Ruling: it "renders under the toggle with no chip". | The shipped toggle hides `keyNeedsAttention` rows, and an inactive-only key does not need attention. So with the toggle off, its rows would stay visible with no chip, while they enter no total. The dust set's `trusted` test also passes such a row. PROD holds 0 such keys. | Departed rows render only when the toggle is on, so the toggle-off view never shows a departed row, chip or not. They are never dust. Confirm. |
| OI-2 | `KeyExposureTable` sort (old OI-2 c) | S2 sorts "By capital, descending. Rows with no capital figure come last, by name". 288 names no S6 sort, and its S6 example is not in capital order. | No ruling. | By key label, ascending, until the Capital plan. By the S2 rule after it, so a key sits on the same line in both tables. |
| OI-3 | `ResponsiveTable` labels (old OI-9) | silent | The strategy-row table's scroll region is `label="Strategies"`, next to the heading that becomes `Recorded allocations`. `KeyExposureTable` needs a label too. | The strategy-row table's label follows its heading (`Recorded allocations`). `KeyExposureTable`'s label is `Exposure by key`. Both reuse 288 strings. |
| OI-4 | sr-only reasons for a `—` with no 288 string (old OI-3, OI-4) | [288]: "A `—` cell carries sr-only text naming why". | There is no 288 string for a key with no reading, a key with no cash row, or (with the Capital plan) a key without a terminal and a refused or pre-289 S1. | None. The planner gets a ruling before the cells ship. No copy is invented. |
| OI-5 | The Capital cell for an incomplete key (old OI-3) | [288 Acceptance matrix]: "the affected key's Capital `—` (as S2)". | It depends on who builds the S2 incomplete row, which is 289's OI-12. | It follows whatever 289's OI-12 ruling gives S2. |
| OI-6 | Read-day notes for the departed rows shown (new, from the ruling) | silent | The shipped read-day notes date a key's old rows ("Positions from … are as last read on {day}: …"). After the source filter they are computed over the live `holdingsSummary` only, so departed rows shown under the toggle, which are old (FIND-06: August 2026), would carry no date. DESIGN.md: "a claim with no date … fails". | The notes are computed over the rows the tables show, departed rows included, so every shown row is dated. Confirm. |

---

## UI Considerations

These are the S6 rows of [288 § UI Considerations], quoted, plus 292's own rows for the toggle, the source filter and the rename. The 292 rows were written by hand in the `--auto` convention (the phase agent may not ask the founder).
- An `explicit` row states a truth a test can check.
- A `backstop` row needs a held-out or visual check.
- An `unresolved` row is an assumption the planner treats as such.

Copy lives in § Copywriting Contract and is not restated.

| Element | Consideration | Status | Truth or note |
|---|---|---|---|
| S6 Combined exposure | empty | resolved (explicit) | [288] "No live positions: the shipped honest-empty copy." An allocation whose only rows are a departed key's renders the same honest-empty card. |
| S6 Combined exposure | loading | resolved (explicit) | [288] "Server-rendered with the tab; no client loading state." |
| S6 Combined exposure | error | resolved (explicit) | [288] "A holdings read failure keeps the shipped Holdings error envelope; no figure is invented." |
| S6 Combined exposure | populated | resolved (explicit) | Live keys only, at the source. A test with a revoked key's old rows fails first on HEAD (SC-4). The card reads no departed row, with the toggle on or off. |
| S6 Combined exposure | partial | resolved (explicit) | [288] "A price-gap row keeps the shipped `No price`". The EUR half is 296's. |
| S6 Combined exposure | overflow | resolved (backstop) | [288] "The card's cells wrap on its own container width; verified in the reflow sweep." |
| S6 Combined exposure | zero-one-many | resolved (explicit) | With the Capital plan, one S2 row gives the heading `Exposure · {label}`. Before it, and with several strategies, the shipped heading stays (292-CONTEXT ruling). |
| S6 Exposure by key | empty | resolved (explicit) | [288] "Not rendered only when the allocation has no strategy (the shipped `EmptyState`)". Before the Capital plan, the table renders when the allocation has at least one live key with a reading. |
| S6 Exposure by key | loading | resolved (explicit) | [288] "Server-rendered with the tab." |
| S6 Exposure by key | error | resolved (explicit) | A key with no reading prints `—`, never `$0`. A Deribit key prints its rows (C-1). |
| S6 Exposure by key | populated | resolved (explicit) | Each exposure column sums to the card, with `—` counted as no amount. The Capital Total equals AUM once the Capital plan lands. A test pins both. |
| S6 Exposure by key | partial | resolved (explicit) | A key whose newest clean poll read no positions prints `$0`. A key with no cash row prints Cash `—` (C-3). |
| S6 Exposure by key | overflow | resolved (backstop) | [288] "Scrolls inside `ResponsiveTable`; verified at 320px." |
| S6 Exposure by key | zero-one-many | resolved | [288] "One strategy: one row + Total row equal to the row and the combined card (FQ-2). Many: one row per key and CSV strategy, plus the Total row." Sorted by key label until the Capital plan, then by the S2 rule (OI-2, phase-agent ruling 2026-12-20). |
| S6 Positions | empty | resolved (explicit) | [288] "Shipped empty copy per table; the dust control is hidden when there are no small positions". The CSV-only line is 299's. |
| S6 Positions | loading | resolved (explicit) | [288] "Server-rendered with the tab." |
| S6 Positions | error | resolved (explicit) | [288] "`HOLDINGS_ROW_CAP` and read failures keep their shipped messages." |
| S6 Positions | populated | resolved (explicit) | OKX coin-margined and BTC-native rows print Value (USD) via `formatUsd`, never a coin amount in a USD column. The inverse-swap fixture (`markPx` 100,000, 2 contracts, `ctVal` 100 USD) reads $200, not 0.002, and fails first on HEAD (292-CONTEXT, SC-2). Both tables print the quantity with its unit by `nativeAmount`. |
| S6 Positions | partial | resolved (explicit) | A NULL or unparseable `quantity_unit` prints the quantity with no unit. The conversion hover appears only on rows converted at a stored close (292-CONTEXT ruling). |
| S6 Positions | overflow | resolved (explicit) | [288] "Shipped table scroll behaviour, unchanged." |
| S6 Positions | zero-one-many | resolved (explicit) | [288] "Small positions fold behind the shipped "Show n small positions" control." |
| S6 Positions | long-text | resolved (explicit) | [288] "Shipped symbol and label wrapping, unchanged." |
| Departed rows under the toggle | populated | resolved (explicit) | With the toggle on (the shipped default), departed spot and derivative rows render with their shipped chip and enter no total, the Open Positions footer included (292-CONTEXT ruling). |
| Departed rows under the toggle | partial | resolved | Departed rows render only while the toggle shows attention rows, an inactive-only departed key included (OI-1), and the read-day notes date every row the tables show, departed rows included (OI-6). Phase-agent rulings 2026-12-20. |
| Show-revoked toggle | zero-one-many | resolved (explicit) | The label, filter and default are unchanged (C-2). The footer renders only when `hiddenCount > 0`. The filter sites, their counters and `flagByRowId` move in lockstep (shipped D-16 rule). |
| Source filter | populated | resolved (explicit) | `holdingsSummary` holds no departed row. `holdingsFingerprintRows` still holds every key's tokens, and the fingerprint parity tests stay green and unchanged (292-CONTEXT ruling). |
| Over-time charts | populated | resolved (explicit) | A departed key's rows leave both series on every day (292-CONTEXT). A test with a revoked key's old rows fails first on HEAD for the chart half of SC-4. |
| Over-time charts | empty | resolved (explicit) | The shipped honest-empty cards, with no new copy. |
| Recorded allocations | populated | resolved (explicit) | The heading reads `Recorded allocations`, and the section renders below Positions. A test goes RED on the `Strategies` heading before it is removed. |
| Holdings tab badge | populated | resolved (explicit) | With the Capital plan, the badge counts the S2 strategies (G11). Until then it is unchanged (292-CONTEXT ruling). |

---

## Registry Safety

| Registry | Blocks Used | Safety Gate |
|----------|-------------|-------------|
| shadcn official | none (shadcn is not initialized; Tool: none) | not applicable |
| third-party | none declared | not applicable |

No package is added, and no banned package is touched.

---

## Checker Sign-Off

- [ ] Dimension 1 Copywriting: PASS
- [ ] Dimension 2 Visuals: PASS
- [ ] Dimension 3 Color: PASS
- [ ] Dimension 4 Typography: PASS
- [ ] Dimension 5 Spacing: PASS
- [ ] Dimension 6 Registry Safety: PASS
- [ ] Dimension 7 Inventory Provenance: PASS

**Approval:** pending
