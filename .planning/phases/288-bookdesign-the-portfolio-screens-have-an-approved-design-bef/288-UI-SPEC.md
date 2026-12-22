---
phase: "288"
slug: "bookdesign-the-portfolio-screens-have-an-approved-design-bef"
status: approved
reviewed_at: "2026-12-20"
shadcn_initialized: false
preset: none
created: "2026-12-20"
---

# Phase 288 — UI Design Contract

> The design contract for the portfolio screens of milestone v1.25 PORTFOLIO. It covers My allocation (Overview and Holdings) and the key rows and removal dialog on Profile → Exchanges. gsd-ui-researcher wrote it and gsd-ui-checker verifies it. Status: **approved by the founder on 2026-12-20, verbatim "Design approved" (SC-4).**
>
> **Binding sources.** `DESIGN.md` (tokens, Numbers Contract, colour gates, Voice, AI-Slop Ban), REQUIREMENTS P-1..P-17 and DESIGN-01/02, CSV-01, FX-*, BAUM-*, EXPO-*, KEY-*, PERF-*, the ROADMAP sections for Phases 288, 289, 291, 292, 293, 294, 296 and 299, `288-CONTEXT.md`, 198-UI-SPEC (as corrected by 198-RESEARCH C1–C9) and 201-UI-SPEC (one name per concept).
>
> **Precedence.** P-15 as amended on 2026-12-20 governs the EUR view: money amounts convert at the P-4 rate, and returns and risk are recomputed on the EUR-valued series. The Phase 288 ROADMAP sentence "P-15 and FX-08 do not say which" is stale text and is not followed.
>
> **Researched at** `origin/main` `cb1825722` (the branch base; the phase branch adds only planning files, so `src/` and `analytics-service/` are identical) on 2026-12-20. Every field name below was found by grep at that sha. Cite code by symbol when you edit, because line numbers drift.
>
> **Founder rulings.** The questions `288-CONTEXT.md` left open (FQ-1..FQ-9), the further questions this spec found (FQ-10..FQ-14), the dialog labels (FQ-15) and the glance precision (G3) were ruled by the founder on 2026-12-20. Each section carries its ruling as **ruled — FQ-n (founder, 2026-12-20)**. The answers are quoted verbatim in § Founder rulings, 2026-12-20. FQ-2 and FQ-14 differ from the answers the draft proposed, and the spec follows the rulings. The founder approved the whole spec on 2026-12-20, verbatim: "Design approved".

---

## Read this first: what each screen looks like

The examples use invented round figures and generic labels. The key label follows the one key-label rule `{Exchange} — {nickname}` (`apiKeyLabelById`, `src/lib/api-key-label.ts`). The "·" labels in the CONTEXT were illustrations; the canonical form wins (198 OQ-4).

