---
phase: "289"
slug: "bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap"
status: approved
reviewed_at: 2026-12-20
shadcn_initialized: false
preset: none
created: "2026-12-20"
---

# Phase 289 — UI Design Contract

> A **scoped derivative** of the approved 288 UI-SPEC. It is not a new design. gsd-ui-researcher wrote it and gsd-ui-checker verifies it.
>
> **Parent contract.** `288-UI-SPEC.md`, approved by the founder on 2026-12-20, verbatim "Design approved". The approved copy lives on branch `phase-288-bookdesign` until 288's PR lands. The ROADMAP says the screen phases "build to this spec, and their own UI design step starts from it instead of designing again."
>
> **Precedence.**
> - Where this file and 288 differ, 288 wins, and the difference is a defect in this file.
> - Every copy string, token, size, state and read below is quoted verbatim from 288, with its 288 section in brackets, for example [288 §S2].
> - Where 288 is silent or contradicts itself on something 289 needs, the point is listed in § Open items. It is not filled with new design.
>
> **What 289 builds** (289-CONTEXT, "Binding sources"): 288 §S1 (USD view only), §S2 (the columns and states 289 can fill), §S3 (the reasons whose sources exist after 289), §S9, and § Superseded rows G1, G2, G4 and G5. It also binds 288's § Corrections R1, R2, R3, R6 and R7. R5 and R10 are pulled in because §S1 and §S3 need them.
>
> **Data.** The 289 backend PR adds a per-key terminal list to the compose payload (`allocator_equity_derived`, kind `equity_curve`). For each key it carries the USD level on the curve's last day, the priced-through date, and the AUM basis token (account equity or wallet-only) with its day. The terminals sum to the curve's last point. Field names are not fixed yet. This file calls the list "the per-key terminal (289 backend PR)", and the planner names the fields once in the plan.
>
> **155.2 freeze (P-12, widened 2026-12-20).** The UI PR moves displayed MT5 figures: the AUM headline of an allocation holding MT5 keys, and the MT5 key-list balance. It is opened, kept green, and held unmerged until 155.2 passes. This does not change the design.
>
> **DESIGN.md** was read in this worktree for Typography, Color and its semantic gates, and Spacing. The hexes (#1B6B5A, #F8F9FA, #FFFFFF, #DC2626, #B45309) and the type steps used below (24, 14, 12 and 10px) match 288's.
>
> **Researched at** `3d2b3f626` (branch `phase-289-bookaum`) on 2026-12-20. That commit descends from 288's research base `cb1825722`. The symbols 288 cites for these sections were re-found by grep at `3d2b3f626`: `bookEquityUsd`, `balanceSegment`, `derivedCurveComputedAt`, `DUST_RULE_CAPTION`, the `AddAllocationFlow` share line, the `GlancePanel` Holdings group, the `aum` glossary entry, and `departedHistoryInclusion`. Cite code by symbol, because line numbers drift.

---

## Scope map: 288 element → 289

| 288 element | Built in 289 | Later (owner, from 288's own text or the ROADMAP) |
|---|---|---|
| §S0 USD / EUR toggle | no | 296 (FX-08) |
| §S1 AUM headline | the USD figure, the stamp, the strategy line, the refused, pre-289 and no-key states, the `Term` eyebrow | the incomplete-day amber line: 291 (FX-06; 288 §S1 Reads: "added by Phase 291 (FX-06)"; ROADMAP 291: "The AUM headline says so when the latest day is affected"). EUR: 296. CSV states: 299. Pending recompute: 294. |
| §S2 AUM by strategy | the Strategy, Capital, Share of AUM, Return YTD and Priced through columns for key rows, the Total row (Capital and Share), the rounding caption, the key-incomplete row, the wallet-only caption | Contribution YTD: 293 (PERF-01, SC-1). CSV rows: 299 (CSV-01). Native amount and rate in the caption: 291 (FX-02). `counted in USD from {date}`: 296 (FX-07). EUR: 296. |
| §S3 Not in AUM | the reasons listed in §S3 below | `.deleted`: 294 (KEY-02). `.same-account`: 295 (KEY-04). The `deleted` arm of each `{disconnected|deleted}` template: 294. |
| §S4 to §S8 | no | 293, 296, 292, 293, 294 |
| §S9 key row | the balance segment and the basis line for USD-family, BTC-denominated, wallet-only, departed and never-read keys | the EUR rows: 290 and 291 (the carry limit and the ECB fixing) |
| G1, G2, G4, G5 | yes | — |
| G3, G6 | no | 293 (PERF-01) |
| G7 | assumed in 289; see OI-2 | — |
| G8 | no | 291 (the S1 incomplete line) |
| G9, G12 | no | 294 |
| G10 | no | 288's own PR |
| G11 | no | owner not named by 288 (it sits in §S6, Holdings, which 289 does not build) |

---

## Corrections from 288 that bind 289 (quoted)

| # | 288 text (verbatim, consequence column) | What it means for 289 |
|---|---|---|
| R1 | "The breakdown's per-key capital is **added by Phase 289 (BAUM-03)** to the compose payload. No UI may sum `key_inputs` rows itself, because the compose asserts the sum before it writes the curve." | S2 Capital and S9 Balance read the per-key terminal (289 backend PR). The UI never adds `key_inputs:<id>` `anchor_usd` values. Reading a `key_inputs` row's `anchor_null_reason` for an S3 reason is a read, not a sum. Measured at `3d2b3f626`: no dashboard reader in `src/lib/queries.ts` carries `anchor_null_reason`; `departed-history.ts` reads it for departed keys only. So S3's anchor reasons need a payload read, like the R6 widening. |
| R2 | "The as-of reads `derivedCurveComputedAt`, never `inputs.composed_at` and never `last_sync_at`." | The S1 `computed` half. |
| R3 | "Per-key priced-through for every key is **added by Phase 289 (BAUM-01 SC-1)**." | The S2 Priced through column. Its definition is OI-3. |
| R5 | "The allocation AUM is the opposite concept, a capital figure measured from the venues. It gets its own `TermContext` value, `allocation`, with its own definition (§Copywriting). Its label stays "AUM": one printed label, two contexts, as `TermContext` is designed for." | Measured at `3d2b3f626`: `TermContext = "discovery" \| "last12m"`, and `aum.contexts` holds `discovery` only. 289 adds the `allocation` value and its definition, because S1's eyebrow needs them. |
| R6 | "A My allocation surface that needs one of them, such as the S3 history reason or the S2 unit, widens the payload in the phase that builds it (289, 294)." | 289 widens `MyAllocationDashboardPayload.apiKeys` with `history_inclusion` (for the S3 history reasons) and `account_currency` (for the S2 unit). See OI-9 for the S2 unit. |
| R7 | "Each one is re-pointed in § Superseded and re-pointed rows. None of them may keep reading the holdings sum as capital (289 goal, EXPO-02)." | G1, G2, G4 and G5 below. Measured at `3d2b3f626`: `bookEquityUsd` has three call sites, which feed the four surfaces. `GlancePanel.tsx` feeds the glance cell. `HoldingsTabPanel.tsx` feeds the Positions header and the `isDust` denominator. `AllocationsTabs.tsx` passes it as the `bookEquityUsd` prop of `AddAllocationFlow` (the share line). |
| R10 | "S3 names a dust key with its threshold, which is read from that constant and never typed into copy." | The S3 `.dust` line reads `USD_FLOORS.dust_nav`, a Python constant. The TS reader needs a value pinned to that constant. How it is pinned is the planner's call. |

---

## Founder rulings that bind 289 (quoted from 288 § Founder rulings, 2026-12-20)

| Id | Founder's answer (verbatim) | Binds 289 as |
|---|---|---|
| FQ-1 | "Top of Overview (Recommended)" | `AumRow` is the first row inside the Overview's `GlancePanel` and replaces "Allocation equity" [288 §S1 Place]. The amber incomplete line it also rules is built by 291 (Scope map). |
| FQ-2 | "Same tables, one row" | A one-strategy allocation gets the S2 table with one row plus the Total row. The row's Capital equals the Total capital, which equals S1, and its Share of AUM is `100.0%`. The rounding caption never renders for one row [288 §S2 Place]. |
| FQ-8 | "In this spec (Recommended)" | §S9 is part of the contract 289 builds to. |
| FQ-15 | "Use the new labels (Recommended)" | **Not 289. It belongs to 294.** 288 places the rename inside §S8.1, the removal dialog: "**The key row's own button** on Profile → Exchanges, which opens this dialog, is renamed from `Disconnect` to `Disconnect key`". §S8 covers KEY-01..KEY-03, which ROADMAP Phase 294 owns ("the delete dialog"). §S9's text never mentions the button. So 289's S9 work leaves the key row's button label as shipped. |

G3 ("1 decimal, match factsheet") does not bind 289's glance. It does bear on the S2 Total row's Return YTD (OI-5).

---

## Design System

| Property | Value |
|----------|-------|
| Tool | none. There is no `components.json` (measured at `3d2b3f626`). As in [288 § Design System]: "The project uses hand-authored primitives under `src/components/ui/`, with `DESIGN.md` as its design system. shadcn gate: not applicable." |
| Preset | not applicable |
| Component library | Project-authored primitives [288] |
| Icon library | none. Inline SVG only. Permitted glyphs `— · × ✓ ⚠`, each only beside text [288]. 289 uses `—` and `·`. The `⚠` belongs to the S1 incomplete line, which is 291. |
| Font | Instrument Serif (page title only), DM Sans (prose), Geist Mono (`.font-metric` / `font-mono` tabular-nums: figures and uppercase eyebrows). No new font [288]. |

No new package is added (289-CONTEXT).

---

## Component Inventory

Enumerated by `ls src/components/ui/*.tsx | grep -v '\.test\.tsx$' | wc -l` — 25 components — src/components/ui@3d2b3f626 (a project-authored directory, not an installed package, so the version slot is the HEAD it was read at) — 2026-12-20.

The tool lookup does not apply (Tool: none), so the filesystem count is the only source. The 25 files are: Badge, Button, Card, CardShell, CollapsibleSection, Disclaimer, EmptyStateCard, Field, InfoBanner, Input, LiveRegion, Modal, NowrapWords, PrintButton, ScopedBanner, Select, Skeleton, Table, Tabs, Term, Textarea, TimeframeSelector, Tooltip, VerifiedBadge, WarningBanner. The count matches 288's, taken at `cb1825722`.

This list is **non-exhaustive**: it names the known-good parts 289's screens need. Look for an existing part before you write a new one.

| Component | Import path | Use in 289 (from 288 § Component Inventory) |
|-----------|-------------|------------------|
| `GlancePanel` (its `Cell` / `Group` idiom) | `src/app/(dashboard)/allocations/components/GlancePanel.tsx` | The S1 AUM row, and the `Strategies` cell that replaces "Allocation equity" (G1) |
| `MissingDataMessage` | `…/allocations/components/MissingDataMessage.tsx` | Unchanged. It stays directly under the glance, and S2 sits below it. |
| `DegradeLine` + `degradeSegments` | `src/components/degrade/DegradeLine.tsx`, `src/lib/degrade-warnings.ts` | Every new S3 sentence and the S2 incomplete and wallet-only captions. "The copy lives in the registry, never inline (199 D-04)." |
| `ResponsiveTable` | `src/components/ResponsiveTable` | The S2 table |
| `Term` | `@/components/ui/Term` | The S1 `AUM` label (`aum` term, new `allocation` context) |
| Formatters `formatUsd`, `formatPercent`, `formatDay`, `formatDayTime`, `formatCloseDay` | `src/lib/dollar-validation.ts`, `src/lib/utils.ts`, `src/lib/factsheet/returns-unit.ts` | The only formatters. 289 adds no formatter; the euro twins are 296. |

**New components in 289** (anatomy quoted from 288):

| New component | Anatomy [288] | Where |
|---|---|---|
| `AumRow` | "The first row inside `GlancePanel`: the eyebrow `AUM` (Term), the figure, the stamp line, the strategy line and at most one amber incomplete line". 289 builds it without the amber line (291). | S1 |
| `StrategyBreakdownTable` | "A data panel with a header row, one row per strategy, a Total row and the rounding caption" | S2 |
| `NotInAumList` | "A section with the mono eyebrow `NOT IN AUM` and one `DegradeLine` `<p>` per key" | S3 |

---

## Spacing Scale

Declared values (DESIGN.md 4px base; the subset of [288 § Spacing Scale] that 289 uses):

| Token | Value | Usage in 289 [288] |
|-------|-------|-------|
| xs | 4px | "Figure to its sub-line; chip inner gap; caption under a table cell value" |
| sm | 8px | "eyebrow to first line in S3" |
| md | 16px | "Panel cell horizontal padding (`px-4`); gap between a table and its caption" |
| lg | 24px | "the S2-to-S3 gap" |
| xl | 32px | "Gap between Overview sections" (`mt-8`, the shipped rhythm) |
| 2xl | 48px | Not used |
| 3xl | 64px | Not used |

Exceptions [288]:
- 12px (`py-3`): "the shipped `GlancePanel` cell vertical padding. It is reused by `AumRow`, `StrategyBreakdownTable` … header cells."
- 44px minimum height for every tappable row and control. In 289 that means the S2 table rows (DESIGN.md table-row height and touch target).
- `--space-grid-gap` (10px) is not used.

---

## Typography

New elements use exactly four sizes and two weights [288 § Typography]:

| Role | Size | Weight | Line height | Where in 289 |
|------|------|--------|-------------|-------|
| Micro eyebrow | 10px (`text-micro`, Geist Mono, uppercase, `tracking-[0.18em]`; `tracking-[0.14em]` in the dense table headers) | 600 | 1.4 | `AUM`, `NOT IN AUM`, the S2 column headers, the S1 stamp line |
| Caption | 12px (`text-caption`, DM Sans; Geist Mono for a figure inside it) | 400 | 1.5 | Secondary row lines (venue, unit, `feeds {strategy name}`), the S1 strategy line, the rounding caption, the `from {day}` caption, and the S9 basis line ("Basis line (12px, new)") |
| Body | 14px (`text-sm` / `text-body` min, DM Sans; table figures in Geist Mono tabular-nums) | 400 for prose and figures, 600 for key labels and the Total row label | 1.5 | S2 cells, S3 lines |
| Headline figure | 24px max (`text-h2`, fluid 20→24, Geist Mono tabular-nums via `.font-metric`) | 600 | 1.2 | The AUM figure only |

Shipped exceptions, kept byte for byte [288]:
- "The glance `Cell` values keep `font-mono text-lg font-medium` (18px, 500)." This covers the new `Strategies` cell (G1).
- Section headings use the shipped idiom `text-sm font-semibold uppercase tracking-wider text-text-primary`, and `AUM by strategy` is an `<h2>` on Overview.
- The S9 balance segment keeps the shipped micro caption line ("Balance segment (micro caption line, as shipped)").

---

## Color

| Role | Value | Usage |
|------|-------|-------|
| Dominant (60%) | #F8F9FA (`bg-page`) | Page background [288] |
| Secondary (30%) | #FFFFFF (`bg-surface`) | The glance panel and the S2 table [288] |
| Accent (10%) | #1B6B5A (`accent`) | Only the elements listed below |
| Destructive | #DC2626 (`negative`) | 289 has no destructive action. The `Delete key` button 288 assigns to this colour is 294's. In 289, `negative` appears only as the tone of a finite negative Return YTD under the gate below. |

Accent reserved for (the subset of [288 § Color] that 289's screens carry):
1. The header `+ Allocation` button (existing).
2. The active tab's underline and text (existing).
3. Inline links: "Exchanges page" inside S3 degrade lines.
4. Focus rings (`outline-accent`, full opacity).

Not accent: the AUM figure (`text-text-primary`), and share figures [288].

Semantic gates [288, binding]:
- "A `—` cell is colourless. A withheld figure is a `—` with no tone."
- "A signed return or contribution takes `text-positive` or `text-negative` from its **rounded** value. A value that rounds to zero is neutral. Capital, share of AUM … carry no tone."
- **Amber** (`text-warning` #B45309) in 289 is used for two 288-listed readings only: the S2 `not priced for {day}` caption (gate a), and the wallet-only AUM basis caption in S2 and S9 (gate c). "All three are recoverable states."
- **Muted** (`text-text-secondary` for sentences, `text-text-muted` for stamps): the S3 list, the S1 stamp and the strategy line, and the S9 account-equity basis line ("the same muted line").
- "**Red** is never used for absence, a zero, an exclusion, a refusal or an incomplete day."

---

## Words and number formats (USD view only) [288 § Words, labels and number formats]

- "allocation" ("your allocation") replaces book and portfolio in every user-visible string (R8).
- A row in S2 is a "strategy" (P-17). In 289 every row is one connected key, because CSV rows arrive in 299. A key is named by the key-label rule `{Exchange} — {nickname}` (`apiKeyLabelById`, `src/lib/api-key-label.ts`).
- "capital" is a key's part of AUM. "exposure" is never used for capital.
- Dates: `formatDay` (`Mar 15, 2027`) and `formatDayTime` (`Mar 16, 2027, 01:52 UTC`). All dates are UTC. No yearless forms.
- Money: whole dollars (`$1,250,000`) via `formatUsd`. Null is `—`.
- Percentages: "1 decimal, signed for returns and contributions (`+8.0%`, `+3.2 pts`). Shares of AUM are unsigned (`40.0%`)."

**The `aum` term, new `allocation` context** (added to `GLOSSARY.aum.contexts`; `TermContext` gains `"allocation"`), verbatim [288]:
> AUM: the capital in your allocation's accounts, in the currency shown. Each account counts its balance plus open profit and loss once. The notional of a derivative position is exposure, not capital, and never counts.

---

## S1 — The AUM headline (BAUM-01, P-3, EXPO-02) [288 §S1]

**Place (ruled — FQ-1).** `AumRow` is the first row inside the Overview's `GlancePanel` ("Allocation at a glance"), above the Return, Risk and Holdings groups, separated from them by an interior hairline. "The Holdings group loses its "Allocation equity" cell and gains a `Strategies` cell: the number of S2 rows" (G1).

**Anatomy** (the USD subset):
- Eyebrow: `AUM` through `Term k="aum" context="allocation"`, micro mono.
- Figure: 24px headline, `text-text-primary`, no tone. "`aria-describedby` points at the stamp line."
- Stamp line (micro mono, muted, right of the eyebrow; "it wraps below the figure under `@lg` of the panel"):
  - `As of {formatDay(last curve day)}` — the valuation day;
  - `computed {formatDayTime(computed_at)}`.
  - "Each half renders only when its value exists. Neither is ever taken from a client clock or from `last_sync_at` (289 SC-1, PERF-03)."
- Strategy line (caption, `text-text-secondary`):
  - several: `{n} strategies · {m} counted in AUM`; when `m = n` it reads `{n} strategies`;
  - one: `{label} is the only strategy in your allocation.`
- The incomplete line is not built in 289. It is 291's, with G8. Until then the shipped `allocation.unpriced-dated` note keeps rendering where it renders today (OI-2).

**Reads** [288 §S1 Reads, USD column]:

| Figure | Stored field |
|---|---|
| AUM | "the last element of `allocator_equity_derived.payload.curve` (kind `equity_curve`): `equity_usd`, read as `equityDailyPoints.at(-1).value`. That value exists only when `is_trustworthy === true` and `version === 2` (`extractTrustworthyDerivedSeries`). It is **never** `bookEquityUsd` and never a holdings or exposure sum (EXPO-02)." |
| As of | `payload.curve[last].date` |
| Computed | `allocator_equity_derived.computed_at` → `derivedCurveComputedAt` (R2) |
| `{n}` / `{m}` | [288]: "the S2 rows (the per-key terminals **added by Phase 289 (BAUM-03)**, plus the CSV rows **added by Phase 299 (CSV-01)**); `m` counts the rows with a finite capital". In 289 there are no CSV rows (OI-11). Whether a key-incomplete row is among them depends on OI-12; this is derived, not 288's text. |

**States** (the 289 subset of [288 §S1 States]):

| State | Reading |
|---|---|
| Several strategies | figure, stamp, `{n} strategies · {m} counted in AUM` |
| One key | figure, stamp, `OKX — Main is the only strategy in your allocation.` (the template `{label} is the only strategy in your allocation.`) |
| History rebuilding or curve untrustworthy | figure `—`. Caption: `AUM appears with your allocation's history. See the note below.` "The note is the shipped `MissingDataMessage`. Never the holdings sum." |
| Per-key terminals absent (a payload written before 289) | "the figure still prints (the curve exists). The strategy line reads `The breakdown by strategy appears after the next daily recompute.`" |
| No eligible key | "the shipped `EmptyState` replaces the whole glance, as today. There is no AUM row." |

Not in 289: the latest-day incomplete line (291), the EUR states (296), the CSV states (299) and the pending recompute (294).

---

## S2 — AUM by strategy (BAUM-03, EXPO-02) [288 §S2]

**Place.** "A section directly below `MissingDataMessage`, heading `AUM by strategy` (`<h2>`). It renders for every allocation that has at least one strategy."

**One strategy (ruled — FQ-2).** "the table renders with that strategy's one row and the Total row. The row's Capital equals the Total capital, which equals S1. Its Share of AUM is `100.0%`." "The S1 strategy line still names it." "The rounding caption never renders for one row, because one rounded row always equals the rounded total."

**Columns in 289:** Strategy, Capital, Share of AUM, Return YTD, Priced through. The Contribution YTD column is 293, and how it reads before 293 is OI-4.

- **Strategy cell** [288]:
  - Line 1: the key label, 14px 600.
  - Line 2 (caption, muted): venue · account unit, then `feeds {strategy name}` for a key linked to a strategy. A nameless composite row prints `feeds a composite strategy`. "the native capital and its rate for a non-USD key" is 291 (FX-02). Where the unit comes from is OI-9.
  - "A key whose AUM basis is wallet-only (BAUM-05) adds an amber caption line: `Counted as wallet balance only: open profit and loss could not be read on {day}.`" `{day}` is the day the basis token carries (the per-key terminal (289 backend PR)).
- **Capital.** "The key's or strategy's part of AUM, mono 14px." It reads the per-key terminal (289 backend PR).
- **Share of AUM.** "Capital ÷ AUM, unsigned, 1dp. `—` when capital is `—`." It is "computed in the UI from the two stored figures (one formatter)".
- **Return YTD.** "The strategy's own time-weighted return from Jan 1 of the current UTC year, or from its first day if that is later. In that case the caption under the figure reads `from {formatDay(first day)}`." Source: "`csv_daily_returns.daily_return` by `api_key_id` and `allocator_id` (`perKeyReturnsByApiKeyId`)".
- **Priced through.** "The last day the strategy has a value in the composed series." It reads the per-key priced-through date (289 backend PR, R3). Resolved (OI-3): 288's definition is the field; the reading day is a second field.

**Total row** (600 weight label) [288]:
- Label: `Total · {m} of {n} strategies have a capital figure`; plain `Total` when `m = n`.
- Capital: "the **S1 figure itself**, never the sum of the printed rows."
- Share: `100.0%`.
- Return YTD: "the allocation's YTD TWR". The interim source before 293 is OI-5.
- Contribution: 293 (OI-4).

**Rounding caption** (caption, muted, under the table). "It renders only when the printed rows do not add up to the printed total". The template is `Rows are rounded to whole {dollars|euros}; their sum can differ from the total by at most {currency}{⌈rows ÷ 2⌉}.`, and 289 uses the `dollars` arm. "The unrounded rows sum exactly to AUM (289 asserts it before the write)."

**Sort.** "By capital, descending. Rows with no capital figure come last, by name."

**States** (the 289 subset of [288 §S2 States]):

| State | Reading |
|---|---|
| A key incomplete on the latest day | "Capital `—`. Amber caption: `not priced for {day}`. The key stays in the table, never in S3. The Total label counts it as not having a capital figure that day." Whether this state is built in 289 is OI-12. 288 names no source for it in §S2. 289-CONTEXT says such a key "is not a terminal" and "keeps its existing named list, which the UI already reads (§S2 incomplete row, §S3)". |
| A key with no holdings rows (e.g. a Deribit key, P-13) | "an ordinary row from its terminal. Nothing in S2 reads holdings." |
| Wallet-only basis | the row prints normally, plus the amber wallet-only caption above |
| A figure withheld by the KPI gate | "Return YTD is not annualized, so it is never withheld by the record-length gate." |
| AUM refused (S1 `—`) | "the table is not rendered. S1's caption points at the note." |
| Terminals absent (pre-289 payload) | "the table is not rendered. S1 carries the "appears after the next daily recompute" line. Never a holdings-based substitute." |

Not in 289: the CSV states (299) and the EUR states (296).

---

## S3 — Not in AUM (BAUM-03) [288 §S3]

**Place.** "Directly under S2 (or under the glance when S2 is not rendered), always expanded". The S2-to-S3 gap is 24px.
- "Eyebrow `NOT IN AUM` (micro mono, muted), then one `<p>` per key: `text-sm text-text-secondary`, left-aligned, `max-w-prose`, no fill."
- "The key label is semibold `text-text-primary` (the `DegradeLine` label segment)."
- "Not `role="status"`: the list is static at first render."
- "Order: by key label, ascending."
- "When the list is empty it does not render: no eyebrow and no empty shell."

**Reasons built in 289.** Each line is a degrade-registry entry. The sources are quoted from [288 §S3].

| Reason | Source (stored field) [288] | Entry | Text [288 § Copywriting Contract] |
|---|---|---|---|
| Disconnected, history counted | `api_keys.disconnected_at`; the decision from `departedHistoryInclusion` (`src/lib/departed-history.ts`) | `allocation.not-in-aum.disconnected` | `{label}: disconnected {day}. Its history through that day stays in your allocation's performance. ` + A-RECONNECT-TO-COUNT |
| Departed, history excluded: unknown identity | `api_keys.history_inclusion` with the decision reason `account_unknown` (the payload carries `history_inclusion`, R6) | `allocation.not-in-aum.history-unknown` | `{label}: {disconnected|deleted} {day}. Its history is not included, because we cannot tell whether it read the same exchange account as a key you still have connected. ` + A-INCLUDE-IF-DIFFERENT |
| Departed, history excluded by the owner | decision reason `owner_excluded` | `allocation.not-in-aum.history-owner-excluded` | `{label}: {disconnected|deleted} {day}. You excluded its history. ` + A-INCLUDE-HISTORY |
| Departed, same account read by another key | decision reasons `same_account_as_connected_key`, `same_account_as_later_key` and `same_account_as_earlier_key` | `allocation.not-in-aum.history-same-account` | `{label}: {disconnected|deleted} {day}. Its history is not included over the days another key read the same exchange account. ` + shipped A-CHECK-IT |
| Key revoked | `api_keys.sync_status = 'revoked'` | `allocation.not-in-aum.revoked` | `{label}: the exchange no longer accepts this key, so its capital is not counted. ` + shipped A-READD-KEY |
| Sign-in failed | `api_keys.sync_status = 'sign_in_failed'` | `allocation.not-in-aum.sign-in-failed` | `{label}: the exchange refused its credentials, so its capital is not counted. ` + shipped A-UPDATE-CREDENTIALS |
| Dust | `key_inputs` `anchor_null_reason = 'dust'`; the threshold `USD_FLOORS.dust_nav` (R10) | `allocation.not-in-aum.dust` | `{label}: holds {formatUsd(USD_FLOORS.dust_nav)} or less, so it is left out as dust. ` + shipped A-CHECK-IT |
| No capital | `anchor_null_reason = 'nonpositive'`, or `payload.no_capital_exited_keys[]` {`reason`, `day`} | `allocation.not-in-aum.no-capital` | `{label}: no capital since {day}: the account's equity is zero or below. ` + shipped A-CHECK-IT |
| A unit that cannot be priced | `anchor_null_reason = 'native_unit'` | `allocation.not-in-aum.unit` | `{label}: its account is in {unit}, which we cannot price in USD. ` + shipped A-CONTACT-CHECK |
| Nothing could be priced at all | `anchor_null_reason = 'native_unpriced'`; `unpriced_native_keys[]` with `reason: 'day_unknown'` | shipped `allocation.unpriced-whole`, moved here | shipped, verbatim |
| Balance read failed | `anchor_null_reason = 'balance_error'` | `allocation.not-in-aum.balance-failed` | `{label}: its latest balance read failed, so its capital is not known. ` + shipped A-WAIT-SYNC |
| Capital not computable | `anchor_null_reason` in {`nonfinite`, `flow_drop`} | `allocation.not-in-aum.not-computable` | `{label}: its capital could not be computed from its latest read. ` + shipped A-CONTACT-CHECK |
| Failing key exited | `payload.failing_key_exits[]` {`reason`, `day`} (`failingKeyExits`) | shipped `allocation.failing-key-sync-failing`, `-read-incomplete` and `-undated`, "moved here from `FailingKeyExitNote` (one fact, one sentence)" | shipped, verbatim |

Notes:
- In 289 only the `disconnected` arm of each `{disconnected|deleted}` template is reachable. The template is kept whole, and the `deleted` arm is 294's (KEY-02).
- The `.unit` row: 288 defines it as "after 291: any unit other than USD-family, BTC and EUR". Measured at `3d2b3f626`: the MT5 key-mode derive in `analytics-service/services/job_worker.py` (`_native_unit_key_skip`) persists `anchor_null_reason: "native_unit"` for an account whose unit it cannot price, and its comment names "EUR, ETH". So in 289 a EUR-denominated key also takes this reason. The template is parametric, so the line reads correctly for EUR.
- Moving `allocation.unpriced-whole` and the three failing-key entries into S3 is the G7 move. G7 is not in the coordinator's G-list (OI-2).
- "Not on this list" [288]: "A key that is incomplete on the latest day stays in S2. Neither line carries an amount, except the dust threshold, which is stated in USD in both views because the rule is a USD rule."

**Later, not in 289:** `allocation.not-in-aum.deleted` (294, KEY-02) and `allocation.not-in-aum.same-account` (295, KEY-04).

**New action ids used in 289** [288 § New action ids], verbatim:

| Id | Sentence | Link |
|---|---|---|
| `A-RECONNECT-TO-COUNT` | `Reconnect it on the Exchanges page to count it again.` | exchanges, phrase `Exchanges page` |
| `A-INCLUDE-IF-DIFFERENT` | `Include its history on the Exchanges page if it was a different account.` | exchanges, phrase `Exchanges page` |
| `A-INCLUDE-HISTORY` | `Include its history again on the Exchanges page.` | exchanges, phrase `Exchanges page` |

The shipped action ids A-CHECK-IT, A-READD-KEY, A-UPDATE-CREDENTIALS, A-CONTACT-CHECK and A-WAIT-SYNC were measured present in `src/lib/degrade-warnings.ts` at `3d2b3f626`.

---

## S9 — Profile → Exchanges key row (BAUM-04, BAUM-05; ruled — FQ-8) [288 §S9]

"The balance segment of `balanceSegment()` reads the same per-key terminal as S2, so a key's balance agrees with its contribution (BAUM-04)." It reads the per-key terminal (289 backend PR). At `3d2b3f626`, `balanceSegment` (`src/components/exchanges/AllocatorExchangeManager.tsx`) reads `api_keys.account_balance_usdt`, `account_balance_native`, `account_balance_usdt_close_date` and `account_currency`.

Before the BAUM-04 plan is written, ROADMAP 289 SC-4 and 289-CONTEXT require a PROD re-measure of the MT5 keys whose key-list balance disagrees with the allocation, through the Supabase MCP, with the marker query run first.

| Key | Balance segment (micro caption line, as shipped) [288] | Basis line (12px, new) [288] |
|---|---|---|
| USD-family | ` · Balance $500,000 · as of Mar 15, 2027` | `Counted in AUM as account equity: balance plus open profit and loss.` (muted) |
| BTC-denominated | ` · Balance 0.5000 BTC · ≈ $50,000 at Mar 15, 2027 close` (shipped form) | the same muted line |
| Wallet-only basis (the unrealised-PnL read failed, BAUM-05) | ` · Balance $480,000 · as of Mar 15, 2027` | amber: `Counted in AUM as wallet balance only: open profit and loss could not be read on Mar 15, 2027.` |
| Departed | "no balance (shipped rule: nothing dates a departed key's last good read)" | none |
| Never read | ` · Balance —` | none |

- "The shipped "Balance shown on {label}" rule for one account read through several keys stays."
- "The row does **not** follow the My allocation toggle."
- The key row's own button label is not changed in 289. The FQ-15 rename to `Disconnect key` is 294's (see § Founder rulings that bind 289).
- Later: the EUR-denominated rows and the "EUR, no fixing within the carry limit" row, which need 290's carry limit and 291's conversion. The `Deleted` state belongs to 294.
- Which date `as of {day}` prints, and what a key with no terminal shows, are OI-6 and OI-7.

---

## Superseded and re-pointed rows built in 289 [288 § Superseded and re-pointed rows]

| # | Earlier contract or code | Now [288, verbatim] | 289 note |
|---|---|---|---|
| G1 | "198: glance Holdings group, cell `Book equity` (shipped label `Allocation equity`) = `bookEquityUsd`" | "removed. AUM is the S1 row (curve last point). A `Strategies` count cell takes its place." | The `Strategies` cell keeps the shipped `Cell` style. Two side effects 288 does not cover: OI-1 and OI-8. |
| G2 | "198: Positions header `Book equity {formatUsd} · read {day}` (shipped `Allocation equity …`)" | "`Positions · read {day}`" | 288 §S6 writes the day as `formatDay(read day)`. HEAD prints it with `formatCloseDay(readDay)` in `HoldingsTabPanel.tsx`. The planner confirms the two print the same string, or follows 288's `formatDay`. When no read day exists, the shipped conditional prints no read-day half (measured at HEAD; this is not new design). |
| G4 | "`DUST_RULE_CAPTION`: `… under 0.1% of allocation equity.`" | "`Small positions are under $50 or under 0.1% of AUM.` (denominator: AUM in USD)" | [288 §S6]: "When AUM is `—`, only the $50 test applies (the shipped fallback)." |
| G5 | "`AddAllocationFlow` share line `≈ {p}% of your allocation equity ({X}).`" | "`≈ {p}% of your AUM ({AUM in USD}).` Not rendered when AUM is `—`." | AUM in USD is the S1 figure, formatted with `formatUsd`. |

**Copy that leaves the page in 289.** Each line goes RED in a test before it is removed (Rule 9) [288 § Copy that leaves the page]:
- the glance cell label `Allocation equity` and the Positions header's `Allocation equity {…}`;
- `of your allocation equity` (share line);
- `under 0.1% of allocation equity` (dust caption).

---

## Copywriting Contract

The 289 subset of [288 § Copywriting Contract], verbatim. "Every degrade sentence goes through the registry (`src/lib/degrade-warnings.ts`) and renders through `DegradeLine`."

| Element | Copy |
|---------|------|
| Primary CTA | No new primary CTA in 289. The shipped `+ Allocation` (header) stays [288]. |
| S1 eyebrow and term | `AUM`; `aum` term, `allocation` context: `The capital in your allocation's accounts, in the currency shown. Each account counts its balance plus open profit and loss once. The notional of a derivative position is exposure, not capital, and never counts.` |
| S1 stamp | `As of {day} · computed {day, HH:MM UTC}` |
| S1 strategy line | `{n} strategies · {m} counted in AUM` / `{n} strategies` / `{label} is the only strategy in your allocation.` |
| Empty state heading (S1 refused) | `—` + `AUM appears with your allocation's history. See the note below.` |
| Empty state body (no eligible key) | the shipped `EmptyState`, unchanged [288 §S1 States] |
| S1 pre-289 | `The breakdown by strategy appears after the next daily recompute.` |
| Error state (AUM refused) | `AUM appears with your allocation's history. See the note below.`, which points at the shipped `MissingDataMessage` |
| Error state (a key's balance read failed, S3) | `{label}: its latest balance read failed, so its capital is not known. ` + shipped A-WAIT-SYNC |
| Error state (a key incomplete on the latest day, S2 row, if built in 289; OI-12) | `not priced for {day}` (amber caption; Capital `—`) |
| S2 heading and captions | `AUM by strategy`; `not priced for {day}`; `from {day}`; `feeds {strategy}` / `feeds a composite strategy`; `Total · {m} of {n} strategies have a capital figure`; `Rows are rounded to whole {dollars|euros}; their sum can differ from the total by at most {amount}.` (the `dollars` arm in 289) |
| Wallet-only basis | `Counted as wallet balance only: open profit and loss could not be read on {day}.` (S2) / `Counted in AUM as wallet balance only: open profit and loss could not be read on {day}.` (S9). The two strings differ, and both are kept. |
| S9 account-equity basis | `Counted in AUM as account equity: balance plus open profit and loss.` |
| S3 eyebrow | `Not in AUM` (rendered uppercase) |
| S3 entries | the texts in §S3 above, verbatim |
| S3 moved entries | shipped `allocation.unpriced-whole`, `allocation.failing-key-sync-failing`, `-read-incomplete` and `-undated`, verbatim |
| G4 dust caption | `Small positions are under $50 or under 0.1% of AUM.` |
| G5 share line | `≈ {p}% of your AUM ({AUM in USD}).` |
| G2 Positions header | `Positions · read {day}` |
| Destructive confirmation | none in 289. The removal dialog (§S8) is 294's. |

Voice [288]: "declarative, sentence case, active voice, a number wherever one exists, each limitation stated with its threshold, no exclamation marks (DESIGN.md Voice, AI-Slop Ban)."

---

## Responsive and accessibility (the 289 subset of [288])

- "`AumRow` stacks its stamp under the figure below `@lg` of the panel's own container, never on a viewport breakpoint".
- "S2 … tables sit in `ResponsiveTable` and scroll inside their own region. `#main-content` never scrolls sideways at 320px (`e2e/reflow-sweep-authed.spec.ts` covers `/allocations`; add … a one-strategy fixture and a several-strategy fixture)." The EUR state that 288 also lists belongs to 296.
- "Table semantics: `<th scope="col">` headers. The Total row is `<tfoot>` with a `<th scope="row">Total</th>`. A `—` cell carries sr-only text naming why (… `not priced for {day}`)." The sr-only text for a 289 `—` cell with no 288 reason string is OI-4.
- axe: `/allocations` (Overview and Holdings, one and several strategies) and `/profile?tab=exchanges` must report zero `wcag2a`, `wcag2aa` and `best-practice` violations. The USD view only; the open-dialog state is 294's.
- Contrast [288]: "amber text `#B45309` on white is 5.05:1".

---

## Open items (288 silent or in conflict; not filled with new design)

Each item names what 288 says and what 289 needs. None blocks the backend PR. OI-3 and OI-6 are resolved; the others are open for the UI PR.

| # | Topic | 288 says | Gap or conflict | Reading this spec assumes until ruled |
|---|---|---|---|---|
| OI-1 | The `Excludes {n} derivative {position|positions} with no reported P&L.` caption (`unreportedDerivativeCaption`, `book-figures.ts`) | silent. G1 removes the cell this caption renders under. The function's own doc says it is printed "by the glance and by the Holdings Positions header". | The caption describes what "Book equity left out". Once no holdings-sum figure prints, it has no subject. 288 gives it no home. | none. The planner reports it; no copy is invented. |
| OI-2 | G7 (S3 moves) and G8 (S1 incomplete line) | §S3 moves `allocation.unpriced-whole` and the three failing-key entries "here". G7 records that as a superseded row. §S1 Reads attributes the incomplete input to 291, and G8 replaces `allocation.unpriced-dated` with `allocation.aum.incomplete`. | The coordinator's G-list for 289 names G1, G2, G4 and G5 only. Rendering the moved entries in S3 without removing `FailingKeyExitNote` and the whole-kind `UnpricedAccountNote` prints one fact twice. | 289 builds S3 with the moved entries and removes the old mounts, which is G7 as 288 §S3 writes it. G8 stays with 291, and the shipped `allocation.unpriced-dated` note keeps rendering until then. Confirm G7 belongs to 289. |
| OI-3 | The definition of Priced through | §S2: "The last day the strategy has a value in the composed series." | 289-CONTEXT first carried a different autonomous definition. | **Resolved 2026-12-20 by the orchestrator, following the approved spec:** each terminal carries two dates. Priced through is 288's definition verbatim. A second field, the reading day, is the day of the venue reading the level rests on (a carried older mark shows its older day). 289-CONTEXT is corrected to match. |
| OI-4 | The S2 cells that wait for 293 | §S2 attributes Contribution YTD to 293 and gives no reading before 293. The a11y rule needs sr-only text naming why a `—` cell is empty. | No 288 string covers the Contribution cells or the Total row's Contribution in 289, nor whether the column is omitted or printed as `—`. | none. The planner either omits the column until 293 or gets a ruling. No new copy. |
| OI-5 | The Total row's Return YTD before 293 | §S2: "the allocation's YTD TWR", and "the Total row's contribution equals the Total row's Return YTD, which equals the glance `YTD TWR`". §S4: "At HEAD the glance reads `liveBaselineMetrics` … That is what 293 retires." G3 (1 decimal) is 293's. | Before 293 the glance's YTD TWR is the TypeScript blend, printed at 2dp. The S2 Total at 1dp would print a different string for the same value. | The Total Return YTD reads the same value the glance cell reads (one source). The precision difference is recorded, not resolved. |
| OI-6 | The S9 `as of {day}` date | the example `· as of Mar 15, 2027` only | 288 does not name the field. | **Resolved with OI-3:** `as of {day}` and the wallet-only `{day}` read the reading day, the date of the reading the balance is. |
| OI-7 | S9 for a key with no terminal | §S9 lists USD, EUR, BTC, wallet-only, departed and never-read | No state for: a manager-only key (in no allocation, so no terminal); a payload written before 289; a live key not on the curve's last day (dust, `nonpositive`, `balance_error`, a BTC key with no close). BAUM-04 binds only a key that contributes to the allocation. | none. The planner reports it; no copy is invented. Keeping the shipped `api_keys` read for these keys is a candidate, not a ruling. |
| OI-8 | The `Strategies` cell when S2 is not rendered | §S1: "the number of S2 rows" | When AUM is refused or the payload predates 289, S2 does not render, so there are no rows to count. | none. 288's `—` rule ("A withheld figure is a `—` with no tone") is the nearest rule, but applying it here needs a ruling. |
| OI-9 | Where the S2 unit comes from | R6: the S2 unit "widens the payload in the phase that builds it (289, 294)". The §S2 Reads row "Native amount, unit and rate (caption)" reads "**added by Phase 291 (FX-02)**". | 288 contradicts itself about the unit. | This spec follows R6, which the coordinator names as binding 289: line 2 prints venue · account unit [288 §S2], with the unit from `api_keys.account_currency`, and the native amount and rate wait for 291. Flagged for the 288 owner (Rule 7). |
| OI-10 | Departed decision reasons with no S3 entry | §S3 maps `account_unknown`, `owner_excluded`, `same_account_as_connected_key`, `same_account_as_later_key` and `same_account_as_earlier_key`, plus the "history counted" case | Measured in `departedHistoryInclusion` at `3d2b3f626`: `no_returns` returns `included: false`, and `same_account_as_connected_key_pending` returns `included: false` whenever `countedUntil < first`. Reading the code (not a run), that holds every time, given its `BEFORE_EVERY_DAY` bound. Neither has an S3 entry. | none. A reachable reason with no registry line is "a test failure, never a blank line" [288 § UI Considerations, S3 error], so the planner needs a ruling before S3 ships. |
| OI-11 | CSV strategies before 299 | §S1 and §S2 count and list CSV rows, with their sources "**added by Phase 299 (CSV-01)**" | 288 gives no interim reading for an allocator who already holds a CSV strategy, in S1's `{n}`, the `Strategies` cell or S2. | Key rows only: no CSV row, and no CSV strategy in `{n}` or `{m}`, until 299. A CSV strategy is never in S3 (CSV-01). Flagged so a ruling can replace this. |
| OI-12 | Who builds the latest-day incomplete row | §S1 Reads names `payload.unpriced_native_keys[].day` (`unpricedNativeAccounts`, kind `dated`) as the HEAD precedent for the S1 incomplete input, and attributes that input to 291 (FX-06). §S2 States has the row `not priced for {day}` and names no source. | One source, two owners. If 289 does not build the S2 row, a BTC key with no stored close on the latest day is in neither S2 nor S3, against BAUM-03 ("a row for any key"). | Both in 289 is the reading 289-CONTEXT takes ("which the UI already reads (§S2 incomplete row, §S3)"). The S1 amber line stays 291's either way. Needs confirmation. |

---

## UI Considerations

Written by the ui-phase step 9.5 probe on 2026-12-20, in the `--auto` convention (the phase agent may not ask the founder): the engine ran over six elements (S1, S2, S3, S9, G1, G2) and reported 25 applicable considerations, 3 of them unclassified (S1, G1, G2). Their kinds were authored by hand from the prose below. A row with a 288 reading is `resolved` (explicit) and cites it; a row with none is `resolved` (backstop) or `unresolved`. Copy lives in § Copywriting Contract and is not restated.

| Element | Consideration | Status | Truth or note |
|---|---|---|---|
| S1 | populated | resolved (explicit) | Figure = the curve's last `equity_usd`, stamp `As of {day} · computed {day time}` from `derivedCurveComputedAt` (288 §S1). |
| S1 | empty | resolved (explicit) | No eligible key: the shipped `EmptyState` replaces the glance; no AUM row (288 §S1 States). |
| S1 | error | resolved (explicit) | Refused or untrustworthy curve: figure `—` with the refused caption, never the holdings sum (288 §S1 States). |
| S1 | partial | resolved (explicit) | Payload written before 289: the figure prints and the strategy line reads the recompute line (288 §S1 States). |
| S1 | loading | resolved (backstop) | Follows the dashboard's shipped server render; no client loading state is added. |
| S2 | populated | resolved (explicit) | Rows by capital descending, Total capital = the S1 figure, never the sum of printed rows (288 §S2). |
| S2 | empty | resolved (explicit) | Not rendered when AUM is refused or terminals are absent (288 §S2 States). |
| S2 | zero-one-many | resolved (explicit) | One strategy: one row plus the Total row, Share `100.0%` (FQ-2). Many: sorted table. |
| S2 | partial | resolved (explicit) | A key not priced on the latest day: Capital `—` and the amber `not priced for {day}`; it stays in S2 (288 §S2 States; OI-12). |
| S2 | error | resolved (backstop) | The compose refuses a breakdown whose sum disagrees with the curve, so the UI never receives one (289 backend PR). |
| S2 | overflow | resolved (explicit) | Horizontal scroll inside the table container on narrow widths, per 288 § Responsive. |
| S2 | long-text | resolved (backstop) | A long key label wraps inside the Strategy cell; the caption line stays muted. |
| S2 | loading | resolved (backstop) | Server-rendered with the glance. |
| S3 | populated | resolved (explicit) | One `<p>` per key, by key label, each a degrade-registry entry (288 §S3). |
| S3 | empty | resolved (explicit) | Not rendered: no eyebrow, no empty shell (288 §S3). |
| S3 | error | unresolved | ⚠ unresolved — planner must treat as assumption. A reachable reason with no registry line is a test failure (288); `no_returns` and `same_account_as_connected_key_pending` have none yet (OI-10). |
| S3 | zero-one-many | resolved (explicit) | Same rendering for one and many lines. |
| S3 | partial, overflow, loading | resolved (backstop) | Static text list, `max-w-prose`, server-rendered. |
| S9 | populated | resolved (explicit) | Balance from the per-key terminal with `as of {reading day}` and the basis line (288 §S9; OI-6). |
| S9 | partial | resolved (explicit) | Wallet-only basis: the amber basis line (288 §S9). |
| S9 | empty | resolved (explicit) | Never read: ` · Balance —`, no basis line; departed: no balance (288 §S9). |
| S9 | error | unresolved | ⚠ unresolved — planner must treat as assumption. A key with no terminal (manager-only, dust, nonpositive, balance error, pre-289 payload) has no 288 reading (OI-7). |
| G1 | populated | resolved (explicit) | The `Strategies` cell replaces "Allocation equity" (288 G1). |
| G1 | empty | unresolved | ⚠ unresolved — planner must treat as assumption. Its value when S2 is not rendered (OI-8). |
| G2 | populated | resolved (explicit) | `Positions · read {day}` (288 G2). |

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