| # | Screen / element | One strategy | Several strategies |
|---|---|---|---|
| S0 | **USD / EUR toggle**: a two-option control in the My allocation header, before Export | same control | same control |
| S1 | **AUM headline**: the first row of the Overview's "Allocation at a glance" panel. It replaces the "Allocation equity" cell. Shows the figure, the valuation day, when it was computed, and an amber line when the latest day is incomplete. | `$500,000`, with "OKX — Main is the only strategy in your allocation." | `$1,250,000`, with "5 strategies · 4 counted in AUM" |
| S2 | **AUM by strategy**: a table under the glance. Columns: capital, share of AUM, own return YTD, contribution YTD, priced through. The Total row equals the headline. | one row plus the Total row, which equals S1; its contribution equals its own return (ruled — FQ-2) | one row per key and per CSV strategy. A CSV strategy without a capital figure reads "no capital figure". |
| S3 | **Not in AUM**: one plain line per departed or excluded key, each with its reason | shown when it has entries | shown when it has entries |
| S4 | **Performance**: the glance's Return and Risk groups, the factsheet body and the equity curve, all on the one composed series (PERF-01) | the strategy's own series | the composed series. Each strategy's contribution is in S2. |
| S5 | **Basis changes**: dated hairlines on the equity charts, plus a dated list under the equity curve | the markers that apply to that key | every marker that applies |
| S6 | **Holdings**, top to bottom: Exposure (combined), Exposure by key, Positions, then the existing sections | combined card (`Exposure · {label}`), then the per-key table with one row and the Total row (ruled — FQ-2) | combined card, then the per-key table. Each column sums to the combined card. |
| S7 | **Risk** (`#risk` on Overview) | all six widgets: one decomposition bar at 100.0%, and a 1×1 correlation matrix with a caption (ruled — FQ-2) | six widgets, weighted by each key's capital |
| S8 | **Key removal** on Profile → Exchanges: one dialog for `Disconnect key` and `Delete key` (the key row's own button is renamed `Disconnect key` too, FQ-15). It says what is kept, offers the include switch, refuses to delete a key linked to a strategy, and shows a dated note on when the new figures appear. | same | same |
| S9 | **Profile → Exchanges key row**: the balance with its date and the AUM basis by name (ruled — FQ-8: included) | same | same |

In the EUR view every money amount on S1–S7 is in euros, and each panel carries the ECB fixing it used with that fixing's date. Every return and risk figure is recomputed on the EUR-valued series (P-15).

---

## Corrections measured at HEAD

These change what the planner reads in CONTEXT, DESIGN.md or the research. Each one was measured at `cb1825722`.

| # | Premise | Measured | Consequence for this spec |
|---|---|---|---|
| R1 | CONTEXT: "the `equity_curve` row's payload carries per-key `key_inputs` anchors and exclusion reasons". | `compose_allocator_equity` (`analytics-service/services/allocator_equity_compose.py`) writes `curve`, `returns`, `version`, `flags`, `degrade_reasons`, `is_trustworthy`, `scalars`, `inputs` {`n_keys`, `anchor_asof`, `composed_at`, `no_capital_exit_refused`?}, and the optional lists `unpriced_native_keys`, `no_capital_exited_keys` and `failing_key_exits`. Each key's `anchor_usd`, `anchor_null_reason`, `anchor_asof` and `venue` live in **separate** `allocator_equity_derived` rows whose kind is `key_inputs:<api_key_id>` (writer: `job_worker.py`, `_key_inputs_payload`). | The breakdown's per-key capital is **added by Phase 289 (BAUM-03)** to the compose payload. No UI may sum `key_inputs` rows itself, because the compose asserts the sum before it writes the curve. |
| R2 | CONTEXT, 289 SC-1: "the compose's `computed_at`". | The freshness column is `allocator_equity_derived.computed_at`. The dashboard reads it as `derivedCurveComputedAt` (`src/lib/queries.ts`, `MyAllocationDashboardPayload`). `payload.inputs.composed_at` is a payload copy of the same moment. | The as-of reads `derivedCurveComputedAt`, never `inputs.composed_at` and never `last_sync_at`. |
| R3 | `priced_through` is "each strategy's priced-through date". | `priced_through` is written only for native-unit (BTC) keys (`NativeKeyInputs` in `allocator_equity_compose.py`, and `job_worker.py`). A USD key carries `anchor_asof` only. | Per-key priced-through for every key is **added by Phase 289 (BAUM-01 SC-1)**. |
| R4 | DESIGN.md and CONTEXT: "`widgets/performance/EquityChart.tsx` is a frozen chart island; any byte edit reds the frozen-spine guard". | `src/__tests__/phase-52-frozen-spine-guards.test.ts`: `EquityChart.tsx` was **removed** from `FROZEN_ISLANDS` in Phase 115.1. `TouchTooltip.tsx` and `useTapPin.ts` stay frozen. Phase 167.2.1.1.1 then added the marks-start overlay to `EquityChart` (`EquityChart.marks-start.test.tsx`). Only the `no-raw-font-px` lint off-glob still names the file. `TimeSeriesChart.tsx` was carved out in Phase 90 and carries three flag-gated overlays: `segmentMarkers`, `marksStart` and `unitSwitch`. | The basis-change marker is an additive overlay on both charts, following the marks-start precedent (§S5). Because CONTEXT asked for the exception to be named, it is FQ-11. DESIGN.md's lint-scope paragraph still calls EquityChart frozen. That text is stale and is flagged for cleanup (Rule 7); this spec does not edit DESIGN.md. |
| R5 | The glossary term `aum` exists. | `src/lib/glossary.ts`: `aum` reads "Assets under management as the manager states it. It is not measured from the exchange." It has the single context `discovery`. | The allocation AUM is the opposite concept, a capital figure measured from the venues. It gets its own `TermContext` value, `allocation`, with its own definition (§Copywriting). Its label stays "AUM": one printed label, two contexts, as `TermContext` is designed for. |
| R6 | The dashboard can show a key's currency, history state and close date. | `MyAllocationDashboardPayload.apiKeys` carries `id, exchange, label, is_active, sync_status, last_sync_at, account_balance_usdt, created_at, sync_error, last_429_at, disconnected_at`. It does **not** carry `account_currency`, `history_inclusion`, `account_balance_native` or `account_balance_usdt_close_date`. Those are `api_keys` columns in `src/lib/database.types.ts` and are read only by Profile's `ExchangeConnection`. | A My allocation surface that needs one of them, such as the S3 history reason or the S2 unit, widens the payload in the phase that builds it (289, 294). |
| R7 | The holdings sum is the dollar figure. | `bookEquityUsd` (`allocations/lib/book-figures.ts`) feeds four surfaces: the glance "Allocation equity" cell, the Positions header, the dust 0.1% denominator (`lib/dust.ts` `DUST_RULE_CAPTION`) and the `AddAllocationFlow` share line. | Each one is re-pointed in § Superseded and re-pointed rows. None of them may keep reading the holdings sum as capital (289 goal, EXPO-02). |
| R8 | 201 canonical words. | 201-UI-SPEC retires "book" and "portfolio" as nouns in user-visible copy. The canonical word is "allocation". | ROADMAP and CONTEXT say "book". Every string in this spec says "allocation" or "your allocation". |
| R9 | `KeyFeed` carries the strategy name for the KEY-03 refusal. | `src/lib/key-feeds.ts`: `KeyFeed = { strategy_id, name, status, kind }`. `name` is `null` for a composite row whose strategy is not the caller's. | The refusal has a nameless form (§S8.3). |
| R10 | Dust is "under some floor". | `USD_FLOORS.dust_nav = 100.0` (`analytics-service/services/account_unit.py`), read through `DUST_NAV_FLOOR`. The compose omits a `dust` key silently today. | S3 names a dust key with its threshold, which is read from that constant and never typed into copy. |

---

## Design System

| Property | Value |
|----------|-------|
| Tool | none. There is no `components.json`. The project uses hand-authored primitives under `src/components/ui/`, with `DESIGN.md` as its design system. shadcn gate: not applicable. The repo already has a binding, mature design system, so initializing shadcn would fork it (CLAUDE.md Rule 11; same ruling as 198-UI-SPEC). |
| Preset | not applicable |
| Component library | Project-authored primitives. The `/allocations` tab strip is a hand-rolled WAI-ARIA tablist in `AllocationsTabs.tsx`, and this spec keeps it. |
| Icon library | none. Inline SVG only. No icon may be added as decoration (AI-Slop Ban). Permitted glyphs: `— · × ✓ ⚠`, each only beside text. |
| Font | Instrument Serif (`.font-display`, page title only), DM Sans (interactive and prose), Geist Mono (`.font-metric` / `font-mono` tabular-nums: figures and uppercase data eyebrows). No new font. |

---

## Component Inventory

Enumerated by `ls src/components/ui/*.tsx | grep -v '\.test\.tsx$' | wc -l` — 25 components — src/components/ui@cb1825722 (project-authored directory, not an installed package; the version slot is the HEAD it was read at) — 2026-12-20.

The tool lookup is not applicable (Tool: none), so the filesystem count is the only source. The 25 files: Badge, Button, Card, CardShell, CollapsibleSection, Disclaimer, EmptyStateCard, Field, InfoBanner, Input, LiveRegion, Modal, NowrapWords, PrintButton, ScopedBanner, Select, Skeleton, Table, Tabs, Term, Textarea, TimeframeSelector, Tooltip, VerifiedBadge, WarningBanner.

This list is **non-exhaustive**. It names the known-good parts these screens need, including the feature-level primitives outside `src/components/ui/`. Look for an existing part before you write a new one.

| Component | Import path | Use in this spec |
|-----------|-------------|------------------|
| `GlancePanel` (its `Cell` / `Group` idiom) | `src/app/(dashboard)/allocations/components/GlancePanel.tsx` | S1 AUM row and S4 groups. Square, hairline cells (`px-4 py-3`). |
| `MissingDataMessage` | `…/allocations/components/MissingDataMessage.tsx` | Unchanged. It stays directly under the glance. |
| `DegradeLine` + `degradeSegments` | `src/components/degrade/DegradeLine.tsx`, `src/lib/degrade-warnings.ts` | **Every** new incomplete, excluded or pending sentence. The copy lives in the registry, never inline (199 D-04). |
| `TrustTierLabel` (`csv_uploaded`) | `src/components/strategy/TrustTierLabel.tsx` | The provenance pill on a CSV strategy's row (S1, S2, S6) |
| `ResponsiveTable` | `src/components/ResponsiveTable` | S2 and S6 tables, so each scrolls inside its own region |
| `HoldingsTable`, `OpenPositionsTable` | `…/allocations/components/` | S6 Positions, unchanged apart from the header and the EUR columns |
| `ExposureByClass` | `…/allocations/widgets/positions/ExposureByClass.tsx` | S6 combined card (Gross, Net, Long, Short, Cash and the Spot/Derivatives bar) |
| `NetExposureChart`, `AllocationOverTime` | `…/widgets/positions/`, `…/widgets/allocation/` | S6, unchanged position |
| `RiskTabPanel` + the six `RISK_WIDGETS` | `…/allocations/RiskTabPanel.tsx`, `…/widgets/risk/*` | S7 |
| `EquityChartWidget` | `…/widgets/performance/EquityChart.tsx` | S4 and S5 (an additive overlay only, FQ-11) |
| `TimeSeriesChart` (cumulative config) | `src/app/factsheet/[id]/v2/TimeSeriesChart.tsx`, `chart-configs.ts` | S5 fourth overlay |
| `FactsheetBody` / `FactsheetProvider` | `src/app/factsheet/[id]/v2/FactsheetView.tsx` | S4 factsheet body (unchanged mount) |
| `CoverageTimeline`, `CoverageStateChip` | `…/allocations/components/` | Not used on these screens. Kept in reserve for the deferred membership timeline. |
| `Modal`, `Button` (`primary` / `secondary` / `danger`) | `@/components/ui/Modal`, `@/components/ui/Button` | S8 dialog (the existing `AllocatorExchangeManager` confirm) |
| Departed-history switch (`renderDepartedHistory`) | `src/components/exchanges/AllocatorExchangeManager.tsx` | S8 include switch, reused as is: `role="switch"`, `aria-label="Include this account's history"` |
| `Badge` | `@/components/ui/Badge` | S8 `Deleted` chip (muted neutral) |
| `LiveRegion` | `@/components/ui/LiveRegion` | S0 announcement |
| `Term` | `@/components/ui/Term` | The S1 `AUM` label (`aum` term, new `allocation` context) |
| `TimeframeSelector` (visual precedent only) | `@/components/ui/TimeframeSelector` | Not reused: it is a `role="tablist"` control, and S0 must be a radiogroup that sits beside the header tablist (JOURNEY-03). S0 takes its shape (bordered shell, accent-filled selected segment) with its own 4px spacing and 600 weight. |
| Formatters `formatUsd`, `formatUsdSigned`, `formatUsdPrice`, `formatPercent`, `formatNumber`, `formatDay`, `formatDayTime`, `formatCloseDay` | `src/lib/dollar-validation.ts`, `src/lib/utils.ts`, `src/lib/factsheet/returns-unit.ts` | The only formatters. A euro twin of each money formatter is added to `dollar-validation.ts` (FQ-9). |

**New components** (none of the parts above fits):

| New component | Anatomy | Where |
|---|---|---|
| `CurrencyToggle` | A `role="radiogroup"` (`aria-label="Currency"`) with two `role="radio"` buttons, `USD` and `EUR`. Shaped like `TimeframeSelector`, with 4px shell padding and gap and 600-weight labels (§S0). | S0, header |
| `AumRow` | The first row inside `GlancePanel`: the eyebrow `AUM` (Term), the figure, the stamp line, the strategy line and at most one amber incomplete line | S1 |
| `StrategyBreakdownTable` | A data panel with a header row, one row per strategy, a Total row and the rounding caption | S2 |
| `NotInAumList` | A section with the mono eyebrow `NOT IN AUM` and one `DegradeLine` `<p>` per key | S3 |
| `BasisChangeList` | A section with the mono eyebrow `BASIS CHANGES` and one dated line per rule that applies | S5 |
| `KeyExposureTable` | A data panel: Key, Capital, Gross, Net, Long, Short, Cash, plus a Total row | S6 |
| `RecomputeNote` | One muted `role="status"` paragraph rendered through `DegradeLine` | S8.4 on Profile and on My allocation |

---

## Spacing Scale

Declared values (DESIGN.md 4px base):

| Token | Value | Usage |
|-------|-------|-------|
| xs | 4px | Figure to its sub-line; chip inner gap; caption under a table cell value |
| sm | 8px | Toggle-to-Export gap; button row gap; eyebrow to first line in S3 and S5 |
| md | 16px | Panel cell horizontal padding (`px-4`); gap between a table and its caption; gap inside a Holdings section (`gap-4`) |
| lg | 24px | Gap between the equity slot and the S5 list; the S2-to-S3 gap |
| xl | 32px | Gap between Overview sections and between Holdings sections (`mt-8` / `gap-8`, the shipped rhythm) |
| 2xl | 48px | Not used |
| 3xl | 64px | Not used |

Exceptions:
- 12px (`py-3`): the shipped `GlancePanel` cell vertical padding. It is reused by `AumRow`, `StrategyBreakdownTable` and `KeyExposureTable` header cells.
- 44px minimum height for every tappable row and control: the table rows of S2 and S6, the toggle segments below `md` (`min-h-11`), the include switch's row and the dialog buttons (DESIGN.md table-row height and touch target).
- `--space-grid-gap` (10px) is not used.

---

## Typography

New elements use exactly four sizes and two weights:

| Role | Size | Weight | Line height | Where |
|------|------|--------|-------------|-------|
| Micro eyebrow | 10px (`text-micro`, Geist Mono, uppercase, `tracking-[0.18em]`; `tracking-[0.14em]` in the dense table headers) | 600 | 1.4 | `AUM`, `NOT IN AUM`, `BASIS CHANGES`, `EXPOSURE BY KEY`, table column headers, stamp lines, the chart marker label `BASIS` |
| Caption | 12px (`text-caption`, DM Sans; Geist Mono for a figure inside it) | 400 | 1.5 | Secondary row lines (venue, unit, native amount, "no capital figure"), the rounding caption, EUR rate stamps, dialog help lines |
| Body | 14px (`text-sm` / `text-body` min, DM Sans; table figures in Geist Mono tabular-nums) | 400 for prose and figures, 600 for key labels, strategy names and the Total row label | 1.5 | Breakdown and exposure cells, S3 and S5 lines, the incomplete line, the recompute note, dialog body |
| Headline figure | 24px max (`text-h2`, fluid 20→24, Geist Mono tabular-nums via `.font-metric`) | 600 | 1.2 | The AUM figure only |

Exceptions (shipped, not authored here; kept byte for byte):
- The glance `Cell` values keep `font-mono text-lg font-medium` (18px, 500).
- The tab buttons and the header buttons keep their `text-sm font-medium` (500) classes.
- The `CurrencyToggle` segments are authored here at 12px Geist Mono, weight 600 (`text-xs font-semibold font-metric`), inside the two declared weights. They do not copy `TimeframeSelector`'s 500.
- Section headings (`Risk`, `Positions`, `Exposure`, and the new `AUM by strategy`) use the shipped idiom `text-sm font-semibold uppercase tracking-wider text-text-primary`: `<h2>` on Overview, `<h3>` on Holdings. `Exposure by key` is an `<h4>` in the micro-eyebrow style.
- The page title keeps `font-display text-fixed-28`.

---

## Color

| Role | Value | Usage |
|------|-------|-------|
| Dominant (60%) | #F8F9FA (`bg-page`) | Page background behind every tab |
| Secondary (30%) | #FFFFFF (`bg-surface`) | Glance panel, S2 and S6 tables, dialog surface, toggle shell |
| Accent (10%) | #1B6B5A (`accent`) | Only the elements listed below |
| Destructive | #DC2626 (`negative`) | The `Delete key` button (`Button variant="danger"`). It is also the tone of a finite negative return under the tone gate. |

Accent reserved for:
1. The header `+ Allocation` button (existing).
2. The selected segment of `CurrencyToggle` (`bg-accent text-white`, the `TimeframeSelector` precedent).
3. The active tab's underline and text (existing).
4. Inline links: "Exchanges page" inside degrade lines, "Holdings tab", strategy names that link to a factsheet, and "edit page".
5. Focus rings (`outline-accent`, full opacity).
6. The include switch's ON track (existing `bg-accent`).

Not accent: the AUM figure (`text-text-primary`), the basis-change markers (`--color-text-secondary`), share and contribution figures (positive or negative tone only, under the gate below).

Semantic gates (DESIGN.md, binding here):
- A `—` cell is colourless. A withheld figure is a `—` with no tone.
- A signed return or contribution takes `text-positive` or `text-negative` from its **rounded** value. A value that rounds to zero is neutral. Capital, share of AUM, gross, long, short and cash carry no tone. Net carries no tone either, because its sign is a direction, not a gain.
- **Amber** (`text-warning` #B45309, on `bg-warning-bg` #FEF3C7 with `border-warning-border` #FDE68A where a fill is used) is used for three things only:
  - (a) the incomplete-day readings: the S1 incomplete-day line (ruled — FQ-1) and the S2 `not priced for {day}` caption;
  - (b) the EUR-view stale-fixing line;
  - (c) the S8 refusal line and the wallet-only AUM basis caption (S2, S9).
  
  All three are recoverable states.
- **Muted** (`text-text-secondary` for sentences, `text-text-muted` for stamps): the S3 list, the S5 list, the S8.4 recompute note, "no capital figure", every EUR rate stamp and the strategy line.
- **Red** is never used for absence, a zero, an exclusion, a refusal or an incomplete day.

---

## Words, labels and number formats

**Canonical words (201).**
- "allocation" ("your allocation") replaces book and portfolio in every user-visible string.
- "AUM" is the capital figure, defined below.
- A row in S2 is a "strategy" (P-17): one connected key or one CSV strategy.
- A key is named by the key-label rule. A CSV strategy is named by its displayed strategy name.
- "capital" is a key's or strategy's part of AUM. "exposure" is never used for capital.

**The `aum` term, new `allocation` context** (added to `GLOSSARY.aum.contexts`; `TermContext` gains `"allocation"`):
> AUM: the capital in your allocation's accounts, in the currency shown. Each account counts its balance plus open profit and loss once. The notional of a derivative position is exposure, not capital, and never counts.

**Dates.** One format family: `formatDay` (`Mar 15, 2027`) and `formatDayTime` (`Mar 16, 2027, 01:52 UTC`). All dates are UTC. No yearless forms.

**Money, USD.** Unchanged Numbers Contract:
- amounts in whole dollars (`$1,250,000`) via `formatUsd`;
- P&L at 2 decimals, signed (`+$0.37`, `−$0.21`) via `formatUsdSigned`;
- prices via `formatUsdPrice`;
- null is `—`.

**Money, EUR** (extends the Numbers Contract; **ruled — FQ-9 (founder, 2026-12-20): "€1,234,567 / 1 EUR = 1.1000 USD"**). Same rules as the dollar contract, with the symbol swapped. Three formatters (`formatEur`, `formatEurSigned`, `formatEurPrice`) are added to `src/lib/dollar-validation.ts` with the same rounded-value sign rule:

| Kind | Ruled form (FQ-9) | Not chosen |
|---|---|---|
| Amount | `€1,136,364` (en-US separators, symbol first, whole euros) | `1.136.364 €` (European convention) |
| Negative amount | `-€100,000` (the same `toLocaleString` output the dollar amounts use) | `-100.000 €` |
| Signed P&L | `+€0.34`, `−€0.19` (U+2212) | `+0,34 €` |
| Price | `€54,545.45` | `54.545,45 €` |
| Rate | `1 EUR = 1.1000 USD`: USD per 1 EUR, 4 decimals as the ECB publishes it, the orientation 290 SC-3 fixes | `1 USD = 0.9091 EUR` |

**Percentages.** 1 decimal, signed for returns and contributions (`+8.0%`, `+3.2 pts`). Shares of AUM are unsigned (`40.0%`). Ratios have 2 decimals. Tail risk (VaR, CVaR, max drawdown) has 2 decimals (`−5.00%`). This includes the glance (see § Superseded and re-pointed rows, row G3).

**Currency word on percentage panels.** In both views, every return or risk group eyebrow and section stamp names the series its figures were computed on: `Return · USD` / `Return · EUR`, `Risk · USD` / `Risk · EUR`. A percentage alone does not say which series it came from, and in the EUR view the two differ.

---

## S0 — The USD / EUR toggle (FX-08, P-15)

**Place.** It sits in the My allocation header action row (`AllocationsTabs.tsx`), as a sibling of the tablist, immediately before `Export`, with an 8px gap. It is never inside the `role="tablist"` (JOURNEY-03: a tablist holds only `role="tab"` children).

**Anatomy.** `<div role="radiogroup" aria-label="Currency">` with two `<button role="radio" aria-checked>`, labelled `USD` and `EUR`.
- Shell: `inline-flex items-center rounded-lg border border-border bg-surface p-1 gap-1` (4px padding and gap).
- Segment: `px-3 min-h-11 md:min-h-0 md:py-1 text-xs font-semibold font-metric rounded-md` (12px horizontal and 4px vertical padding from `md` up, 600 weight).
- Not a reuse of `TimeframeSelector`: that control is a `role="tablist"`, and reusing it would break the radiogroup semantics and JOURNEY-03's rule that the header's one tablist holds only the page tabs.
- Selected: `bg-accent text-white`.
- Unselected: `text-text-secondary hover:text-text-primary`.

**Behaviour.**
- The default is `USD`.
- Left and right arrows move the selection (the WAI-ARIA radiogroup pattern). Tab enters and leaves the group as one stop.
- On change, `LiveRegion` announces `Figures shown in EUR at the ECB fixing of {fixing day}.` or `Figures shown in USD.`
- Switching reads both currencies from the server payload (296 owns it). There is no fetch, so the toggle has no loading state.

**Scope** (**ruled — FQ-6 (founder, 2026-12-20): Scenario stays USD, with a note**):
- The toggle governs every figure on Overview (S1–S5, S7) and Holdings (S6).
- It is not rendered on the Scenario tab. Scenario stays in USD.
- When EUR is selected and the user opens Scenario, one caption line under the Scenario header reads `Scenario figures are in USD. The currency choice applies to Overview and Holdings.`
- Not chosen: Scenario follows the toggle too.

**Persistence** (**ruled — FQ-7 (founder, 2026-12-20): this visit only**):
- The choice holds for this visit only, in client state. Every page load starts in USD.
- So there is no URL contract, no stored setting and no first-paint flash of the wrong currency.
- Not chosen: a per-user stored setting (a migration under V-3; read on the server, so no flash), a URL parameter (`?ccy=eur`, a public link shape that is costly to reverse), or browser storage (no migration, but a two-pass mount that paints USD first).

**States.**

| State | Reading |
|---|---|
| EUR selected, every figure has its fixing | every money figure in euros, each panel stamped (§ EUR view rules) |
| EUR selected, the latest day's fixing is older than the carry limit | the latest-day EUR figures print `—`, and the S1 amber line reads `allocation.eur.fixing-stale` (§Copywriting). The USD view is unaffected unless a key is EUR-denominated. |
| EUR selected, no ECB fixing stored at all | the segment stays selectable. Every EUR money figure and every EUR-series percentage prints `—`, and S1 carries `allocation.eur.no-fixing`. The toggle is never disabled without a visible reason. |
| Scenario tab | not rendered (ruled — FQ-6) |
| No eligible key (shipped `EmptyState`) | rendered. The empty state has no figure to convert, so it is unchanged. |

---

## S1 — The AUM headline (BAUM-01, P-3, P-9, FX-06)

**Place** (**ruled — FQ-1 (founder, 2026-12-20): top of Overview**). `AumRow` is the first row inside the Overview's `GlancePanel` ("Allocation at a glance"), above the Return / Risk / Holdings groups, separated from them by an interior hairline.
- The Holdings group loses its "Allocation equity" cell and gains a `Strategies` cell: the number of S2 rows, CSV strategies included.

**Anatomy.**

```
ALLOCATION AT A GLANCE
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ AUM                                   As of Mar 15, 2027 · computed Mar 16, 2027, 01:52 UTC │
│ $810,000                                                                                    │
│ 5 strategies · 3 counted in AUM                                                             │
│ ⚠ Mar 15, 2027 is incomplete: the AUM leaves out MT5 — EUR account for that day, because   │  ← amber, only when the latest day is incomplete
│   no ECB fixing from that day or the 4 days before it is stored. It is priced once an ECB   │
│   fixing for that day is stored.                                                            │
├──────────────────────────────┬──────────────────────────────┬──────────────────────────────┤
│ RETURN · USD                 │ RISK · USD                   │ HOLDINGS                     │
│ YTD TWR                      │ SHARPE      MAX DD 12M       │ STRATEGIES   POSITIONS       │
│ +6.0%                        │ 1.40        −5.00%           │ 5            38              │
└──────────────────────────────┴──────────────────────────────┴──────────────────────────────┘
```

This mockup shows the incomplete state: the S2 example allocation ($1,250,000) without MT5 — EUR account's $440,000 on that day. On a complete day the row reads `$1,250,000` and `5 strategies · 4 counted in AUM`, and the amber line is absent. In both, Desk B, which has no capital figure, is the uncounted fifth strategy. "4 days" is the example value of the carry limit Phase 290 sets.

- Eyebrow: `AUM` through `Term k="aum" context="allocation"`, micro mono.
- Figure: 24px headline, `text-text-primary`, no tone. `aria-describedby` points at the stamp line.
- Stamp line (micro mono, muted, right of the eyebrow; it wraps below the figure under `@lg` of the panel):
  - `As of {formatDay(last curve day)}` — the valuation day;
  - `computed {formatDayTime(computed_at)}`.
  - Each half renders only when its value exists. Neither is ever taken from a client clock or from `last_sync_at` (289 SC-1, PERF-03).
- Strategy line (caption, `text-text-secondary`):
  - several: `{n} strategies · {m} counted in AUM`; when `m = n` it reads `{n} strategies`;
  - one: `{label} is the only strategy in your allocation.`, plus the `csv_uploaded` pill for a CSV strategy.
- Incomplete line (amber, one `DegradeLine` per input kind; the `⚠` glyph only beside the text):
  - It renders only when the curve's **last** day is incomplete for at least one key (P-9).
  - It names each key and the missing input.
  - It **replaces** the shipped `allocation.unpriced-dated` sentence: one fact, one sentence (§Copywriting).
- EUR view: `€1,136,364`, with a caption under the strategy line: `In EUR at the ECB fixing of Mar 15, 2027: 1 EUR = 1.1000 USD.`

The ⚠ glyph and amber tone are ruled under FQ-1.

**Reads (stored fields).**

| Figure | USD | EUR |
|---|---|---|
| AUM | the last element of `allocator_equity_derived.payload.curve` (kind `equity_curve`): `equity_usd`, read as `equityDailyPoints.at(-1).value`. That value exists only when `is_trustworthy === true` and `version === 2` (`extractTrustworthyDerivedSeries`). It is **never** `bookEquityUsd` and never a holdings or exposure sum (EXPO-02). | The EUR-valued curve's last point, **added by Phase 296 (FX-08)**. It is converted at the fixing for the valuation day from the ECB rate store **added by Phase 290 (FX-01)**. |
| As of | `payload.curve[last].date` | same day |
| Computed | `allocator_equity_derived.computed_at` → `derivedCurveComputedAt` (R2) | same |
| Fixing and rate | not applicable | the rate store, **added by Phase 290 (FX-01)**: the rate (USD per 1 EUR) and its own fixing date |
| `{n}` / `{m}` | the S2 rows (the per-key terminals **added by Phase 289 (BAUM-03)**, plus the CSV rows **added by Phase 299 (CSV-01)**); `m` counts the rows with a finite capital | same |
| Incomplete key and input | per key and per day, **added by Phase 291 (FX-06)**. Precedent at HEAD: `payload.unpriced_native_keys[].day` for a missing BTC close (`unpricedNativeAccounts`, kind `dated`). | the same, plus the EUR-view stale fixing from the rate store (290) |

**States.**

| State | Reading |
|---|---|
| Several strategies | figure, stamp, `{n} strategies · {m} counted in AUM` |
| One key | figure, stamp, `OKX — Main is the only strategy in your allocation.` |
| One CSV strategy with a capital figure | figure, stamp, `Desk A is the only strategy in your allocation.` + `csv_uploaded` pill |
| One CSV strategy with no capital figure | figure `—`. The line `allocation.aum.no-capital` reads: `Desk A has no capital figure, so your allocation has no AUM yet. Record an amount for it on the Holdings tab.` |
| Several strategies, all without capital figures | figure `—` and `allocation.aum.no-capital` naming each |
| Latest day incomplete (one or more keys) | figure (that day's composed value, which leaves the keys out under 291's rule that a carry lives only in the rate read), plus the amber line naming each key and input |
| EUR view, latest fixing older than the carry limit | figure `—` and the amber `allocation.eur.fixing-stale` line |
| History rebuilding or curve untrustworthy | figure `—`. Caption: `AUM appears with your allocation's history. See the note below.` The note is the shipped `MissingDataMessage`. Never the holdings sum. |
| Per-key terminals absent (a payload written before 289) | the figure still prints (the curve exists). The strategy line reads `The breakdown by strategy appears after the next daily recompute.` |
| No eligible key | the shipped `EmptyState` replaces the whole glance, as today. There is no AUM row. |
| Pending recompute after a key change | figure and stamp unchanged (they are the stored values), with `RecomputeNote` above the glance (§S8.4) |

---

## S2 — AUM by strategy (BAUM-03, CSV-01, PERF-01, DESIGN-02)

**Place.** A section directly below `MissingDataMessage`, heading `AUM by strategy` (`<h2>`). It renders for every allocation that has at least one strategy.
- One-strategy allocation (**ruled — FQ-2 (founder, 2026-12-20): "Same tables, one row"**): the table renders with that strategy's one row and the Total row.
  - The row's Capital equals the Total capital, which equals S1. Its Share of AUM is `100.0%`.
  - Its Contribution YTD equals its own Return YTD, and both equal the Total row's Return YTD, because one strategy's own series is the allocation's series (§S4).
  - The S1 strategy line still names it.
  - A single CSV strategy with no capital figure prints Capital `—` + `no capital figure`, Share `—`, Total capital `—`. Its Return YTD shows, and its Contribution YTD equals its Return YTD, because one leg needs no weight (§S4). The `not weighted: no capital figure` caption is used only when several strategies are blended (FQ-5).
  - The rounding caption never renders for one row, because one rounded row always equals the rounded total.

**Anatomy** (USD view; invented figures):

```
AUM BY STRATEGY
Strategy                                   Capital      Share of AUM   Return YTD   Contribution YTD   Priced through
OKX — Main                                 $500,000     40.0%          +8.0%        +3.2 pts           Mar 15, 2027
  OKX · USD · feeds Alpha Fund
Bybit — Hedge                              $250,000     20.0%          +4.0%        +0.8 pts           Mar 15, 2027
  Bybit · USD
MT5 — EUR account                          $440,000     35.2%          +5.1%        +1.8 pts           Mar 15, 2027
  MT5 · EUR · €400,000 at 1.1000 · counted in USD from Jan 5, 2027
Desk A  [CSV uploaded — verification pending]   $60,000      4.8%           +4.2%        +0.2 pts           Mar 15, 2027
  From $55,000 allocated Mar 1, 2026, grown by its uploaded returns
Desk B  [CSV uploaded — verification pending]   —            —              +3.0%        —                  Mar 15, 2027
  no capital figure                                                       not weighted: no capital figure
─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
Total · 4 of 5 strategies have a capital figure   $1,250,000   100.0%         +6.0%        +6.0 pts
```

- **Strategy cell.**
  - Line 1: the key label or strategy name, 14px 600. A CSV strategy adds the `TrustTierLabel` `csv_uploaded` pill, and its name links to its factsheet (accent).
  - Line 2 (caption, muted): venue · account unit, then the native capital and its rate for a non-USD key, then `feeds {strategy name}` for a key linked to a strategy (CONTEXT, decided: key label first, venue and unit second, linked strategy as a secondary line).
  - A key whose AUM basis is wallet-only (BAUM-05) adds an amber caption line: `Counted as wallet balance only: open profit and loss could not be read on {day}.`
- **Capital.** The key's or strategy's part of AUM, mono 14px. A non-USD key's native amount sits in the caption, never in the column.
- **Share of AUM.** Capital ÷ AUM, unsigned, 1dp. `—` when capital is `—`.
- **Return YTD.** The strategy's own time-weighted return from Jan 1 of the current UTC year, or from its first day if that is later. In that case the caption under the figure reads `from {formatDay(first day)}`.
- **Contribution YTD.** The strategy's share of the allocation's YTD return, in points.
  - Each day's contribution is `w_{k,t−1} × r_{k,t}` (FEATURES "Contribution to return"), and the day's contributions add up to that day's allocation return.
  - Over more than one day, plain sums of daily contributions do not add up to the compounded YTD return: two +10% days sum to 20 points but compound to +21%. So the rows are **linked**, a multi-period method that makes them add up exactly to the compounded `YTD TWR`.
  - The linking method and the stored per-strategy figures are **added by Phase 293 (PERF-01, SC-1)**. This spec fixes only the reading: the Total row's contribution equals the Total row's Return YTD, which equals the glance `YTD TWR`, because all three read the one composed series (PERF-01). A test pins the sum.
- **Priced through.** The last day the strategy has a value in the composed series.

Columns are **ruled — FQ-3 (founder, 2026-12-20): own return + contribution YTD**: both return columns, over a YTD window that matches the glance's `YTD TWR`.

**A CSV strategy's capital figure** (**ruled — FQ-4 (founder, 2026-12-20): `+ Allocation`, amount grown**). The ruled candidate is marked. The others are kept so the planner can see what was not chosen.

| Candidate (FQ-4) | Capital cell | Caption under it |
|---|---|---|
| **Ruled:** the recorded amount, grown by the strategy's uploaded returns since its allocation date | the grown amount | `From {amount} allocated {day}, grown by its uploaded returns` |
| Not chosen: the recorded amount as entered | the recorded amount | `Recorded {amount} on {day}; not updated by its returns` |
| Not chosen: no capital figure for any CSV strategy | `—` | `no capital figure` |
| No amount recorded (any candidate) | `—` | `no capital figure` |

The ruled entry route is `+ Allocation` on the allocator's own CSV strategy (the shipped flow). That is why `A-RECORD-AMOUNT` (`Record an amount for it on the Holdings tab.`) points at the Holdings tab. It is used by `allocation.aum.no-capital`, `allocation.figures.no-capital-excluded` and `allocation.risk.no-capital-excluded`.

**Total row** (600 weight label).
- Label: `Total · {m} of {n} strategies have a capital figure`; plain `Total` when `m = n`.
- Capital: the **S1 figure itself**, never the sum of the printed rows.
- Share: `100.0%`. Return YTD: the allocation's YTD TWR. Contribution: the sum of the contributions.

**Rounding caption** (caption, muted, under the table). It renders only when the printed rows do not add up to the printed total: `Rows are rounded to whole {dollars|euros}; their sum can differ from the total by at most {currency}{⌈rows ÷ 2⌉}.`
- Example (EUR view of the table above): the rows print `€454,545 + €227,273 + €400,000 + €54,545 = €1,136,363` against a total of `€1,136,364`, so the caption reads `… by at most €2.`
- The unrounded rows sum exactly to AUM (289 asserts it before the write).

**Sort.** By capital, descending. Rows with no capital figure come last, by name.

**Reads (stored fields).**

| Figure | USD | EUR |
|---|---|---|
| Capital (key) | the per-key AUM terminal in the compose payload, **added by Phase 289 (BAUM-03)**. Nearest at HEAD: `key_inputs:<id>` `payload.anchor_usd` (R1), not to be summed by the UI. | the EUR-valued terminal, **added by Phase 296 (FX-08)**. For a EUR-denominated key it equals its native EUR amount when the same fixing converted it (a test pins this). |
| Native amount, unit and rate (caption) | **added by Phase 291 (FX-02)**. Precedent at HEAD: `key_inputs` `native_unit`, `api_keys.account_currency`, `api_keys.account_balance_native` (R6). | same |
| Capital (CSV strategy) | **added by Phase 299 (CSV-01)**, on the basis the founder rules in FQ-4. Candidate inputs at HEAD: `portfolio_strategies.allocated_amount`, `portfolio_strategies.allocated_at`, and `csv_daily_returns.daily_return` by `strategy_id`. | 296 |
| Share of AUM | computed in the UI from the two stored figures (one formatter) | same |
| Return YTD (key) | `csv_daily_returns.daily_return` by `api_key_id` and `allocator_id` (`perKeyReturnsByApiKeyId`) | per-key EUR-valued returns, **added by Phase 296 (FX-08)** |
| Return YTD (CSV) | `csv_daily_returns.daily_return` by `strategy_id`, with membership **added by Phase 299 (CSV-01)** | 296 |
| Contribution YTD | **added by Phase 293 (PERF-01, SC-1)** to the compose payload | **added by Phase 296 (FX-08)** |
| Priced through | **added by Phase 289 (BAUM-01 SC-1)** for every key (R3). CSV: the latest `csv_daily_returns.date` for its `strategy_id`. | same |
| Linked strategy | `strategy_keys.strategy_id` → `strategies.name`, as `/api/keys/feeds` returns it (`KeyFeed.name`, R9). A nameless composite row prints `feeds a composite strategy`. | same |
| Converted-from date | the rule date **added by Phase 296 (FX-07)** for the 291 conversion rule | same |

**States.**

| State | Reading |
|---|---|
| A key incomplete on the latest day | Capital `—`. Amber caption: `not priced for {day}`. The key stays in the table, never in S3. The Total label counts it as not having a capital figure that day. |
| A CSV strategy with no capital figure | Capital `—` + caption `no capital figure` (CSV-01 wording). Share `—`. Return YTD shown. Contribution `—` + caption `not weighted: no capital figure` (ruled — FQ-5). With one strategy: see Place (FQ-2). |
| A CSV strategy with no return for the year yet | Return and Contribution `—`, caption `no returns uploaded this year` |
| A key with no holdings rows (e.g. a Deribit key, P-13) | an ordinary row from its terminal. Nothing in S2 reads holdings. |
| A figure withheld by the KPI gate | Return YTD is not annualized, so it is never withheld by the record-length gate. An annualized column is not part of this table. |
| AUM refused (S1 `—`) | the table is not rendered. S1's caption points at the note. |
| Terminals absent (pre-289 payload) | the table is not rendered. S1 carries the "appears after the next daily recompute" line. Never a holdings-based substitute. |
| Several strategies, all without capital figures | every Capital `—`, Total capital `—`, Return shown, Contribution `—` |

---

## S3 — Not in AUM (BAUM-03, KEY-02, KEY-04, P-10)

**Place.** Directly under S2 (or under the glance when S2 is not rendered), always expanded (CONTEXT, decided).
- Eyebrow `NOT IN AUM` (micro mono, muted), then one `<p>` per key: `text-sm text-text-secondary`, left-aligned, `max-w-prose`, no fill.
- The key label is semibold `text-text-primary` (the `DegradeLine` label segment).
- Not `role="status"`: the list is static at first render.
- Order: by key label, ascending.
- When the list is empty it does not render: no eyebrow and no empty shell.

**Each line is a degrade-registry entry** (verbatim text in §Copywriting). The reasons and their sources:

| Reason | Source (stored field) | Entry |
|---|---|---|
| Disconnected, history counted | `api_keys.disconnected_at`; the decision from `departedHistoryInclusion` (`src/lib/departed-history.ts`) | `allocation.not-in-aum.disconnected` |
| Deleted (tombstone), history counted | the tombstone state, **added by Phase 294 (KEY-02)** | `allocation.not-in-aum.deleted` |
| Departed, history excluded: unknown identity | `api_keys.history_inclusion` with the decision reason `account_unknown` (R6: the dashboard payload must carry `history_inclusion`) | `allocation.not-in-aum.history-unknown` |
| Departed, history excluded by the owner | decision reason `owner_excluded` | `allocation.not-in-aum.history-owner-excluded` |
| Departed, the same account read by another key | decision reasons `same_account_as_connected_key`, `same_account_as_later_key` and `same_account_as_earlier_key` | `allocation.not-in-aum.history-same-account` |
| Key revoked | `api_keys.sync_status = 'revoked'` | `allocation.not-in-aum.revoked` |
| Sign-in failed | `api_keys.sync_status = 'sign_in_failed'` | `allocation.not-in-aum.sign-in-failed` |
| Dust | `key_inputs` `anchor_null_reason = 'dust'`; the threshold `USD_FLOORS.dust_nav` (R10) | `allocation.not-in-aum.dust` |
| No capital | `anchor_null_reason = 'nonpositive'`, or `payload.no_capital_exited_keys[]` {`reason`, `day`} | `allocation.not-in-aum.no-capital` |
| A unit that cannot be priced (after 291: any unit other than USD-family, BTC and EUR) | `anchor_null_reason = 'native_unit'` | `allocation.not-in-aum.unit` |
| Nothing could be priced at all | `anchor_null_reason = 'native_unpriced'`; `unpriced_native_keys[]` with `reason: 'day_unknown'` | shipped `allocation.unpriced-whole`, moved here |
| Balance read failed | `anchor_null_reason = 'balance_error'` | `allocation.not-in-aum.balance-failed` |
| Capital not computable | `anchor_null_reason` in {`nonfinite`, `flow_drop`} | `allocation.not-in-aum.not-computable` |
| Failing key exited | `payload.failing_key_exits[]` {`reason`, `day`} (`failingKeyExits`) | shipped `allocation.failing-key-sync-failing`, `-read-incomplete` and `-undated`, moved here from `FailingKeyExitNote` (one fact, one sentence) |
| Same account as a counted key (suspected duplicate) | **added by Phase 295 (KEY-04)** | `allocation.not-in-aum.same-account` |

**Not on this list.** A CSV strategy with no capital figure stays in S2 as `no capital figure` (CSV-01: never dropped). A key that is incomplete on the latest day stays in S2. Neither line carries an amount, except the dust threshold, which is stated in USD in both views because the rule is a USD rule.

---

## S4 — Performance: glance, factsheet, equity curve (PERF-01..03, P-15)

**One series.** After 293, the glance's `YTD TWR`, `Sharpe` and `Max DD 12m`, the factsheet KPIs, the equity curve, the S2 Return and Contribution columns and the S7 widgets all read the one composed series:
- `allocator_equity_derived.payload.returns[].r` → `equityDailyReturns`;
- `payload.curve[]` → `equityDailyPoints`.

At HEAD the glance reads `liveBaselineMetrics` (a TypeScript blend weighted by current holdings). That is what 293 retires.

**Glance (inside `GlancePanel`).**
- Group eyebrows: `Return · USD` / `Return · EUR` and `Risk · USD` / `Risk · EUR`.
- The cells keep their labels, terms and the shipped KPI gate (`annualizedCell`).
- Values are printed at the factsheet formatter's precision, so the glance and the factsheet print identical strings for one payload (PERF-01; see row G3).
- The caption under the panel (replacing `BOOK_FIGURES_SERIES_CAPTION`):
  - USD: `Return and risk: one series for your allocation, each strategy weighted by its capital the day before. Computed {formatDayTime(computed_at)}.`
  - EUR: `Return and risk in EUR: the same series valued in euros at each day's ECB fixing. Computed {formatDayTime(computed_at)}.`
- When a CSV strategy with no capital figure is one of several (ruled — FQ-5), one more muted line: `allocation.figures.no-capital-excluded`.

**Factsheet body.**
- The mount is unchanged (`FactsheetBody` with `hideHeader`, `hideFooter` and `topSlot={equitySlot}`).
- Its freshness stamp reads `derivedCurveComputedAt`, never `analytics?.computed_at` and never the load time (PERF-03, 293).
- Annualisation follows the legs (PERF-02: 365 when any leg is crypto, 252 for an all-MT5 allocation; a CSV leg counts by `strategies.asset_class`, and an unknown class counts as crypto, 299 SC-3). The basis caption the factsheet already prints names the convention.
- In EUR, every KPI is recomputed on the EUR series, and the section stamp reads `In EUR: each day converted at that day's ECB fixing, carried over weekends and TARGET holidays.`

**Equity curve (`EquityChartWidget`).** It draws `equityDailyPoints` (USD) or the EUR-valued curve (**added by Phase 296**) as returns in percent; the chart prints no currency amount. Basis-change markers are covered in §S5.

**One strategy vs several.**
- One strategy: the series is that strategy's own (one leg needs no weight), so performance reads normally even for a CSV strategy with no capital figure. Only AUM is `—` then. S2's one row shows a contribution equal to its own return (FQ-2).
- Several: the composed series, with each strategy's contribution in S2.

**States.**

| State | Reading |
|---|---|
| History rebuilding | the shipped behaviour: Return and Risk cells `—` with the sr-only pointer, `MissingDataMessage`, and neither curve nor factsheet (198) |
| Fewer than 3 curve days | the shipped `FactsheetWarmupNote` |
| Record under the KPI gate (~3 months of total record) | the shipped `annualizedCell` withheld form, with its threshold |
| An incomplete interior day for a key | the key's history line (`allocation.unpriced-history`, extended with the input name, §Copywriting) under the glance. The day is left out for that key. Never filled. |
| A basis change inside the range | §S5 |
| EUR view, no fixing stored | Return and Risk cells `—`, and S1 carries `allocation.eur.no-fixing` |

---

## S5 — Basis-change markers (FX-07, P-7)

Stored past days are not rewritten (P-7). Each rule change this milestone makes is shown with the date it applies from.

**The rules** (dates **added by Phase 296 (FX-07)**; each date is the first day the new rule applies):

| Rule | Set by | Applies to an allocation when |
|---|---|---|
| AUM basis: each account's balance plus open profit and loss, counted once | 289 | it holds at least one key |
| EUR accounts count in USD at the ECB fixing | 291 (FX-02, FX-03) | it holds a EUR-denominated key, or a key with EUR, EURC or EURI cash |
| BTC-denominated accounts count in USD at the stored daily BTC close | 291 (FX-02) | it holds a BTC-denominated key |

A rule that applies to no key in the allocation is never shown. A CSV strategy has no venue rule.

**1. Dated list (`BasisChangeList`).**
- Place: inside the Overview `equitySlot` section, directly after `EquityChartWidget` (24px gap). `equitySlot` is passed to `FactsheetBody` as `topSlot` (`AllocationDashboardV2.tsx`), so the list renders above the factsheet body's first section and, in the not-ready warm-up branch, above `FactsheetWarmupNote`.
- Eyebrow `BASIS CHANGES`, then one `<p>` per applicable rule, oldest first, `text-sm text-text-secondary`. The date is `formatDay`, 600 weight.
  - `Dec 22, 2026 — AUM counts each account's balance plus open profit and loss once. Days before keep their stored values.`
  - `Jan 5, 2027 — EUR accounts count in USD at the ECB fixing. Before this day they were not in AUM.`
  - `Jan 5, 2027 — BTC-denominated accounts count in USD at the stored daily BTC close. Days before keep their stored values.`
- The list is the accessible carrier, and it prints. It renders whenever an applicable rule date falls inside the curve's date range, whatever zoom or period the chart shows.

**2. Chart hairlines.** These are additive and flag-gated, mirroring the shipped marks-start overlay. Like that overlay, they render nothing when the payload field is absent, so a chart with no basis change keeps its exact SVG.
- **`TimeSeriesChart`** (the factsheet's `cumulative` config; it was carved out of `FROZEN_ISLANDS` in Phase 90). `FactsheetView.tsx`'s `PerformanceCharts` draws `cumulative` in its `all` and `equity` variants (`EQUITY_CHART_KEYS`). Whether the Overview mount of `FactsheetBody` reaches it was not rendered and checked for this spec; Phase 296's plan confirms it before it relies on it:
  - a new `ChartConfig` flag `basisChanges`, set only on `key: "cumulative"`;
  - one `<g pointerEvents="none" data-testid="basis-change-marker">` per date inside the drawn range;
  - a 1px line, `stroke="var(--color-text-secondary)"`, `strokeDasharray="2 2"` (distinct from the dashed `4 3` segment seams and the solid marks-start line), from `PAD.top` to the plot bottom;
  - the label `BASIS`, Geist Mono 10px, tracking `MARKS_LABEL_TRACKING_EM`, `fill="var(--color-text-secondary)"`, on the **fourth** annotation row at `PAD.top + 50`. The rows are +11 for seams, +24 for marks start, +37 for the unit switch, then +13 each.
  - A `<title>` carries the list sentence, so an exported SVG states it.
  - Two markers closer than 24px share one label, `BASIS ×2`, and their `<title>`s are joined.
- **`EquityChart`** (Overview top slot): the same line and label, inserted where its marks-start overlay is, on the next free annotation row. This is **ruled — FQ-11 (founder, 2026-12-20): yes, line + list**. R4 measured that the file is not in `FROZEN_ISLANDS`; the frozen `TouchTooltip.tsx` and `useTapPin.ts` are not touched.
- The markers are identical in USD and EUR, because a rule date does not depend on the display currency.
- Over-time exposure charts (S6) draw no hairlines. Under the Holdings Exposure section, the same `BasisChangeList` shows only the EUR cash rule (FX-03), and only when its date falls inside those charts' range.

---

## S6 — Holdings (EXPO-01, EXPO-02, EXPO-04, FX-04, FX-05, P-11)

**Order** (CONTEXT screen map; exact order inside the tab is Claude's discretion):
1. **Exposure**: `ExposureByClass` (combined), then **Exposure by key** (`KeyExposureTable`), then `NetExposureChart` and `AllocationOverTime`.
2. **Positions**: spot table, derivatives table, one dust control. This is the only place a position is listed.
3. **Recorded allocations**: the shipped `HoldingsTable` strategy rows (`portfolio_strategies` with `allocated_amount`), moved below Positions because the tab now leads with exposure (289: "Holdings become exposure only").
   - The heading changes from `Strategies` to `Recorded allocations`, because "strategy" now names the S2 concept (P-17: a key or a CSV strategy). Two different counts under one name would break 201's one-name rule.
   - The Holdings tab badge counts the S2 strategies.
   - A recorded allocation to a marketplace strategy that is neither a key of the allocator nor a CSV strategy is **not** an S2 row and is not in AUM (**ruled — FQ-13 (founder, 2026-12-20): no, separate list**).
   - A row of this table for the allocator's own CSV strategy is the S2 CSV row's source (FQ-4).
4. Outcomes, Watchlist & Optimizer and Notes, unchanged.

**Combined exposure (`ExposureByClass`).**
- The cells are unchanged: Gross exposure, Net exposure, Long, Short, Cash, and the Spot/Derivatives bar.
- After 292, the inputs are the **live** keys' rows only (EXPO-04). A departed key's rows stay reachable behind the shipped "Show revoked-key holdings" toggle and never enter the totals.
- In a one-strategy allocation, the card's heading reads `Exposure · {key label}`.
- No exposure figure appears in S1 or S2, and no S1 or S2 figure is derived from exposure (EXPO-02).

**Exposure by key (`KeyExposureTable`, new).** It renders for every allocation that has at least one strategy (**ruled — FQ-2 (founder, 2026-12-20): "Same tables, one row"**).
- With one strategy, the table has that strategy's one row and the Total row. Every Total cell equals the row and the combined card, and the Capital Total equals S1.
- The combined card keeps its heading `Exposure · {label}`.
- A single CSV strategy's row prints Capital (or `—` + `no capital figure`) and `—` in every exposure column, with its caption.
- The rounding caption never renders for one row.

The example below shows several strategies:

```
EXPOSURE BY KEY
Key                       Capital      Gross        Net          Long         Short        Cash
OKX — Main                $500,000     $700,000     $300,000     $500,000     $200,000     $100,000
Bybit — Hedge             $250,000     $500,000     -$100,000    $200,000     $300,000     $50,000
MT5 — EUR account         $440,000     $880,000     $880,000     $880,000     $0           $0
Desk A [CSV]              $60,000      —            —            —            —            —
  no positions: daily returns uploaded as CSV
Desk B [CSV]              —            —            —            —            —            —
  no capital figure · no positions: daily returns uploaded as CSV
──────────────────────────────────────────────────────────────────────────────────────────────
Total                     $1,250,000   $2,080,000   $1,080,000   $1,580,000   $500,000     $150,000
```

- **Capital** is the S2 capital (the same stored figure, 289), in its own column, beside and never inside the exposure columns (292 goal). The Capital column's Total is the S1 AUM, under the same rounding caption rule as S2.
- **Gross, Net, Long, Short, Cash** are the per-key split of the combined card, computed by the same `exposureSnapshotFromHoldings` rule over that key's rows. The Total row prints the combined card's `totalGrossUsd`, `totalNetUsd` and `cashUsd`, and the column sums equal them (FEATURES dependency note: gross and net both add across keys when every row is valued in USD on one rule). A test pins the equality.
- A key whose positions were read and summed to zero prints `$0`. A key with no read prints `—`, as in the shipped cash rule (198).
- A CSV strategy prints `—` in every exposure column, with the caption `no positions: daily returns uploaded as CSV`. A key on a venue with no positions path (a Deribit key, P-13) prints `—` with the caption `no positions are read for this venue yet`.

**Positions.**
- The tables are unchanged apart from three things:
  - the header line becomes `Positions · read {formatDay(read day)}`. The `Allocation equity {…}` figure leaves it (R7);
  - an OKX coin-margined row and a BTC-native row print USD values with their quantity unit (FX-04, `allocator_holdings.quantity_unit`);
  - USDT- or USDC-denominated MT5 accounts appear (FX-05).
- Dust: the rule's 0.1% denominator becomes AUM in USD. The caption reads `Small positions are under $50 or under 0.1% of AUM.`
- When AUM is `—`, only the $50 test applies (the shipped fallback).

**EUR view.**
- Every money column of the combined card, the per-key table and the Value and P&L columns of Positions print in euros, converted at the fixing for that snapshot's read day.
- Each panel stamp reads `In EUR at the ECB fixing of {day}: 1 EUR = {rate} USD.`
- Entry and mark prices keep the venue's quote currency, with the column headers `Entry (USD)` and `Mark (USD)`. This is **ruled — FQ-12 (founder, 2026-12-20): stay in USD**.
- The over-time charts convert each day at that day's fixing (296).
- The dust test stays in USD, so the toggle never changes which rows are folded.

**Reads (stored fields).**

| Figure | Source |
|---|---|
| Combined card and per-key split | `holdingsSummary` (`allocator_holdings.value_usd`, `unrealized_pnl_usd`, `holding_type`, `side`, `quantity`, `quantity_unit`, `asof`, `api_key_id`) through `exposureSnapshotFromHoldings` → `ExposureSnapshot` {`totalGrossUsd`, `totalNetUsd`, `cashUsd`, `slices`, `asof`, `oldestAsof`}. The live-key filter is **added by Phase 292 (EXPO-04)**. The per-key grouping is **added by Phase 292 (EXPO-01)**. |
| Capital column | the per-key terminal, **added by Phase 289 (BAUM-03)** |
| Positions rows | `holdingsSummary` (`symbol`, `quantity`, `quantity_unit`, `mark_price_usd`, `value_usd`, `unrealized_pnl_usd`, `entry_price`, `side`, `asof`) |
| Read day | `holdingsReadDay(holdingsSummary)` (`allocations/lib/book-figures.ts`) |
| EUR values | the snapshot converted at the rate store's fixing for the read day (290 store, 296 conversion) |

---

## S7 — Risk on Overview (`#risk`; EXPO-03, PERF-02, P-15)

**Place.** Unchanged: the `<section id="risk">` after the factsheet body, heading `Risk`. A micro mono stamp sits right of the heading: `Risk · USD` or `Risk · EUR`. The EUR stamp continues `· each day converted at that day's ECB fixing`.

**Several strategies.**
- All six `RISK_WIDGETS` render: `var-expected-shortfall`, `tail-risk`, `risk-decomposition`, `alpha-beta-decomposition`, `regime-detector` and `correlation-matrix`.
- After 293, `RiskDecomposition` weights each key by its capital share the day before: the USD level from 289's terminals (EXPO-03). A key with capital and no holdings rows gets its capital weight. The widget's weight column header reads `Weight (capital share)`.
- `CorrelationMatrix` correlates each strategy's own daily returns over shared dates, CSV strategies included.

**A CSV strategy with no capital figure, among several** (**ruled — FQ-5 (founder, 2026-12-20): own row, not blended**):
- It appears in `CorrelationMatrix`.
- It is left out of `RiskDecomposition` and of every series widget, because it is not blended.
- One muted line under the decomposition: `allocation.risk.no-capital-excluded`.

**One strategy** (**ruled — FQ-2 (founder, 2026-12-20): "Same tables, one row"**). All six `RISK_WIDGETS` render.
- `risk-decomposition` draws one bar for the one strategy, at weight `100.0%` and risk contribution `100.0%`. One leg holds the whole allocation, so this holds by construction, even for a CSV strategy with no capital figure. The shipped `formatRiskContribution` prints it.
- `correlation-matrix` draws a 1×1 matrix: the strategy's label on both axes and only the diagonal cell, `1.00`, in the shipped diagonal style.
- Under the matrix, one muted caption (12px, `text-text-secondary`): `Correlations appear once your allocation holds a second strategy. Each pair needs at least 2 overlapping days of returns.` The 2-day floor is the widget's shipped overlap minimum (`CorrelationMatrix.tsx`: a pair with an overlap under 2 points keeps a null cell). Read it from the code, never retype it.
- `var-expected-shortfall`, `tail-risk`, `alpha-beta-decomposition` and `regime-detector` render on the strategy's own series.

**Reads.**
- Series widgets: `equityDailyReturns` through `bookRiskInput` (`widgets/lib/book-risk-input.ts`). In EUR, the EUR-valued returns are **added by Phase 296 (FX-08)**.
- Alpha/Beta benchmark: `benchmark_prices` (`symbol = 'BTC'`, `close_price`, `date`).
  - In the EUR view the benchmark **stays BTC in USD** (`close_price` as stored, unconverted) (**ruled — FQ-14 (founder, 2026-12-20): "BTC in USD"**, the chat correction of the earlier pick "BTC valued in EUR", which it supersedes).
  - Alpha/Beta and the factsheet's `Benchmark — vs BTC` section compare the EUR-valued allocation series against BTC in USD. The comparator label stays `vs BTC`.
  - In the EUR view, one muted caption sits under the Alpha/Beta widget and under the factsheet benchmark section: `The benchmark is BTC in USD, while your allocation's series is in EUR, so alpha and beta include the EUR/USD move.` In the USD view the caption does not render.
- Decomposition weights: **added by Phase 293 (EXPO-03)** from 289's terminals; at HEAD it reads holdings weights, which 293 retires.
- Correlation: `perKeyReturnsByApiKeyId`, plus the CSV strategies' `csv_daily_returns` by `strategy_id` (299). In EUR, per-key EUR returns (296).

**States.**
- History not ready: the shipped line `This section needs your allocation's history. See the note above.`
- Per-widget thresholds stay as shipped: VaR/ES at least 10 returns, CVaR `CVAR_MIN_OBS` 60, Regime 200 days, Alpha/Beta at least 10 paired observations. Each prints its own limitation with its threshold.
- A basis change inside the series range: one muted line under the heading, `The return series crosses a basis change on {formatDay(date)}. See Basis changes under the equity curve.` (one line, naming the latest such date).

---

## S8 — Key removal on Profile → Exchanges (KEY-01, KEY-02, KEY-03, P-10)

The dialog is the existing confirm in `AllocatorExchangeManager` (`openDeleteConfirm` → `runDeleteChecks` → `handleDeleteKey`), on `Modal`. This section specifies its copy and controls for the `allocator` and `both` roles.

The `manager`-only role (no Disconnect) keeps today's dialog title `Delete {venue}?` and its buttons, now labelled `Keep key` / `Delete key`, with three changes:
- Its body becomes `This removes the key's credentials from your account. Its history stays.`
- `DELETE_REMOVES_HISTORY_HEAD` is removed for every role, because after 294 a delete keeps the history (P-10).
- The S8.3 refusal applies in its manager form (**ruled — FQ-10 (founder, 2026-12-20): every role**).

> **2026-12-23, Phase 294:** the S8.3 allocator form, the S8.4 daily-run clause and the S8.5 subline were amended by founder ruling. A change to S8.1 paragraph 2, to the S8.4 placement on Holdings and to the S8.4 wording is proposed and awaits the founder. `294-CONTEXT.md` records both.

### S8.1 The dialog

- Title: `Remove {key label}?`
- Body, paragraph 1 (14px, `text-text-secondary`): `Disconnect stops syncing this key and keeps its credentials, so you can reconnect it. Delete key also removes its credentials; to count the account again you add a new key.`
- Body, paragraph 2: `Either way, its capital leaves AUM and its positions leave Holdings. Its history through {formatDay(today UTC)} stays in your allocation's performance.`
- Only connected key (no other live key and no capital-bearing CSV strategy): `This is your only connected key. After you remove it, My allocation shows no AUM until you connect another key.`
- The shipped feeds lines (`deleteFeedsNote`) stay where they are, unchanged, except where S8.3 replaces them.
- **Removed** (it contradicts P-10, which says nothing is erased):
  - the "Also delete {n} historical holdings" checkbox and its two help lines;
  - `DELETE_REMOVES_HISTORY`, `DELETE_REMOVES_HISTORY_HEAD` and `CASCADE_REMOVES_DERIVED_HISTORY`;
  - the body sentence `We'll stop syncing this key. Your historical holdings stay available for audit and are reflected in past performance.` (replaced by paragraph 2).
  
  A test goes RED on each removed literal before it is removed (Rule 9).
- Buttons, right-aligned:
  - `Keep key` (secondary; was `Cancel`), which closes the dialog and changes nothing;
  - `Disconnect key` (`secondary` when `Delete key` is offered, otherwise `danger`, as shipped);
  - `Delete key` (`danger`; reads `Deleting…` while in flight). It is offered to `allocator` and `both` once the feeds and holdings reads have answered and S8.3 does not apply.
- The shipped holds stay: a failed feeds read holds `Delete key` and offers `Retry check` (was `Retry`). `Disconnect key` stays available, because it is reversible.
- **The key row's own button** on Profile → Exchanges, which opens this dialog, is renamed from `Disconnect` to `Disconnect key` (**ruled — FQ-15 (founder, 2026-12-20): "Use the new labels"**). Its `aria-label` keeps the shipped form `Disconnect {venue} key`. The manager-only row button keeps `Delete key`.

### S8.2 Unknown identity and the include switch (P-10, F-6)

**When.** `departedHistoryInclusion` (`src/lib/departed-history.ts`, the twin of the worker's `departed_history_inclusion`) would return the reason `account_unknown` for this key once it has departed. It does so when `accountIdentityTokens` gives the key no account token and the owner has not set `history_inclusion = 'include'`. The dialog evaluates that same function with the key treated as departed. It never re-derives the predicate. The dialog then shows, under paragraph 2:
- the line (12px, `text-text-secondary`): `We cannot tell whether this key reads the same exchange account as another key you have connected, so its history is not included by default. Include it if it was a different account.`
- the shipped switch, inline, beside that line: `role="switch"`, `aria-label="Include this account's history"`, default OFF. This is the 2026-09-25 default, which stays.
- The switch's state is applied with the removal (294 owns the call order with `set_departed_key_history_inclusion`). After the removal, the same switch stays on the key's row in the Disconnected keys card (`renderDepartedHistory`), unchanged.

### S8.3 A key linked to a strategy (KEY-03, F-8)

**When.** The feeds read lists one or more strategies. Then `Delete key` is **not rendered**, `Disconnect key` stays, and an amber line (12px, `text-warning`) replaces the feeds loss note:
- named: `{Strategy A} uses this key, so it cannot be deleted. Disconnect it instead, or link another key to {Strategy A} on its edit page first.` For several strategies: `{A} and {B} use this key…`, then `… link another key to each of them on its edit page first.`
- nameless composite (`KeyFeed.name === null`, R9): `A composite strategy you do not manage uses this key, so it cannot be deleted. Disconnect it instead.`
- manager-only role (no Disconnect is offered, so the sentences never mention it; ruled — FQ-10):
  - named: `{Strategy A} uses this key, so it cannot be deleted. Link another key to {Strategy A} on its edit page first.`
  - several: `{A} and {B} use this key, so it cannot be deleted. Link another key to each of them on its edit page first.`
  - nameless composite: `A composite strategy you do not manage uses this key, so it cannot be deleted. Use the contact form to have it checked.`

If the server refuses a delete anyway (a strategy linked after the read), the same sentence appears as the dialog's `role="alert"` error. It is amber, never red, because the refusal is recoverable.

### S8.4 Pending recompute note (KEY-01)

**When.** After a disconnect, delete or reconnect returns, and until the recompute it enqueued finishes. It shows in two places:
- under the key's row on Profile → Exchanges;
- on My allocation, above the glance panel on Overview and above Exposure on Holdings.

It is one muted `role="status"` paragraph, never a spinner and never a relative age.
- `allocation.recompute.pending`: `Recomputing your allocation since {formatDayTime(enqueued_at)}, after {key label} was {disconnected|deleted|reconnected}. The figures on this page are from {formatDayTime(computed_at)}, before that change. New figures replace them when the recompute finishes, and at the latest after the daily recompute that starts at {schedule time} UTC on {formatDay(next run day)}. Reload this page to see the latest status.`
- `allocation.recompute.failed`: `The recompute after {key label} was {disconnected|deleted|reconnected} on {formatDayTime(enqueued_at)} did not finish. The figures on this page are from {formatDayTime(computed_at)}. The daily recompute at {schedule time} UTC on {formatDay(next run day)} computes them again. Use the contact form to have it checked.`
- When several changes are pending, one line per change, by enqueue time.
- The note disappears when `computed_at` is later than the change's enqueue time.

**Reads.**
- Enqueue time and job state: **added by Phase 294 (KEY-01)**.
- `computed_at`: `derivedCurveComputedAt`.
- `{schedule time}`: one constant pinned against the `derive-allocator-key-dailies` cron schedule by a test (294). Research measured `40 0 * * *`. It is never typed into copy unsourced.

### S8.5 The tombstone row (KEY-02)

- A deleted key stays in the **Disconnected keys** card. The card's heading becomes `Disconnected and deleted keys` when at least one tombstone exists.
- The row shows the key label, a `Deleted` badge (Badge ladder, 4px radius, micro, `text-text-secondary` on `bg-track`: the neutral data-state chip rule), and the caption `Deleted {formatDay(day)} · credentials removed · history kept`.
- The shipped departed-history line and switch stay. There is no `Reconnect` and no `Sync now`, because no credentials remain.
- Source: the tombstone state and its day, **added by Phase 294 (KEY-02)**.

---

## S9 — Profile → Exchanges key row (BAUM-04, BAUM-05; inclusion **ruled — FQ-8 (founder, 2026-12-20): in this spec**)

The balance segment of `balanceSegment()` reads the same per-key terminal as S2, so a key's balance agrees with its contribution (BAUM-04). The stored field is **added by Phase 289 (BAUM-04)**. At HEAD the row reads `api_keys.account_balance_usdt`, `account_balance_native`, `account_balance_usdt_close_date` and `account_currency`.

| Key | Balance segment (micro caption line, as shipped) | Basis line (12px, new) |
|---|---|---|
| USD-family | ` · Balance $500,000 · as of Mar 15, 2027` | `Counted in AUM as account equity: balance plus open profit and loss.` (muted) |
| EUR-denominated | ` · Balance €400,000 · ≈ $440,000 at the ECB fixing of Mar 15, 2027` | the same muted line |
| BTC-denominated | ` · Balance 0.5000 BTC · ≈ $50,000 at Mar 15, 2027 close` (shipped form) | the same muted line |
| EUR, no fixing within the carry limit | ` · Balance €400,000` with `title="No USD value yet: no ECB fixing from that day or the {N} days before it is stored."` | the same muted line |
| Wallet-only basis (the unrealised-PnL read failed, BAUM-05) | ` · Balance $480,000 · as of Mar 15, 2027` | amber: `Counted in AUM as wallet balance only: open profit and loss could not be read on Mar 15, 2027.` |
| Departed or deleted | no balance (shipped rule: nothing dates a departed key's last good read) | none |
| Never read | ` · Balance —` | none |

- The shipped "Balance shown on {label}" rule for one account read through several keys stays.
- The row does **not** follow the My allocation toggle. It is not a portfolio screen, and it always shows the native amount and its USD value.
- The `{N}` in the title is the carry limit Phase 290 sets (P-4: about 4 days), read from its constant, never typed.

---

## EUR view rules (P-4, P-15, FX-08)

1. **Point-in-time amounts** (S1, S2 capital, S6 snapshot and Positions values) convert at the fixing for their own valuation or read day. The rate read returns the latest fixing at or before that day and stamps that fixing's own date (P-4, 290 SC-3). Stamp: `In EUR at the ECB fixing of {fixing day}: 1 EUR = {rate} USD.` The fixing day can be earlier than the valuation day (a weekend or a TARGET holiday). The stamp says so by showing its own date.
2. **Series** (the curve, returns, every S4 and S7 percentage, S2 Return and Contribution) are recomputed on the EUR-valued series: each day is converted at that day's fixing. EUR/USD moves therefore show in EUR performance (P-15 as amended). Stamp: `In EUR: each day converted at that day's ECB fixing, carried over weekends and TARGET holidays.`
3. **Incomplete days differ by view.**
   - In the USD view, a day is incomplete only for a key that needs a rate or price it lacks: a EUR key with no fixing within the carry limit, or a BTC key with no stored close.
   - In the EUR view, a day whose fixing is older than the carry limit is incomplete for **every** key, because every amount needs the fixing. The S1 line then reads `allocation.eur.fixing-stale`.
4. **No fallback.** Never a 1:1 rate, never a carry past the limit, never a silent drop (P-4). A figure that cannot be converted prints `—`.
5. **Orientation and precision.** USD per 1 EUR, 4 decimals (FQ-9).

---

## Superseded and re-pointed rows

These rows of earlier contracts change. Rule 7: one side is picked, and the other is flagged here.

| # | Earlier contract or code | Now | Why |
|---|---|---|---|
| G1 | 198: glance Holdings group, cell `Book equity` (shipped label `Allocation equity`) = `bookEquityUsd` | removed. AUM is the S1 row (curve last point). A `Strategies` count cell takes its place. | BAUM-01, EXPO-02, 289 goal |
| G2 | 198: Positions header `Book equity {formatUsd} · read {day}` (shipped `Allocation equity …`) | `Positions · read {day}` | 289: the holdings sum stops standing as AUM |
| G3 | 198 OQ-9 / TRUST-04: the glance's YTD TWR and Max DD print at 2dp, for byte parity with the Scenario live strip | the glance prints at the factsheet's 1-decimal precision and must equal the factsheet (PERF-01). **This supersedes Phase 198 OQ-9 / TRUST-04's 2-decimal byte match with the Scenario live strip, by founder ruling 2026-12-20 ("1 decimal, match factsheet").** Scenario's live strip is out of scope; whether 293 moves it onto the same series is 293's plan decision, recorded there. | PERF-01 is the newer, binding requirement; the Numbers Contract asks for 1dp; founder ruling 2026-12-20 |
| G4 | `DUST_RULE_CAPTION`: `… under 0.1% of allocation equity.` | `Small positions are under $50 or under 0.1% of AUM.` (denominator: AUM in USD) | R7 |
| G5 | `AddAllocationFlow` share line `≈ {p}% of your allocation equity ({X}).` | `≈ {p}% of your AUM ({AUM in USD}).` Not rendered when AUM is `—`. | R7 |
| G6 | `BOOK_FIGURES_SERIES_CAPTION` `Return and risk: live allocation, blended from each key's daily returns.` | the S4 caption | PERF-01 (one composed series) |
| G7 | `FailingKeyExitNote` on Overview | its three registry entries render in S3 | one fact, one sentence |
| G8 | `allocation.unpriced-dated` (UnpricedAccountNote, dated kind) | `allocation.aum.incomplete` in S1 | one fact, one sentence; the latest-day fact belongs to the headline (P-9) |
| G9 | Delete dialog cascade box and history-loss copy | removed (§S8.1) | P-10, F-6: nothing is erased |
| G10 | DESIGN.md lint-scope paragraph calling `EquityChart` frozen | corrected in DESIGN.md in Phase 288's own PR (2026-12-20, after the founder's approval), together with the euro row in the Numbers Contract (FQ-9) | measured `FROZEN_ISLANDS` |
| G11 | `HoldingsTable` heading `Strategies`; the Holdings tab badge counts `props.strategies` (`AllocationsTabs.tsx`, `holdingsCount`) | heading `Recorded allocations`; the badge counts S2 strategies (ruled — FQ-13) | one name per concept (201): "strategy" is the P-17 concept |
| G12 | Manager-only dialog body `This removes the key from your account. A strategy that uses it can no longer read its exchange.` and `DELETE_REMOVES_HISTORY_HEAD` | `This removes the key's credentials from your account. Its history stays.` (§S8) | P-10; KEY-03 refuses a linked key, so the second sentence no longer describes a reachable delete |

---

## Acceptance matrix (SC-1..SC-3)

Every cell is filled. "n/a" is followed by its reason. Section ids point to the contract above.

| Screen / element | 1 strategy (key) | 1 strategy (CSV) | several (keys) | several (keys + CSV, incl. CSV with no capital) | USD | EUR | incomplete day | basis-change date | empty / refused |
|---|---|---|---|---|---|---|---|---|---|
| AUM headline + as-of | figure + `OKX — Main is the only strategy in your allocation.` (S1) | with capital: figure + name + pill. Without: `—` + `allocation.aum.no-capital` (S1). | figure + `{n} strategies` (S1) | figure + `{n} strategies · {m} counted in AUM`; the no-capital row explains itself in S2 | `formatUsd`, from `payload.curve[last].equity_usd`; stamp from `computed_at` | `formatEur` + `In EUR at the ECB fixing of {day}: 1 EUR = {rate} USD.` (290 store, 296 series) | amber `allocation.aum.incomplete` naming key and input; EUR: `allocation.eur.fixing-stale` | n/a: the headline is the latest day, which is always on the newest basis. The change is dated in S5. | rebuilding or untrustworthy: `—` + `AUM appears with your allocation's history. See the note below.`; no key: shipped `EmptyState` |
| Per-strategy breakdown | one row + Total row = S1; Share `100.0%`; contribution = own return (FQ-2) | one row with its pill + Total row; no capital: Capital and Total `—`, return shown, contribution = own return (FQ-2) | table with Capital, Share, Return YTD, Contribution YTD, Priced through; Total = S1 (S2) | CSV rows with the pill; no capital: `—` + `no capital figure`, contribution `—` + `not weighted: no capital figure` (FQ-5) | whole dollars; native amount and rate in the caption for non-USD keys | whole euros; returns and contributions on the EUR series; rounding caption when rows ≠ total | the affected row: Capital `—` + amber `not priced for {day}`; it stays in the table | caption `counted in USD from {date}` on a key that entered AUM by the 291 rule | not rendered when AUM is `—`; pre-289 payload: S1 line `The breakdown by strategy appears after the next daily recompute.` |
| "Not in AUM" list | rendered when entries exist (e.g. an old departed key) | rendered when entries exist; the CSV strategy itself is never listed | one line per key with its reason (S3 table) | as several. A no-capital CSV is never listed: it stays in S2 (CSV-01). | lines carry no amount; dust threshold in USD | same lines; dust threshold still in USD (a USD rule) | n/a: an incomplete key stays in S2 and is not "not in AUM" | n/a: the list states the latest day only; past basis changes are in S5 | empty: not rendered (no eyebrow, no shell) |
| Book performance (glance + factsheet + equity chart) | that key's own series; S2's one-row contribution equals its own return (FQ-2) | the CSV strategy's own returns (one leg needs no weight, even with no capital) | one composed series on glance, factsheet and curve; contributions in S2 (S4) | composed series without the no-capital CSV + `allocation.figures.no-capital-excluded` (FQ-5) | `Return · USD`; factsheet 1dp; stamp `computed_at` | `Return · EUR`; every KPI recomputed on the EUR series; series stamp | interior day left out for that key, named by `allocation.unpriced-history` (extended); never filled | S5 hairlines on both charts + `BasisChangeList` | rebuilding: shipped `—` cells + `MissingDataMessage`; under 3 days: `FactsheetWarmupNote`; KPI gate: `annualizedCell` withheld |
| Holdings: combined exposure | card over that key; heading `Exposure · OKX — Main` | no positions: cells `—` + `no positions: daily returns uploaded as CSV` | card over live keys only (EXPO-04) | as several; CSV strategies add nothing and are named in S6's per-key table | `formatUsd` | `formatEur` at the read day's fixing + stamp | a price-gap row keeps the shipped `No price`; a EUR cash row with no fixing prints `—` | over-time charts: `BasisChangeList` for the FX-03 cash rule only; the card is a current snapshot, so it has no marker | no live positions: the shipped honest-empty copy; departed rows only behind "Show revoked-key holdings" |
| Holdings: per-key exposure | one row + Total row; Totals equal the row and the combined card (FQ-2) | one row: Capital (or `—` + `no capital figure`), exposure `—` + `no positions: daily returns uploaded as CSV`, + Total row (FQ-2) | `KeyExposureTable`; columns sum to the combined card (S6) | CSV rows: Capital + `—` exposure + caption; no capital: `—` everywhere + `no capital figure` | `formatUsd`; Capital Total = AUM | `formatEur` + stamp | the affected key's Capital `—` (as S2); exposure cells keep their own price-gap rule | n/a: a current snapshot restates no past day | key read with zero positions: `$0`; key not read: `—`; Deribit key: `—` + `no positions are read for this venue yet` |
| Holdings: positions | shipped tables; header `Positions · read {day}` | not rendered; one line `No positions are read for a CSV strategy.` | shipped per-key rows | as several; CSV strategies are not listed | shipped formatters | Value and P&L in EUR; Entry and Mark stay `(USD)` (FQ-12) | shipped `No price` / `—` price-gap rows | n/a: current positions restate no past day | shipped empty copy per table; dust control hidden when n = 0 |
| Risk section `#risk` | all six widgets: decomposition one bar at weight and risk contribution `100.0%`; correlation 1×1 diagonal `1.00` + `Correlations appear once your allocation holds a second strategy. …` (FQ-2) | same as one key, on the CSV series | six widgets; decomposition by capital share (EXPO-03) | the no-capital CSV is in the correlation, out of the decomposition, + `allocation.risk.no-capital-excluded` (FQ-5) | `Risk · USD` | `Risk · EUR`, recomputed on the EUR series; Alpha/Beta against BTC in USD + the mismatch caption (FQ-14) | days left out per key are named in S4's history line; no extra line here | one line `The return series crosses a basis change on {date}. …` | history not ready: shipped line; per-widget thresholds as shipped |
| USD/EUR toggle | same control | same control | same control | same control | default; every S1–S7 figure in USD | every S1–S7 figure in EUR; Scenario stays USD + note (FQ-6); this visit only (FQ-7) | stale fixing: EUR latest-day figures `—` + `allocation.eur.fixing-stale` | n/a: the toggle changes display currency, not a stored rule | no fixing stored: EUR selectable, figures `—` + `allocation.eur.no-fixing`; Scenario: not rendered |
| Basis-change markers | markers for the rules that apply to that key | none: a CSV strategy has no venue rule; any applicable key rule still shows | every applicable rule (S5 table) | as several | list sentences + hairlines | the same markers (a rule date does not depend on currency) | n/a: a marker is a rule date, not a data gap | this is the element (S5) | no applicable rule in range: no list, no hairline |
| Delete dialog + include switch | S8.1 + the only-key sentence | n/a: a CSV strategy has no key; it is removed with the shipped `Remove allocation…` confirm on Holdings | S8.1–S8.3 | as several | n/a: the dialog prints no money figure (only the holdings count) | n/a: as USD | n/a: removal does not depend on a day's data | n/a: removal is not a rule change; history through the day is kept | refused: S8.3 amber line, no `Delete key`; feeds read failed: `Delete key` held + `Retry check` |
| Pending-recompute note | `allocation.recompute.pending` on Profile and My allocation | n/a: a CSV strategy has no key lifecycle | as one key, one line per change | as several | the note prints times, not amounts | the same note | n/a: the note dates a recompute, not a data day | n/a: as previous | recompute failed: `allocation.recompute.failed` |
| Key-list row (Profile → Exchanges; FQ-8 ruled in) | S9 balance + basis line | n/a: a CSV strategy has no key row | S9 per key; the shared-account "Balance shown on …" rule stays | as several | USD amount + `as of {day}` | n/a: the row does not follow the toggle; a EUR key shows `€… · ≈ $… at the ECB fixing of {day}` | EUR with no fixing: native only + the `title` reason | n/a: the row shows the current basis by name (account equity, or wallet only) | departed: no balance; never read: `Balance —` |

---

## Copywriting Contract

Voice: declarative, sentence case, active voice, a number wherever one exists, each limitation stated with its threshold, no exclamation marks (DESIGN.md Voice, AI-Slop Ban). Every degrade sentence goes through the registry (`src/lib/degrade-warnings.ts`) and renders through `DegradeLine`. The lines below are the **verbatim target lines** that each new registry id and action id quotes as its origin (the closed-vocabulary rule).

| Element | Copy |
|---------|------|
| Primary CTA | No new primary CTA. Shipped `+ Allocation` (header) stays. The S8 action labels are `Keep key`, `Disconnect key`, `Delete key` and `Retry check`. The key row's button is `Disconnect key` (FQ-15). |
| Toggle | `USD` / `EUR`; `aria-label="Currency"`; announcement `Figures shown in EUR at the ECB fixing of {day}.` / `Figures shown in USD.` |
| S1 eyebrow and term | `AUM`; `aum` term, `allocation` context: `The capital in your allocation's accounts, in the currency shown. Each account counts its balance plus open profit and loss once. The notional of a derivative position is exposure, not capital, and never counts.` |
| S1 stamp | `As of {day} · computed {day, HH:MM UTC}` |
| S1 strategy line | `{n} strategies · {m} counted in AUM` / `{n} strategies` / `{label} is the only strategy in your allocation.` |
| S1 refused (empty state heading) | `—` + `AUM appears with your allocation's history. See the note below.` |
| S1 no capital (empty state body) | `allocation.aum.no-capital`: `{names} {has|have} no capital figure, so your allocation has no AUM yet. ` + A-RECORD-AMOUNT |
| S1 pre-289 | `The breakdown by strategy appears after the next daily recompute.` |
| Error state (incomplete latest day, EUR rate) | `allocation.aum.incomplete`: `{day} is incomplete: the AUM leaves out {labels} for that day, because no ECB fixing from that day or the {N} days before it is stored. ` + A-WAIT-FIXING (`It is priced once an ECB fixing for that day is stored.`). `{N}` is Phase 290's carry-limit constant. |
| Error state (incomplete latest day, BTC close) | `allocation.aum.incomplete-btc`: `{day} is incomplete: the AUM leaves out {labels} for that day, because no BTC close is stored for that day. ` + shipped A-WAIT-CLOSE (`It is priced once that day's BTC close is stored.`). When both inputs are missing on the same day, both sentences render, EUR first. |
| EUR stale fixing | `allocation.eur.fixing-stale`: `In EUR, {day} is incomplete for every account: the newest ECB fixing is from {fixing day}, more than {N} days earlier. ` + A-WAIT-FIXING-ANY |
| EUR no fixing | `allocation.eur.no-fixing`: `No ECB fixing is stored yet, so no figure can be shown in EUR. ` + A-WAIT-FIXING-ANY |
| EUR stamps | `In EUR at the ECB fixing of {day}: 1 EUR = {rate} USD.` / `In EUR: each day converted at that day's ECB fixing, carried over weekends and TARGET holidays.` |
| S2 heading and captions | `AUM by strategy`; `no capital figure`; `not weighted: no capital figure`; `not priced for {day}`; `from {day}`; `no returns uploaded this year`; `feeds {strategy}` / `feeds a composite strategy`; `counted in USD from {date}`; `From {amount} allocated {day}, grown by its uploaded returns` (FQ-4); `Total · {m} of {n} strategies have a capital figure`; `Rows are rounded to whole {dollars|euros}; their sum can differ from the total by at most {amount}.` |
| Wallet-only basis | `Counted as wallet balance only: open profit and loss could not be read on {day}.` (S2) / `Counted in AUM as wallet balance only: open profit and loss could not be read on {day}.` (S9) |
| S3 eyebrow | `Not in AUM` (rendered uppercase) |
| S3 `allocation.not-in-aum.disconnected` | `{label}: disconnected {day}. Its history through that day stays in your allocation's performance. ` + A-RECONNECT-TO-COUNT |
| S3 `.deleted` | `{label}: deleted {day}, and its credentials are removed. Its history through that day stays in your allocation's performance. ` + A-READD-TO-COUNT |
| S3 `.history-unknown` | `{label}: {disconnected|deleted} {day}. Its history is not included, because we cannot tell whether it read the same exchange account as a key you still have connected. ` + A-INCLUDE-IF-DIFFERENT |
| S3 `.history-owner-excluded` | `{label}: {disconnected|deleted} {day}. You excluded its history. ` + A-INCLUDE-HISTORY |
| S3 `.history-same-account` | `{label}: {disconnected|deleted} {day}. Its history is not included over the days another key read the same exchange account. ` + shipped A-CHECK-IT |
| S3 `.revoked` | `{label}: the exchange no longer accepts this key, so its capital is not counted. ` + shipped A-READD-KEY |
| S3 `.sign-in-failed` | `{label}: the exchange refused its credentials, so its capital is not counted. ` + shipped A-UPDATE-CREDENTIALS |
| S3 `.dust` | `{label}: holds {formatUsd(USD_FLOORS.dust_nav)} or less, so it is left out as dust. ` + shipped A-CHECK-IT |
| S3 `.no-capital` | `{label}: no capital since {day}: the account's equity is zero or below. ` + shipped A-CHECK-IT |
| S3 `.unit` | `{label}: its account is in {unit}, which we cannot price in USD. ` + shipped A-CONTACT-CHECK |
| S3 `.balance-failed` | `{label}: its latest balance read failed, so its capital is not known. ` + shipped A-WAIT-SYNC |
| S3 `.not-computable` | `{label}: its capital could not be computed from its latest read. ` + shipped A-CONTACT-CHECK |
| S3 `.same-account` | `{label}: reads the same exchange account as {other label}, which is counted, so the account is counted once. ` + A-CONTACT-IF-DIFFERENT |
| S3 moved entries | shipped `allocation.unpriced-whole`, `allocation.failing-key-sync-failing`, `-read-incomplete` and `-undated`, verbatim |
| S4 caption | `Return and risk: one series for your allocation, each strategy weighted by its capital the day before. Computed {day, HH:MM UTC}.` / EUR: `Return and risk in EUR: the same series valued in euros at each day's ECB fixing. Computed {day, HH:MM UTC}.` |
| S4 `allocation.figures.no-capital-excluded` | `{names} {is|are} not in these return and risk figures: {it has|they have} no capital figure. ` + A-RECORD-AMOUNT |
| S4 history line (extends shipped `allocation.unpriced-history`) | `The equity history leaves out {label} on {n} {day|days}: no {BTC close|ECB fixing} is stored for {that day|those days}, so it could not be priced in USD. ` + A-WAIT-CLOSE / A-WAIT-FIXING |
| S5 eyebrow and lines | `Basis changes`; `{day} — AUM counts each account's balance plus open profit and loss once. Days before keep their stored values.`; `{day} — EUR accounts count in USD at the ECB fixing. Before this day they were not in AUM.`; `{day} — BTC-denominated accounts count in USD at the stored daily BTC close. Days before keep their stored values.`; chart label `BASIS` / `BASIS ×{n}` |
| S6 | `Exposure by key`; `Exposure · {label}`; `no positions: daily returns uploaded as CSV`; `no positions are read for this venue yet`; `No positions are read for a CSV strategy.`; `Positions · read {day}`; `Entry (USD)`, `Mark (USD)`; dust `Small positions are under $50 or under 0.1% of AUM.` |
| S7 | stamp `Risk · USD` / `Risk · EUR · each day converted at that day's ECB fixing`; `Weight (capital share)`; one strategy: `Correlations appear once your allocation holds a second strategy. Each pair needs at least 2 overlapping days of returns.`; `allocation.risk.no-capital-excluded`: `{names} {is|are} not in the decomposition: {it has|they have} no capital figure, so no weight. ` + A-RECORD-AMOUNT; `The return series crosses a basis change on {day}. See Basis changes under the equity curve.` |
| Scenario note | `Scenario figures are in USD. The currency choice applies to Overview and Holdings.` |
| Destructive confirmation (S8) | Title `Remove {label}?`. Body: `Disconnect stops syncing this key and keeps its credentials, so you can reconnect it. Delete key also removes its credentials; to count the account again you add a new key.` / `Either way, its capital leaves AUM and its positions leave Holdings. Its history through {day} stays in your allocation's performance.` / only key: `This is your only connected key. After you remove it, My allocation shows no AUM until you connect another key.` / unknown identity: `We cannot tell whether this key reads the same exchange account as another key you have connected, so its history is not included by default. Include it if it was a different account.` Buttons: `Keep key`, `Disconnect key` (`Disconnecting…`), `Delete key` (`Deleting…`); after a failed check, `Retry check`. |
| S8 refusal (allocator, both) | `{Strategy} uses this key, so it cannot be deleted. Disconnect it instead, or link another key to {Strategy} on its edit page first.` / `{A} and {B} use this key, so it cannot be deleted. Disconnect it instead, or link another key to each of them on its edit page first.` / `A composite strategy you do not manage uses this key, so it cannot be deleted. Disconnect it instead.` |
| S8 refusal (manager-only, FQ-10) | `{Strategy} uses this key, so it cannot be deleted. Link another key to {Strategy} on its edit page first.` / `{A} and {B} use this key, so it cannot be deleted. Link another key to each of them on its edit page first.` / `A composite strategy you do not manage uses this key, so it cannot be deleted. Use the contact form to have it checked.` |
| S8 manager-only body | `This removes the key's credentials from your account. Its history stays.` |
| S6 Holdings heading | `Recorded allocations` (was `Strategies`; FQ-13) |
| S7 / factsheet EUR benchmark | label stays `vs BTC`; EUR-view caption `The benchmark is BTC in USD, while your allocation's series is in EUR, so alpha and beta include the EUR/USD move.` (FQ-14) |
| S2 CSV capital captions (FQ-4) | `From {amount} allocated {day}, grown by its uploaded returns` / `Recorded {amount} on {day}; not updated by its returns` / `no capital figure` |
| S8.4 | `allocation.recompute.pending` and `allocation.recompute.failed`, verbatim in §S8.4 (pending ends with shipped A-OWNER-RELOAD, failed with shipped A-CONTACT-CHECK) |
| S8.5 | `Disconnected and deleted keys`; badge `Deleted`; `Deleted {day} · credentials removed · history kept` |
| S9 | the balance and basis lines in §S9 |

**New action ids** (closed vocabulary; origin: this UI-SPEC, the rows above):

| Id | Sentence | Link |
|---|---|---|
| `A-WAIT-FIXING` | `It is priced once an ECB fixing for that day is stored.` | none |
| `A-WAIT-FIXING-ANY` | `Amounts appear in EUR once a newer ECB fixing is stored.` | none |
| `A-RECONNECT-TO-COUNT` | `Reconnect it on the Exchanges page to count it again.` | exchanges, phrase `Exchanges page` |
| `A-READD-TO-COUNT` | `Add the key again on the Exchanges page to count it again.` | exchanges, phrase `Exchanges page` |
| `A-INCLUDE-IF-DIFFERENT` | `Include its history on the Exchanges page if it was a different account.` | exchanges, phrase `Exchanges page` |
| `A-INCLUDE-HISTORY` | `Include its history again on the Exchanges page.` | exchanges, phrase `Exchanges page` |
| `A-CONTACT-IF-DIFFERENT` | `If they are different accounts, use the contact form to have it checked.` | contact, phrase `contact form` |
| `A-RECORD-AMOUNT` | `Record an amount for it on the Holdings tab.` | none. Adding a `holdings` link kind to `ActionLink` is the planner's call; plain text is correct until then. |

**Copy that leaves the page** (each one goes RED in a test before it is removed, Rule 9):
- the glance cell label `Allocation equity` and the Positions header's `Allocation equity {…}`;
- `of your allocation equity` (share line);
- `under 0.1% of allocation equity` (dust caption);
- `Return and risk: live allocation, blended from each key's daily returns.`;
- `Deleting also removes this account's history.` and its `Disconnect instead to keep it.` form;
- `If this is your last key, your allocator equity history built from it (the equity curve and its inputs) is deleted too.`;
- `Also delete {n} historical holding(s) from this key`, with both of its help lines;
- `We'll stop syncing this key. Your historical holdings stay available for audit and are reflected in past performance.`;
- the `Disconnect {venue}?` title for the allocator and both roles;
- the manager-only body `This removes the key from your account. A strategy that uses it can no longer read its exchange.`;
- the Holdings table heading `Strategies` (FQ-13);
- the removal dialog's button labels `Cancel`, `Disconnect` and `Retry` (now `Keep key`, `Disconnect key` and `Retry check`);
- the key row's button label `Disconnect` on Profile → Exchanges (now `Disconnect key`, FQ-15).

---

## Responsive and accessibility

- `AumRow` stacks its stamp under the figure below `@lg` of the panel's own container, never on a viewport breakpoint (the `@container` host sits on a separate ancestor, the shipped `GlancePanel` rule).
- S2 and S6 tables sit in `ResponsiveTable` and scroll inside their own region. `#main-content` never scrolls sideways at 320px (`e2e/reflow-sweep-authed.spec.ts` covers `/allocations`; add the EUR state, a one-strategy fixture and a several-strategy fixture).
- Table semantics: `<th scope="col">` headers. The Total row is `<tfoot>` with a `<th scope="row">Total</th>`. A `—` cell carries sr-only text naming why (`no capital figure`, `not priced for {day}`).
- The toggle is a WAI-ARIA radiogroup: arrow keys move the selection, focus is visible (`outline-accent`), and segments are at least 44px tall below `md`.
- Chart markers are `aria-hidden` inside the SVG. `BasisChangeList` is the accessible and printable carrier.
- Live regions: `LiveRegion` (polite) for the toggle announcement. `RecomputeNote` is `role="status"`. The S8 server refusal is `role="alert"` inside the dialog.
- Dialog focus: on open, `Keep key`. Esc closes unless a request is in flight. Focus returns to the row's `Disconnect key` button (renamed from `Disconnect`, FQ-15).
- axe: `/allocations` (Overview and Holdings, USD and EUR, one and several strategies) and `/profile?tab=exchanges` with the dialog open must report zero `wcag2a`, `wcag2aa` and `best-practice` violations.
- Contrast: amber text `#B45309` on white is 5.05:1, and on `bg-warning/5` 4.56:1. The `Deleted` chip is `text-text-secondary` on `bg-track` at 6.87:1.

---

## UI Considerations

Written by the step 9.5 UI-consideration probe after the checker verified the spec (`ui-consideration-probe.cjs` over 13 elements, S0–S9). The probe proposed 64 applicable categories and left S1, S4, S7 and S8.4 unclassified. Under the `--auto` convention (the founder cannot be asked from the phase agent) their kinds were authored by hand in this table as data displays (empty, loading, error, populated, partial; S8.4 as a status message: populated, error); the engine was not re-run with an `elements` override for them. Every row below is resolved. An `explicit` row states a truth a test can check. A `backstop` row needs a held-out or visual check, and the verifier routes each one with no wired evidence to `human_needed`. Copy for empty and error states lives in the Copywriting Contract, and these rows point at it.

| Element | Category | Status | Verification | Resolution / reason |
|---|---|---|---|---|
| S0 toggle | loading | resolved | explicit | Both currencies arrive in the server payload, so switching makes no request and has no loading state. |
| S0 toggle | error | resolved | explicit | A stale or missing fixing never disables the toggle; EUR figures print `—` with `allocation.eur.fixing-stale` or `allocation.eur.no-fixing`. |
| S0 toggle | overflow | resolved | explicit | The control holds exactly two fixed three-letter labels and never grows; a test pins the two labels. |
| S0 toggle | long-text | resolved | explicit | The labels are the fixed strings `USD` and `EUR`; no user or payload text enters the control. |
| S1 AUM headline | empty | resolved | explicit | No eligible key: the shipped `EmptyState` replaces the glance and no AUM row renders. |
| S1 AUM headline | loading | resolved | explicit | Server-rendered from the payload; the route's shipped `loading.tsx` skeleton covers navigation. No client loading state. |
| S1 AUM headline | error | resolved | explicit | A rebuilding or untrustworthy curve prints `—` and `AUM appears with your allocation's history. See the note below.`; never the holdings sum. |
| S1 AUM headline | populated | resolved | explicit | The figure equals `payload.curve[last].equity_usd`; the stamp shows `As of {day} · computed {computed_at}`. |
| S1 AUM headline | partial | resolved | explicit | A latest day incomplete for a key prints that day's figure and the amber `allocation.aum.incomplete` line naming the key and the input. |
| S2 AUM by strategy | empty | resolved | explicit | Not rendered for a refused AUM or a pre-289 payload, which shows the S1 recompute line; a one-strategy allocation renders one row and the Total row (FQ-2). |
| S2 AUM by strategy | loading | resolved | explicit | Server-rendered with the page; no client loading state. |
| S2 AUM by strategy | error | resolved | explicit | Terminals absent or AUM refused: the table is not rendered and S1 says why; never a holdings-based substitute. |
| S2 AUM by strategy | populated | resolved | explicit | One row per key and per CSV strategy; the Total capital is the S1 figure and the Total contribution equals the glance YTD TWR. |
| S2 AUM by strategy | partial | resolved | explicit | No-capital CSV: `—` + `no capital figure`, contribution `—` + `not weighted: no capital figure`. Incomplete key: `—` + amber `not priced for {day}`. |
| S2 AUM by strategy | overflow | resolved | backstop | The table scrolls inside `ResponsiveTable`; `#main-content` never scrolls sideways at 320px (reflow sweep with a several-strategy fixture). |
| S2 AUM by strategy | zero-one-many | resolved | explicit | Zero capital-bearing rows: Total capital `—`. One strategy: one row + Total row equal to S1, contribution equal to own return, no rounding caption (FQ-2). Many: sorted by capital, no-capital rows last by name. |
| S3 Not in AUM | empty | resolved | explicit | No entries: the section does not render, no eyebrow and no empty shell. |
| S3 Not in AUM | loading | resolved | explicit | Static at first render from the payload; not a live region. |
| S3 Not in AUM | error | resolved | explicit | Each reason is a registry line; a reason the registry lacks is a test failure, never a blank line. |
| S3 Not in AUM | populated | resolved | explicit | One registry line per key with its reason, sorted by key label. |
| S3 Not in AUM | partial | resolved | explicit | A key incomplete on the latest day and a no-capital CSV strategy are never listed here; they stay in S2. |
| S3 Not in AUM | overflow | resolved | backstop | Lines wrap within `max-w-prose`; verified visually at 320px. |
| S3 Not in AUM | zero-one-many | resolved | explicit | One line per key; the same-account line names both keys. |
| S4 Performance | empty | resolved | explicit | Rebuilding: shipped `—` cells and `MissingDataMessage`. Fewer than 3 curve days: `FactsheetWarmupNote`. Under the KPI gate: `annualizedCell` withheld form. |
| S4 Performance | loading | resolved | explicit | Server-rendered; the factsheet's deferred panels keep their shipped placeholders. |
| S4 Performance | error | resolved | explicit | No compute time: the factsheet stamp says so, never the page load time (PERF-03). |
| S4 Performance | populated | resolved | explicit | The glance and the factsheet print identical strings from `payload.returns`; a test goes RED if either reads another engine (293 SC-1). |
| S4 Performance | partial | resolved | explicit | A no-capital CSV is excluded with `allocation.figures.no-capital-excluded`; an interior incomplete day is named by the extended `allocation.unpriced-history` line. |
| S5 Basis changes | empty | resolved | explicit | No applicable rule inside the curve's range: no list and no hairline; a chart without the field renders the same SVG as today. |
| S5 Basis changes | loading | resolved | explicit | Rule dates arrive with the payload; no loading state. |
| S5 Basis changes | error | resolved | explicit | A rule date missing from the payload means no marker for that rule; a test pins that a key under the 291 rule has a date. |
| S5 Basis changes | populated | resolved | explicit | One dated line per applicable rule, oldest first, plus a `BASIS` hairline on each chart (ruled — FQ-11 for `EquityChart`). |
| S5 Basis changes | partial | resolved | explicit | A rule that applies to no key in the allocation is never shown. |
| S5 Basis changes | overflow | resolved | explicit | Markers closer than 24px share one `BASIS ×{n}` label with joined `<title>`s. |
| S5 Basis changes | zero-one-many | resolved | explicit | Zero rules: nothing. One or many: one line each, oldest first. |
| S5 Basis changes | long-text | resolved | backstop | The list sentences wrap at 320px; verified visually. |
| S6 Combined exposure | empty | resolved | explicit | No live positions: the shipped honest-empty copy. A CSV-only allocation: `—` + `no positions: daily returns uploaded as CSV`. |
| S6 Combined exposure | loading | resolved | explicit | Server-rendered with the tab; no client loading state. |
| S6 Combined exposure | error | resolved | explicit | A holdings read failure keeps the shipped Holdings error envelope; no figure is invented. |
| S6 Combined exposure | populated | resolved | explicit | Live keys only (EXPO-04); departed rows stay behind "Show revoked-key holdings". |
| S6 Combined exposure | partial | resolved | explicit | A price-gap row keeps the shipped `No price`; a EUR cash row with no fixing prints `—`. |
| S6 Combined exposure | overflow | resolved | backstop | The card's cells wrap on its own container width; verified in the reflow sweep. |
| S6 Combined exposure | zero-one-many | resolved | explicit | One strategy: heading `Exposure · {label}`. Several: the combined card over all live keys. |
| S6 Exposure by key | empty | resolved | explicit | Not rendered only when the allocation has no strategy (the shipped `EmptyState`); a one-strategy allocation renders one row and the Total row (FQ-2). |
| S6 Exposure by key | loading | resolved | explicit | Server-rendered with the tab. |
| S6 Exposure by key | error | resolved | explicit | A key not read prints `—`, never `$0`; a venue with no positions path prints `—` + `no positions are read for this venue yet`. |
| S6 Exposure by key | populated | resolved | explicit | Each column sums to the combined card's totals and the Capital Total equals AUM; a test pins both. |
| S6 Exposure by key | partial | resolved | explicit | Read with zero positions: `$0`. CSV rows: Capital shown, exposure `—` with the caption. |
| S6 Exposure by key | overflow | resolved | backstop | Scrolls inside `ResponsiveTable`; verified at 320px. |
| S6 Exposure by key | zero-one-many | resolved | explicit | One strategy: one row + Total row equal to the row and the combined card (FQ-2). Many: one row per key and CSV strategy, plus the Total row. |
| S6 Positions | empty | resolved | explicit | Shipped empty copy per table; the dust control is hidden when there are no small positions; a CSV-only allocation reads `No positions are read for a CSV strategy.` |
| S6 Positions | loading | resolved | explicit | Server-rendered with the tab. |
| S6 Positions | error | resolved | explicit | `HOLDINGS_ROW_CAP` and read failures keep their shipped messages. |
| S6 Positions | populated | resolved | explicit | Header `Positions · read {day}`; the `Allocation equity` figure is gone (G2). |
| S6 Positions | partial | resolved | explicit | EUR view: Value and P&L in euros, Entry and Mark in `(USD)` (ruled — FQ-12); the dust test stays in USD. |
| S6 Positions | overflow | resolved | explicit | Shipped table scroll behaviour, unchanged. |
| S6 Positions | zero-one-many | resolved | explicit | Small positions fold behind the shipped "Show n small positions" control. |
| S6 Positions | long-text | resolved | explicit | Shipped symbol and label wrapping, unchanged. |
| S7 Risk | empty | resolved | explicit | History not ready: the shipped line `This section needs your allocation's history. See the note above.` |
| S7 Risk | loading | resolved | explicit | Widgets keep their shipped deferred-mount placeholders. |
| S7 Risk | error | resolved | explicit | Each widget keeps its shipped boundary and threshold message (VaR/ES 10 returns, CVaR 60, Regime 200 days, Alpha/Beta 10 pairs). |
| S7 Risk | populated | resolved | explicit | Six widgets for several strategies; decomposition weights are capital shares (EXPO-03). |
| S7 Risk | partial | resolved | explicit | One strategy: all six widgets, the decomposition one bar at 100.0% and a 1×1 correlation matrix with the second-strategy caption (FQ-2). A no-capital CSV among several: in the correlation, out of the decomposition, with `allocation.risk.no-capital-excluded` (FQ-5). |
| S8 Removal dialog | empty | resolved | explicit | The dialog opens only from a key row, so it always names a key; a test pins that it cannot open without one. |
| S8 Removal dialog | loading | resolved | explicit | While the feeds and holdings checks run, `Delete key` is held; while a removal is in flight its button reads `Deleting…` and Esc does not close. |
| S8 Removal dialog | error | resolved | explicit | A failed feeds read holds `Delete key` and offers `Retry check`; a server refusal shows the S8.3 sentence as `role="alert"`, amber. |
| S8 Removal dialog | partial | resolved | explicit | Unknown identity: the line and the inline include switch, default OFF. A strategy-linked key: `Delete key` not rendered, `Disconnect key` kept. |
| S8 Removal dialog | long-text | resolved | backstop | Several strategy names in the refusal wrap inside the dialog at 320px; verified visually. |
| S8.4 Recompute note | populated | resolved | explicit | Dates the change and the figures on screen, gives the latest time by the daily recompute's schedule constant, and disappears once `computed_at` is later than the change. |
| S8.4 Recompute note | error | resolved | explicit | A failed recompute prints `allocation.recompute.failed`. |
| S9 Key row | empty | resolved | explicit | Never read: ` · Balance —`, no basis line. |
| S9 Key row | loading | resolved | explicit | The Exchanges page renders the row from the server; no client loading state for the balance. |
| S9 Key row | error | resolved | explicit | EUR with no fixing within the carry limit: the native amount only, with the `title` reason. |
| S9 Key row | populated | resolved | backstop | The balance equals the S2 capital for the same key on the same day; checked in 289's fixture tests and the founder's UAT (298). |
| S9 Key row | partial | resolved | backstop | A wallet-only basis prints the amber basis line; checked by hand in UAT. |
| S9 Key row | overflow | resolved | explicit | The balance segment wraps on the shipped caption line, unchanged. |
| S9 Key row | zero-one-many | resolved | explicit | One account read through several keys keeps the shipped "Balance shown on {label}" rule. |

## Registry Safety

| Registry | Blocks Used | Safety Gate |
|----------|-------------|-------------|
| shadcn official | none (shadcn is not initialized; Tool: none) | not applicable |
| third-party | none declared | not applicable |

No package is added. No banned package is touched.

---

## Founder rulings, 2026-12-20

The founder answered every open question on 2026-12-20. The coordinator relayed the answers from AskUserQuestion. Each answer is quoted verbatim. Where an answer differs from the draft's proposal (FQ-2, FQ-14), the spec follows the answer.

| Id | Question | Founder's answer (verbatim) | What it means in this spec |
|---|---|---|---|
| FQ-1 | Where does the AUM headline sit, and what tone is an incomplete latest day? | "Top of Overview (Recommended)" | AUM is the first row of the Overview glance panel and replaces "Allocation equity". S2 and S3 sit under the glance. An incomplete latest day is amber with ⚠ (§S1). |
| FQ-2 | One-strategy allocation: breakdown table or not? | "Same tables, one row" | **Changed from the draft.** Every table renders with a single row and is never hidden. S2 has one row plus a Total row equal to S1, and its contribution equals its own return. S6 Exposure by key has one row plus a Total row. S7 renders all six widgets: the decomposition is one bar at weight and risk contribution 100.0%, and the correlation is a 1×1 matrix (diagonal `1.00`) with the caption `Correlations appear once your allocation holds a second strategy. Each pair needs at least 2 overlapping days of returns.` The "need at least two strategies" line is removed (§S2, §S6, §S7). |
| FQ-3 | Which per-strategy performance columns? | "Own return + contribution YTD (Recommended)" | Both columns, over the glance's YTD window. The contributions are linked so that they sum to the YTD TWR (§S2). |
| FQ-4 | How does a CSV strategy enter the allocation, and what is its capital figure? | "+ Allocation, amount grown (Recommended)" | A CSV strategy enters through `+ Allocation` on the allocator's own CSV strategy. Its capital is the recorded amount grown by its uploaded returns since the allocation date, with the caption `From {amount} allocated {day}, grown by its uploaded returns`. With no amount recorded it shows `no capital figure` (§S2). |
| FQ-5 | How does a CSV strategy with no capital figure count in performance and risk? | "Own row, not blended (Recommended)" | It gets its own S2 row with its own return, and it is in the correlation matrix. It is not blended into the allocation's return, VaR or decomposition, and a reason line says so (§S2, §S4, §S7). |
| FQ-6 | Does Scenario follow the toggle? | "Stays USD, with a note (Recommended)" | The toggle is not rendered on Scenario, and one note says Scenario figures are in USD (§S0). |
| FQ-7 | Does the currency choice persist? | "This visit only (Recommended)" | The choice is held in client state for the visit, and every page load starts in USD (§S0). |
| FQ-8 | Include the Profile → Exchanges key row in this spec? | "In this spec (Recommended)" | §S9 is part of the contract that Phase 289 builds to. |
| FQ-9 | The euro format and the rate's form? | "€1,234,567 / 1 EUR = 1.1000 USD (Recommended)" | Euro amounts use the symbol first with en-US separators. The rate is shown as USD per 1 EUR with 4 decimals. This extends the Numbers Contract (§ Words, labels and number formats). |
| FQ-10 | Does the strategy-linked delete refusal apply to a manager-only account? | "Every role (Recommended)" | The refusal applies to every role. The manager-only form never mentions Disconnect (§S8.3). |
| FQ-11 | Basis-change hairline on the Overview `EquityChart`? | "Yes, line + list (Recommended)" | Both charts get the additive `BASIS` hairline, and `BasisChangeList` sits under the equity curve. `TouchTooltip` and `useTapPin` stay untouched (§S5). |
| FQ-12 | In the EUR view, are entry and mark prices converted? | "Stay in USD (Recommended)" | Entry and mark prices keep the venue's quote currency under the headers `Entry (USD)` and `Mark (USD)`. Value and P&L convert (§S6). |
| FQ-13 | Is a recorded allocation to a marketplace strategy a strategy of the allocation? | "No, separate list (Recommended)" | It is not an S2 row and not in AUM. The Holdings table is renamed `Recorded allocations`, and the tab badge counts S2 strategies (§S6, G11). |
| FQ-14 | In the EUR view, what are Alpha/Beta and "vs BTC" compared against? | First pick: "BTC valued in EUR". Chat correction: "BTC in USD". **The chat correction governs.** | **Changed from the draft.** The BTC benchmark stays in USD in the EUR view, and the label stays `vs BTC`. The EUR view adds one caption: `The benchmark is BTC in USD, while your allocation's series is in EUR, so alpha and beta include the EUR/USD move.` `vs BTC (in EUR)` is removed everywhere (§S7). |
| FQ-15 | The removal dialog's labels, from the checker's revision | "Use the new labels (Recommended)" | The dialog's buttons are `Keep key`, `Disconnect key` and `Retry check`. The key row's own `Disconnect` button on Profile → Exchanges becomes `Disconnect key` too (§S8.1, § Responsive and accessibility, § Copywriting Contract). |
| G3 | The glance's percentage precision | "1 decimal, match factsheet (Recommended)" | The glance prints at the factsheet's 1-decimal precision and must equal the factsheet. This supersedes Phase 198 OQ-9 / TRUST-04's 2-decimal byte match with the Scenario live strip, by founder ruling on 2026-12-20 (§ Superseded and re-pointed rows, G3). |

---

## Checker Sign-Off

- [x] Dimension 1 Copywriting: PASS (FLAG on three UI Considerations labels, cleared when the probe rewrote that section)
- [x] Dimension 2 Visuals: PASS
- [x] Dimension 3 Color: PASS
- [x] Dimension 4 Typography: PASS
- [x] Dimension 5 Spacing: PASS
- [x] Dimension 6 Registry Safety: PASS
- [x] Dimension 7 Inventory Provenance: PASS

**Approval:** gsd-ui-checker verified 2026-12-20 after one revision round. The FQ-1..FQ-15 and G3 rulings were recorded on 2026-12-20 (§ Founder rulings, 2026-12-20). The founder approved the whole spec on 2026-12-20, verbatim: "Design approved" (SC-4; recorded in `288-CONTEXT.md`). Screen phases may now execute plans that build UI to it.
