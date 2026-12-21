---
phase: "293"
slug: "bookperf-the-book-has-one-performance-series-and-its-risk-we"
status: approved
reviewed_at: 2026-12-21
shadcn_initialized: false
preset: none
created: "2026-12-21"
---

# Phase 293 — UI Design Contract

> A **scoped derivative** of the approved 288 UI-SPEC. It is not a new design. gsd-ui-researcher wrote it and gsd-ui-checker verifies it.
>
> **Parent contract.** `288-UI-SPEC.md` (`.planning/phases/288-bookdesign-the-portfolio-screens-have-an-approved-design-bef/`), approved by the founder on 2026-12-20, verbatim "Design approved". It is binding. The shape of this file follows the precedent of 289's per-phase spec (`289-UI-SPEC.md` on branch `phase-289-bookaum`).
>
> **Precedence.**
> - Where this file and 288 differ, 288 wins, and the difference is a defect in this file.
> - Copy strings, tokens, sizes, states and reads are quoted verbatim from 288, with the 288 section in brackets, for example [288 §S4].
> - Where 288 is silent, contradicts itself, or rests on a premise the code at HEAD does not bear out, the point is listed in § Corrections measured at HEAD or § Open items. Each open item carries the default this spec builds to, marked **[ASSUMPTION — founder to confirm]**. The founder could not be asked during the autonomous run.
>
> **What 293 builds** (293-CONTEXT, ROADMAP Phase 293): 288 §S2's Contribution YTD column and the Total row's contribution, §S4 (the glance on the one composed series, the caption G6, the 1-decimal precision G3, the factsheet freshness stamp, annualisation from the legs), §S7 (`RiskDecomposition` capital-share weights, `Weight (capital share)`, the correlation key set, the one-strategy states), § Superseded rows G3 and G6, and the acceptance-matrix rows for those surfaces. EUR (296) and CSV strategies (299) are out of scope; this file leaves seams for them and nothing more.
>
> **Data.** The 293 analytics-service PR adds a per-key YTD contribution list to the compose payload (`allocator_equity_derived`, kind `equity_curve`), linked so the contributions add up to the compounded YTD return of `payload.returns` (293-CONTEXT "Contribution YTD"). Field names are not fixed yet. This file calls the list "the stored contributions (293 backend PR)", and the planner names the fields once in the plan. The capital weights read 289's per-key terminals, called "the per-key terminal (289)".
>
> **289 dependency.** The S2 table, `AumByStrategyTable`, and the AUM row exist only on the unpushed `phase-289-bookaum` branch. The S2 Contribution YTD column builds into that component **after 289's UI PR merges to main**. It is not duplicated. Every 293 plan that touches `GlancePanel.tsx`, `book-figures.ts` or `AumByStrategyTable.tsx` plans against main and rebases after 289 lands.
>
> **155.2 freeze (P-12, widened 2026-12-20).** The app PRs move the glance, annualisation and risk figures of allocations holding MT5 keys. They are opened, kept green, and held unmerged until 155.2 passes. The analytics-service PR that only adds the contribution field is not held (293-CONTEXT, "Delivery and the 155.2 freeze"). This does not change the design.
>
> **DESIGN.md** was read in this worktree for Typography, the Numbers Contract, Color and its semantic gates, Spacing and Voice. The hexes and type steps below match 288's.
>
> **Researched at** `11bc0233e` (branch `phase-293-bookperf`, one planning commit on `origin/main` `7e5dfabe8`) on 2026-12-21. Cite code by symbol, because line numbers drift.

---

## Scope map: 288 element → 293

| 288 element | Built in 293 | Later (owner) |
|---|---|---|
| §S2 Contribution YTD column | the column, its cells and states, the Total row's contribution, the departed-keys caption (§S2 below) | EUR series: 296 (FX-08). CSV rows and `not weighted: no capital figure`: 299 (CSV-01). |
| §S2 other columns | no | 289 (built on its branch) |
| §S4 glance | Return and Risk cells on the composed series, 1-decimal precision (G3), the USD caption (G6), the `Return · USD` / `Risk · USD` eyebrows (OI-13) | EUR eyebrows and caption: 296. `allocation.figures.no-capital-excluded`: 299. |
| §S4 factsheet body | the freshness stamp from `derivedCurveComputedAt` (PERF-03), annualisation from the legs (PERF-02) | EUR KPIs and stamp: 296. CSV legs by `strategies.asset_class`: 299. |
| §S4 history line (`allocation.unpriced-history`, extended) | no | 291 (FX-06) |
| §S4 equity curve | no change | basis-change markers: 296 (§S5) |
| §S7 Risk | capital-share weights (EXPO-03), `Weight (capital share)`, the correlation key set, the one-strategy decomposition and correlation caption (FQ-2), the `Risk · USD` stamp (OI-13) | EUR stamp and series: 296. `allocation.risk.no-capital-excluded`: 299. The basis-change line: 296 (FX-07). Alpha/Beta EUR caption (FQ-14): 296. |
| G3, G6 | yes | — |
| Scenario live strip | no. It stays on its own engine (293-CONTEXT, "One series") | — |

293 closes 289's OI-4 (the Contribution cells waiting for 293) and OI-5 (the Total row's Return YTD before 293): see § Open items OI-15.

---

## Corrections measured at HEAD (`11bc0233e`)

Each row changes what the planner reads in 288 or 293-CONTEXT. Each was measured by grep or by reading the named symbol.

| # | Premise | Measured | Consequence for this spec |
|---|---|---|---|
| C1 | CONTEXT (PERF-03): "the payload carries the shipped `NEVER_COMPUTED_STAMP`, which `FreshnessChip` already renders as `Computed · not yet` / `N/A`. The planner confirms the Overview mount actually shows that chip." | `FreshnessChip` renders only inside `FactsheetHeader`; the footer stamp only inside `FactsheetFooter` (`src/app/factsheet/[id]/v2/FactsheetView.tsx`). The Overview mounts `FactsheetBody` with `hideHeader` and `hideFooter` (`AllocationDashboardV2.tsx`). With the default `layout="full"` it renders `MetricsColumnWithBasis` (part `all`), whose `TermsPanel` prints the row `Factsheet computed {formatDay(computedAt)}` and prints `—` for the never-computed stamp (`MandatePanels.tsx`, `isNeverComputedStamp`). | On Overview, `Computed · not yet` never renders. The two surfaces that print the compute time are the `TermsPanel` row and the S4 caption's `Computed …` sentence. CONTEXT's own fallback applies (§S4 Freshness). |
| C2 | CONTEXT: the fallback to retire is `computedAt ?? new Date().toISOString()` in `allocator-portfolio-payload.ts`. | Also: `AllocationDashboardV2` passes `computedAt: analytics?.computed_at ?? null` into `buildAllocatorPortfolioFactsheetPayload`, which is the portfolio-analytics compute time, not `allocator_equity_derived.computed_at`. | Two retirements, both named in §S4 Freshness: the `analytics?.computed_at` argument and the `new Date()` fallback. |
| C3 | 288 §S4: "The basis caption the factsheet already prints names the convention." | No string the Overview factsheet renders names 365 or 252. The only rendered basis wording is `sample/{basisDays} basis` in `BatchDPanels.tsx`, inside the scenario-peer and own-book-delta panels, which render only for `ingestSource === "csv"` (Scenario). The Overview payload is built with `ingestSource: "api"`. Read for this row: `buildFactsheetPayload` (`assetClass` → `annualizationPeriods`), the JSX readers of `periodsPerYear` and of `figureRecord.crypto`, `MetricsColumn` and `KpiStrip`. | No caption names the convention on Overview today. This spec drafts none, because `FactsheetBody` is shared with every strategy factsheet (OI-4). |
| C4 | 288 §S7: "The widget's weight column header reads `Weight (capital share)`." | `RiskDecomposition` (`widgets/risk/RiskDecomposition.tsx`) is a Recharts bar chart of risk contribution with a tooltip (`formatRiskContribution`, label `Risk Contribution`). It renders **no weight** anywhere. Its own comment says Recharts renders no tooltip in jsdom. | 288 names a column that does not exist. This spec adds the smallest carrier in 288's table idiom (§S7 Anatomy, OI-5). It is also the DOM the SC-4 failing-first test reads. |
| C5 | 293-CONTEXT: the correlation matrix covers the decomposition's key set "instead of the holdings-derived set". | Both widgets read one list, `perKeyStrategies` in `widgets/lib/book-risk-input.ts`: every key in `contributingApiKeyIds` with a non-empty per-key series. Holdings set only `current_weight`. A key with no holdings rows is already in the correlation matrix, and in the decomposition at weight 0. | The correlation key set is not holdings-derived today. Gating it on terminals would blank the matrix on every PROD payload until the next nightly after the #1555 deploy (CONTEXT "Measured inputs"). §S7 Key set keeps the shipped set while terminals are absent. |
| C6 | 293-CONTEXT: "No holdings fallback and no silent equal weights." | `RiskDecompositionInner` falls back to `strategies.map(() => 1 / strategies.length)` when the weights sum to 0, which is every allocation with no reported holdings. | That fallback is retired (§S7 Weights). |
| C7 | 288 §S4 and G3: the glance prints "at the factsheet's 1-decimal precision", so "the glance and the factsheet print identical strings for one payload". | The factsheet prints Year-to-date only in the rail, at 2dp (`MetricsColumn.tsx`, `pctSigned(m.ytd, 2)`). Max DD prints at 1dp in the KPI strip (`formatUnsignedPercent(m.max_dd, 1)`) and at 2dp in the rail (`Max Drawdown`, `pct(m.max_dd, 2)`). Sharpe prints at 2dp in both. The factsheet has no stored trailing-year drawdown; its windowed figures come from `windowView` (`basis-context.tsx`). | "Identical strings" cannot hold against every factsheet cell. §S4 Glance pins, per cell, the formatter, the precision and the one factsheet cell it equals (OI-1). |
| C8 | 288 § Words: "Tail risk (VaR, CVaR, max drawdown) has 2 decimals (`−5.00%`). This includes the glance (see … G3)." The S1 mockup prints `MAX DD 12M −5.00%`. | G3, the founder's ruling, says the glance's "YTD TWR and Max DD print at 2dp" is superseded by "the factsheet's 1-decimal precision". | 288 contradicts itself. Rule 7: the founder ruling G3 is picked, so Max DD 12m prints at 1dp. The § Words sentence and the mockup are flagged for the 288 owner (OI-1). |
| C9 | The glance's Sharpe gate. | `liveBookFigures` builds its record with `LIVE_BASELINE_PERIODS_PER_YEAR = PERIODS_PER_YEAR_CRYPTO`, a literal 365. | PERF-02 forbids a literal. The glance takes the Sharpe gate state from the factsheet payload's `figureRecord`, whose basis is the leg-derived one (§S4 Glance). |
| C10 | The glance's `Max DD 12m`. | At HEAD it reads `liveBaselineMetrics.maxDd` = `liveCM.max_drawdown` (`src/lib/queries.ts`), the drawdown of the whole live blend, under a `12m` label. | After 293 it is the factsheet's trailing-year window (§S4 Glance). The figure on screen changes by design. |
| C11 | 288 §S2: the S2 Return YTD runs "from Jan 1 of the current UTC year, or from its first day if that is later", and the Total row's Return YTD and contribution equal the glance `YTD TWR`. | The factsheet's `ytd` (`compute.ts`) compounds the returns dated after `ytdCutoff` (Dec 31 of the last return day's year, so Jan 1 is included) and is `null` unless `recordCoversWindow(dates, ytdCutoff)` holds: a series that starts after the year's first session has no YTD figure (Phase 169 D-11, "YTD is a calendar window and keeps the em-dash"). 289's `returnYtd` uses the same day rule (`date >= Jan 1`) but prints a partial year with `from {day}`. | Reading the glance from the factsheet payload makes the glance `YTD TWR` `—` for an allocation whose series starts mid-year. §S2 Window and OI-17 carry the consequence for the Total row and the Contribution column. |

---

## Founder rulings that bind 293 (quoted from 288 § Founder rulings, 2026-12-20, unless the row says otherwise)

| Id | Founder's answer (verbatim) | Binds 293 as |
|---|---|---|
| G3 | "1 decimal, match factsheet (Recommended)" | "The glance prints at the factsheet's 1-decimal precision and must equal the factsheet. This supersedes Phase 198 OQ-9 / TRUST-04's 2-decimal byte match with the Scenario live strip". Applied per cell in §S4 (C7, OI-1). |
| FQ-2 | "Same tables, one row" | S2's one row: "Its Contribution YTD equals its own Return YTD, and both equal the Total row's Return YTD" [288 §S2]. S7: "the decomposition is one bar at weight and risk contribution 100.0%, and the correlation is a 1×1 matrix (diagonal `1.00`) with the caption `Correlations appear once your allocation holds a second strategy. Each pair needs at least 2 overlapping days of returns.`" |
| FQ-3 | "Own return + contribution YTD (Recommended)" | "Both columns, over the glance's YTD window. The contributions are linked so that they sum to the YTD TWR (§S2)." |
| FQ-5 | "Own row, not blended (Recommended)" | A seam only in 293: the no-capital CSV strategy is 299's. |
| 289 q6-copy | not from 288: the source is `NO_RETURN_SR` in `AumByStrategyTable.tsx` on branch `phase-289-bookaum`, whose comment records it as a founder ruling of 2026-12-21 (plan 289-13) | The sr-only reason for a Return YTD dash, `No return to show for this year yet.`. 293 does not change it. |

---

## Design System

| Property | Value |
|----------|-------|
| Tool | none. There is no `components.json` (measured at `11bc0233e`). As in [288 § Design System]: "The project uses hand-authored primitives under `src/components/ui/`, with `DESIGN.md` as its design system. shadcn gate: not applicable." |
| Preset | not applicable |
| Component library | Project-authored primitives [288] |
| Icon library | none. Inline SVG only. Permitted glyphs `— · × ✓ ⚠`, each only beside text [288]. 293 uses `—` and `·`. |
| Font | Instrument Serif (page title only), DM Sans (prose), Geist Mono (`.font-metric` / `font-mono` tabular-nums: figures and uppercase eyebrows). No new font [288]. |

No package is added.

---

## Component Inventory

Enumerated by `ls src/components/ui/*.tsx | grep -v '\.test\.tsx$' | wc -l` — 25 components — src/components/ui@11bc0233e (a project-authored directory, not an installed package, so the version slot is the HEAD it was read at) — 2026-12-21.

The tool lookup does not apply (Tool: none), so the filesystem count is the only source. The 25 files are: Badge, Button, Card, CardShell, CollapsibleSection, Disclaimer, EmptyStateCard, Field, InfoBanner, Input, LiveRegion, Modal, NowrapWords, PrintButton, ScopedBanner, Select, Skeleton, Table, Tabs, Term, Textarea, TimeframeSelector, Tooltip, VerifiedBadge, WarningBanner. The count matches 288's (`cb1825722`) and 289's (`3d2b3f626`).

This list is **non-exhaustive**: it names the known-good parts 293's screens need. Look for an existing part before you write a new one.

| Component | Import path | Use in 293 |
|-----------|-------------|------------|
| `GlancePanel` (its `Cell` / `Group` idiom) | `src/app/(dashboard)/allocations/components/GlancePanel.tsx` | S4 Return and Risk cells, group eyebrows, the caption under the panel |
| `AumByStrategyTable` | `src/app/(dashboard)/allocations/components/AumByStrategyTable.tsx` (**289 branch; on main after 289's UI PR**) | S2 Contribution YTD column and Total cell |
| `FactsheetBody` / `FactsheetProvider` | `src/app/factsheet/[id]/v2/FactsheetView.tsx` | S4 factsheet body, unchanged mount |
| `TermsPanel` (`Factsheet computed` row) | `src/app/factsheet/[id]/v2/MandatePanels.tsx` | The Overview factsheet's compute stamp (C1). Unchanged component. |
| `buildAllocatorPortfolioFactsheetPayload` | `src/lib/factsheet/allocator-portfolio-payload.ts` | The one payload the glance and the factsheet read |
| `windowView` | `src/app/factsheet/[id]/v2/basis-context.tsx` | The trailing-year window behind `Max DD 12m` (§S4 Glance) |
| `RiskTabPanel` + `RISK_WIDGETS` | `src/app/(dashboard)/allocations/RiskTabPanel.tsx` | S7 grid, unchanged |
| `RiskDecomposition` | `…/allocations/widgets/risk/RiskDecomposition.tsx` | S7 weights and the new weight table |
| `CorrelationMatrix` | `…/allocations/widgets/risk/CorrelationMatrix.tsx` | S7 key set and the one-strategy caption |
| `bookRiskInput` / `perKeyStrategies` | `…/allocations/widgets/lib/book-risk-input.ts` | The one adapter for both widgets' key set and weights |
| `ResponsiveTable` | `src/components/ResponsiveTable` | The decomposition weight table |
| `DegradeLine` + `degradeSegments` | `src/components/degrade/DegradeLine.tsx`, `src/lib/degrade-warnings.ts` | The two new S7 lines (registry, never inline) |
| `annualizedCell` | `src/components/strategy/annualized-cell.tsx` | The glance Sharpe's withheld form, unchanged |
| Formatters `formatSignedPercent`, `formatUnsignedPercent`, `formatFixedSigned`, `signTone`, `drawdownTone` | `src/lib/factsheet/display-sign.ts` | Glance cells, contribution points, tones |
| `formatPercent`, `formatNumber`, `formatDayTime`, `formatDay` | `src/lib/utils.ts` | Weight shares, Sharpe, the caption's compute time |
| `NEVER_COMPUTED_STAMP` / `isNeverComputedStamp` | `src/lib/factsheet/never-computed-stamp.ts` | The no-compute-time reading |

**New components in 293:** none. The decomposition weight table is markup inside `RiskDecomposition`, not a new component.

---

## Spacing Scale

Declared values (DESIGN.md 4px base; the subset of [288 § Spacing Scale] that 293 uses):

| Token | Value | Usage in 293 |
|-------|-------|--------------|
| xs | 4px | Between two caption lines under the S2 table (departed caption, then the rounding caption); `py-1` in the decomposition table cells |
| sm | 8px | `px-2` in the decomposition table cells; the gap between the `Risk` heading and its stamp |
| md | 16px | Panel cell horizontal padding (`px-4`); the gap between the S2 table and its first caption (`mt-4`, as 289 ships the rounding caption); the gap between the decomposition chart and its table (`gap-4`) |
| lg | 24px | Not used by a new element |
| xl | 32px | Gap between Overview sections (`mt-8`, the shipped rhythm) |
| 2xl | 48px | Not used |
| 3xl | 64px | Not used |

Exceptions [288]:
- 12px (`py-3`): the shipped `GlancePanel` cell and `AumByStrategyTable` cell vertical padding, reused by the Contribution YTD cells.
- 44px minimum height for every tappable row and control. The decomposition table rows are not tappable, so the dense `py-1` applies (the `CorrelationMatrix` `p-1` precedent).

---

## Typography

New and changed elements use three of 288's four sizes and its two weights [288 § Typography]:

| Role | Size | Weight | Line height | Where in 293 |
|------|------|--------|-------------|--------------|
| Micro eyebrow | 10px (`text-micro`, Geist Mono, uppercase, `tracking-[0.18em]`; `tracking-[0.14em]` in dense table headers) | 600 | 1.4 | The `Contribution YTD` header, the decomposition table headers, the `Return · USD` / `Risk · USD` eyebrows, the `Risk · USD` stamp. The glance caption keeps its shipped `text-micro text-text-muted` style. |
| Caption | 12px (`text-caption`, DM Sans; Geist Mono tabular-nums for a figure) | 400 | 1.5 | The departed-keys caption, the decomposition table cells, the S7 registry lines, the one-strategy correlation caption ("(12px, `text-text-secondary`)" [288 §S7]) |
| Body | 14px (`text-sm`, Geist Mono tabular-nums for figures) | 400 for figures; 600 for the Total row (289's shipped `font-semibold`) | 1.5 | The Contribution YTD cells; the decomposition not-available line (the widget's shipped empty-state `text-sm`) |

Shipped exceptions, kept byte for byte [288]:
- "The glance `Cell` values keep `font-mono text-lg font-medium` (18px, 500)."
- Section headings keep `text-sm font-semibold uppercase tracking-wider text-text-primary` (`Risk`, `AUM by strategy`).
- The 24px headline role is not used by 293.

---

## Color

| Role | Value | Usage |
|------|-------|-------|
| Dominant (60%) | #F8F9FA (`bg-page`) | Page background [288] |
| Secondary (30%) | #FFFFFF (`bg-surface`) | Glance panel, S2 table, risk widget tiles [288] |
| Accent (10%) | #1B6B5A (`accent`) | Only the elements listed below |
| Destructive | #DC2626 (`negative`) | 293 has no destructive action. `negative` appears only as the tone of a finite negative return, contribution or drawdown under the gate below, and as the shipped fill of a negative risk-contribution bar. |

Accent reserved for (293 adds no accent use):
1. The header `+ Allocation` button (existing).
2. The active tab's underline and text (existing).
3. Focus rings (`outline-accent`, full opacity).
4. The shipped fill of a positive risk-contribution bar (`riskContributionFill`, unchanged).

Not accent: every figure 293 adds. Contribution figures take positive or negative tone only, under the gate [288].

Semantic gates [288, binding]:
- "A `—` cell is colourless. A withheld figure is a `—` with no tone."
- "A signed return or contribution takes `text-positive` or `text-negative` from its **rounded** value. A value that rounds to zero is neutral." In 293 the rounding is at the printed precision: 1dp for YTD TWR and contributions (`signTone(v, 1, 100)`), 1dp for Max DD 12m (`drawdownTone(v, 1, 100)`, never green). The shipped glance `valueColorClass` rounds at 2dp, so the glance's tone call moves to 1dp with its precision.
- Weights (capital share) and the risk-contribution table text carry no tone. The bars keep their shipped fill.
- **Amber**: not used by 293.
- **Muted** (`text-text-secondary` for sentences, `text-text-muted` for stamps): the departed-keys caption, the S7 lines, the glance caption.
- "**Red** is never used for absence, a zero, an exclusion, a refusal or an incomplete day."

---

## Words and number formats (USD view only) [288 § Words, labels and number formats]

- "allocation" ("your allocation") replaces book and portfolio in every user-visible string (R8). A "strategy" is an S2 row (P-17); in 293 every row is a connected key, because CSV rows arrive in 299.
- Percentages: "1 decimal, signed for returns and contributions (`+8.0%`, `+3.2 pts`). Shares of AUM are unsigned (`40.0%`). Ratios have 2 decimals." The glance's Max DD follows G3 at 1dp (C8).
- **Contribution points.** `formatFixedSigned(v, { dp: 1, scale: 100, suffix: " pts", plus: true })`, with the formatter's default minus glyph, the same glyph the 289 Return YTD cell prints through `formatPercent`. No ` pts` formatter ships (only `pp`, in the factsheet), so the call is one helper next to the S2 table's other formatters, never inline at two sites. A rounded zero prints `0.0 pts`, unsigned and neutral.
- Dates: `formatDay` (`Mar 15, 2027`) and `formatDayTime` (`Mar 16, 2027, 01:52 UTC`). All dates are UTC.
- Null is `—`.

---

## S2 — Contribution YTD (PERF-01, SC-1) [288 §S2]

**Place.** A column of `AumByStrategyTable`, between `Return YTD` and `Priced through`, as in 288's anatomy:

```
Strategy        Capital      Share of AUM   Return YTD   Contribution YTD   Priced through
OKX — Main      $500,000     40.0%          +8.0%        +3.2 pts           Mar 15, 2027
...
Total           $1,250,000   100.0%         +6.0%        +6.0 pts           Mar 15, 2027
```

- Header: `<th scope="col">Contribution YTD</th>`, in the table's shipped header style (`text-right`, micro mono, `tracking-[0.14em]`, 600).
- Cell: `px-4 py-3 text-right align-top font-mono tabular-nums`, the contribution in points, toned from its 1dp rounded value.

**Definition** [288 §S2, verbatim]: "The strategy's share of the allocation's YTD return, in points. Each day's contribution is `w_{k,t−1} × r_{k,t}` … So the rows are **linked**, a multi-period method that makes them add up exactly to the compounded `YTD TWR`." The linking method (Carino) and the stored figures are the 293 backend PR's (293-CONTEXT). 288 fixes the reading: "the Total row's contribution equals the Total row's Return YTD, which equals the glance `YTD TWR`, because all three read the one composed series (PERF-01). A test pins the sum."

**Window.** YTD covers the returns dated from Jan 1 (included) of the UTC year of the composed series' last return day through that day, never the client or server clock (293-CONTEXT). That is the factsheet's `ytdCutoff` rule (`compute.ts`, returns dated after Dec 31) and 289's `returnYtd` rule (`date >= Jan 1`, anchored to `aum.asOfDay`); the compose's contribution window uses the same inclusion.

**One gate for the column** (**[ASSUMPTION — founder to confirm]**, OI-17). The Contribution YTD cells and the Total contribution print `—` whenever the glance `YTD TWR` prints `—`: rebuilding, warm-up, and a series that does not cover the year's first session (C11). The rule lives in the UI, so the compose need not copy the factsheet's coverage rule. In those cells the sr-only text is `No contribution to show for this year yet.` (OI-8).

**Total row.**
- Contribution: the sum of every stored contribution, departed keys included. It equals the glance `YTD TWR` value.
- The test pins the **unrounded** sum against the compounded YTD return of the stored `payload.returns` (293-CONTEXT oracle). Printed rows can miss the printed Total by up to 0.05 pts per row, so no test compares printed strings by addition.
- 600 weight, as 289's Total cells.

**Departed keys** (**[ASSUMPTION — founder to confirm]**, the draft is 293-CONTEXT's). A key that contributed YTD days and is no longer in the allocation has no S2 row (it is in S3). Its contribution stays in the Total. One muted caption under the table says so:
- `Includes {±x.x} pts from keys no longer in your allocation.`
- `{±x.x}` is the sum of every stored contribution whose key has **no S2 row**, so the printed rows plus the caption reconcile with the Total. It is printed by the contribution-points helper without the ` pts` suffix (for example `+0.4`, `-0.4`), Geist Mono tabular-nums inside the DM Sans caption, no tone.
- Those keys include still-connected keys listed in S3 (dust, revoked, no capital), for which "no longer in your allocation" is loose. Under the same assumption, `Includes {±x.x} pts from keys not in AUM.` is the alternative wording, which matches S3's eyebrow; this spec builds CONTEXT's draft.
- It renders only when that sum rounds to a non-zero value at 1dp.
- Place: `mt-4` under the table, `text-caption text-text-muted`. When the rounding caption also renders, the departed caption comes first and the rounding caption follows it at a 4px gap.
- It is a fixed caption, like the rounding caption, not a degrade-registry line: it states a composition, not a gap.

**States.**

| State | Contribution cell | Total contribution |
|---|---|---|
| The payload carries no stored contributions (written before the 293 compose) | the column is **not rendered**: the table is 289's shipped five-column table (**[ASSUMPTION — founder to confirm]**, OI-9) | not rendered |
| Stored contributions present; the row's key has an entry | the stored value, toned | the sum |
| The glance `YTD TWR` is `—` (warm-up, or the series does not cover the year's first session, C11) | `—` + sr-only `No contribution to show for this year yet.` (OI-17) | `—`, same sr-only text; the departed caption does not render |
| Stored contributions present but the list is empty | `—` + the same sr-only text | `—` |
| Stored contributions present; the row's key has no entry (it held no prior-day weight on any YTD day) | `—`, colourless, with sr-only text `No contribution to show for this year yet.` (**[ASSUMPTION — founder to confirm]**, new sr-only copy, OI-8) | the sum of the entries that exist |
| A key not priced on the latest day (289's `not priced for {day}` row) | its stored contribution: the history is unaffected by the latest-day gap | the sum |
| A key with a wallet-only basis | its stored contribution | the sum |
| One strategy (FQ-2) | its stored contribution, which equals the Total. 288: it "equals its own Return YTD". Whether the printed strings match is a data property, not a construction (OI-12). | equals the glance `YTD TWR` |
| Departed keys contributed | rows unchanged | the full sum; the departed caption renders |
| AUM refused, terminals absent, history rebuilding | the table is not rendered [288 §S2 States] | — |
| A CSV strategy (299) | seam only: `—` + `not weighted: no capital figure` arrives with 299 (FQ-5) | — |
| EUR view (296) | seam only: "per-key EUR-valued returns, **added by Phase 296 (FX-08)**" | — |

**Reads.** Contribution YTD: the stored contributions (293 backend PR), matched to S2 rows by `api_key_id`. Total: their sum. No UI recomputes a contribution from returns.

---

## S4 — Performance: glance, factsheet, equity curve (PERF-01..03) [288 §S4]

**One series.** [288 §S4]: "After 293, the glance's `YTD TWR`, `Sharpe` and `Max DD 12m`, the factsheet KPIs, the equity curve, the S2 Return and Contribution columns and the S7 widgets all read the one composed series:" `allocator_equity_derived.payload.returns[].r` → `equityDailyReturns`, and `payload.curve[]` → `equityDailyPoints`. "At HEAD the glance reads `liveBaselineMetrics` (a TypeScript blend weighted by current holdings). That is what 293 retires."

The glance reads the **same `FactsheetPayload`** object the Overview factsheet renders, built once by `buildAllocatorPortfolioFactsheetPayload` (293-CONTEXT). A test fails if the glance reads any other engine, shown RED by pointing it back at `liveBaselineMetrics` (PROOF-01).

### Glance (inside `GlancePanel`)

**Group eyebrows.** `Return · USD` and `Risk · USD` [288 §S4] (OI-13). The Holdings group eyebrow is unchanged.

**Cells.** The labels, terms and test ids stay as shipped (`YTD TWR` / `twr`, `Sharpe` / `sharpe`, `Max DD 12m` / `max_drawdown` with context `last12m`). The values:

| Cell | Value (from the one `FactsheetPayload`) | Formatter and precision | The factsheet cell it equals |
|---|---|---|---|
| YTD TWR | `strategyMetrics.ytd` | `formatSignedPercent(v, 1)` → `+6.0%`; tone `signTone(v, 1, 100)` | The value of the rail's `Year-to-date` row, which prints it at 2dp (C7). The string is identical to the S2 Total row's Return YTD (289's `formatPercent(v, 1)` prints the same digits). |
| Sharpe | `strategyMetrics.sharpe`, gated by `gateAnnualized(payload.figureRecord)` | shipped: `formatNumber(v, 2)` through `annualizedCell` → `1.40`; withheld: the shipped `annualizedCell` withheld form | The KPI strip's `Sharpe` at full history: identical string |
| Max DD 12m | `windowView(payload, start, last).strategyMetrics.max_dd`, where `last` is the last index of `payload.dates` and `start` is the first index whose date is after the last return day minus 365 days, the cutoff `offsetDays(365)` that `compute.ts` uses for `p1y` | `formatUnsignedPercent(v, 1)` → `-5.0%`; tone `drawdownTone(v, 1, 100)`; the shipped `isImpossibleDrawdown` guard stays | The KPI strip's `Max DD` when that exact index range is selected on the factsheet's brush (the strip reads the same `windowView` derive): identical string. The factsheet has no one-year preset. |

A test pins each identical-string pair above byte for byte, and the YTD value against the rail's value. The factsheet's own cells are not changed; its `Year-to-date` row stays 2dp because the rail is shared with every strategy factsheet (OI-1).

**Superseded test.** `GlancePanel.scenario-parity.test.tsx` ("GlancePanel and Scenario's live strip print one set of strings (198 SC-2)") pins the glance to the Scenario strip's strings. G3 supersedes that contract, so the test goes RED and is replaced by the glance–factsheet parity test (Rule 9: the RED is recorded, then the replacement).

**Caption** (replacing `BOOK_FIGURES_SERIES_CAPTION`, G6). Shipped style kept: `border-t border-border px-4 py-2 text-micro text-text-muted`.
- USD, with a compute time: `Return and risk: one series for your allocation, each strategy weighted by its capital the day before. Computed {formatDayTime(computed_at)}.` [288 §S4]
- With no compute time: the first sentence only, `Return and risk: one series for your allocation, each strategy weighted by its capital the day before.` The `Computed …` sentence is omitted, never clock-filled (293-CONTEXT).
- `{computed_at}` is `derivedCurveComputedAt` (288 R2).
- EUR caption: 296.

**Header stamp.** The shipped `Figures through {day} · holdings read {day}` stamp keeps its form; its first half reads the composed series' last return day (the factsheet payload's last date) instead of the retired baseline's series end (OI-14).

**States.**

| State | Glance Return and Risk cells |
|---|---|
| Populated | the three values above |
| History rebuilding (no factsheet payload is built) | `—`, with the shipped sr-only pointer `No live figures yet. See the note below.` when `MissingDataMessage` renders below [288 §S4 "History rebuilding": "the shipped behaviour"] (293-CONTEXT: this closes FIND-11's glance half) |
| Curve untrustworthy | as rebuilding |
| Fewer than 2 returns (no factsheet payload; the shipped `FactsheetWarmupNote` renders) | `—`. The sr-only pointer renders only under the shipped `noteBelow` rule. |
| Record under the KPI gate (~3 months of total record) | Sharpe: the shipped `annualizedCell` withheld form. YTD TWR and Max DD 12m are not annualised and show. |
| Trailing year shorter than 2 returns | Max DD 12m: `—` (`windowView`'s `short-slice` withhold) |
| The series does not cover the year's first session (C11) | YTD TWR: `—`, as the factsheet's `Year-to-date` row (169 D-11). Sharpe and Max DD 12m show. (OI-17) |
| Every key stale (`allKeysStale`) | the values print; the shipped `StalenessBanner` above stays the cue (**[ASSUMPTION — founder to confirm]**, OI-11) |

The all-or-nothing `allActiveKeysHavePerKeyDailies` blank rule stops governing the glance (293-CONTEXT).

### Factsheet body

- The mount is unchanged: `FactsheetBody` with `hideHeader`, `hideFooter` and `topSlot={equitySlot}` [288 §S4].

**Freshness (PERF-03).**
- `AllocationDashboardV2` passes `derivedCurveComputedAt` as the builder's `computedAt`, in place of `analytics?.computed_at` (C2).
- `buildAllocatorPortfolioFactsheetPayload` writes `NEVER_COMPUTED_STAMP` when it has no compute time, in place of `new Date().toISOString()` (C2). `FactsheetPayload.computedAt` stays a non-null string, so strategy factsheets that share the builder are untouched (293-CONTEXT).
- On Overview the stamp prints in two places (C1):
  - the `TermsPanel` row `Factsheet computed {formatDay(computed_at)}`, which prints `—` for the never-computed stamp (shipped);
  - the S4 caption's `Computed {formatDayTime(computed_at)}.` sentence, omitted when there is no compute time.
- Neither surface ever prints the page's load time. A test fails when a payload with no compute time prints any date in either place.

**Annualisation (PERF-02).** [288 §S4]: "Annualisation follows the legs (PERF-02: 365 when any leg is crypto, 252 for an all-MT5 allocation …)". The builder's `assetClass` is derived from the leg roster through one helper that `AlphaBetaDecomposition` also reads; `ALLOCATOR_PORTFOLIO_ASSET_CLASS = "crypto"` is retired (293-CONTEXT). No caption is added (C3, OI-4). What a user sees change is the risk figures of an all-MT5 allocation, which move from √365 to √252.

**Equity curve.** No change in 293. Basis-change markers are 296's.

---

## S7 — Risk on Overview (`#risk`; EXPO-03, PERF-02) [288 §S7]

**Place.** Unchanged: "the `<section id="risk">` after the factsheet body, heading `Risk`." 293 adds the USD arm of the stamp: "A micro mono stamp sits right of the heading: `Risk · USD`" (OI-13). The heading row becomes `flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1`, the glance header's shipped idiom; the stamp is `text-micro font-mono font-semibold uppercase tracking-[0.18em] text-text-muted`.

### Key set

| Payload | `RiskDecomposition` | `CorrelationMatrix` |
|---|---|---|
| Terminals present (289) | S2 key rows with a per-key terminal **and** a non-empty per-key series | S2 key rows with a non-empty per-key series: the decomposition's set plus any S2 key not priced on the latest day (293-CONTEXT: "the same key set as the decomposition"; the one difference follows 288's FQ-5 pattern, "in the correlation, out of the decomposition", OI-18) |
| Terminals absent (pre-289 payload; every PROD payload until the next nightly after the #1555 deploy) | two or more keys: the not-available state below. One key: one bar at 100.0% (OI-6). | the shipped set, unchanged: keys in `contributingApiKeyIds` with a non-empty series (C5) |

- A key with a terminal and no per-key series cannot be decomposed or correlated. It is named, never silently dropped, by `allocation.risk.no-returns-excluded` (**[ASSUMPTION — founder to confirm]**, new copy, OI-7), one muted line under the decomposition.
- A key in S2 that is not priced on the latest day (289's `not priced for {day}` row) has no terminal, so no capital weight. It stays in the correlation matrix, is left out of the decomposition, and one muted line under the decomposition names it: `allocation.risk.not-priced-excluded` (**[ASSUMPTION — founder to confirm]**, new copy, OI-18). It is never weighted at an older level.
- A key with a series and no S2 row (a dust, no-capital or departed key) is left out of both, and S3 already names it [288 §S3].
- A CSV strategy: 299 (FQ-5).

### Weights (EXPO-03)

- [288 §S7]: "`RiskDecomposition` weights each key by its capital share the day before: the USD level from 289's terminals (EXPO-03). A key with capital and no holdings rows gets its capital weight."
- Weight = the key's terminal `level_usd` ÷ the sum over the decomposed keys (293-CONTEXT).
- Retired: the holdings-sum weight in `perKeyStrategies` (`current_weight` from `holdingEquityContributionLocal`) and the equal-weights fallback in `RiskDecompositionInner` (C6). No holdings fallback and no equal weights, ever.
- If the decomposed keys' capital sums to zero or is not finite, the widget prints its shipped empty line `No strategy data for risk decomposition`.
- The SC-4 test reads the weight table (below) and fails first on today's code: a key with capital and no holdings rows reads `0.0%` there today.

### Anatomy: the weight table (new markup inside `RiskDecomposition`; OI-5)

Under the shipped bar chart, 16px below it (`flex flex-col gap-4` on the widget root), one data table in a `ResponsiveTable` labelled `Risk decomposition`:

```
[shipped horizontal bar chart: risk contribution per strategy]

STRATEGY            WEIGHT (CAPITAL SHARE)    RISK CONTRIBUTION
OKX — Main          40.0%                     +55.2%
MT5 — EUR account   35.2%                     +38.1%
Bybit — Hedge       24.8%                     +6.7%
```

- `<table className="w-full text-caption">`. Header row: `<th scope="col">`, `text-micro font-mono font-semibold uppercase tracking-[0.14em] text-text-muted`, `border-b border-border`. Headers, in DOM text: `Strategy`, `Weight (capital share)` [288 §S7], `Risk contribution` (the shipped tooltip label `Risk Contribution`, in sentence case).
- Body rows: `border-b border-border/50 last:border-0`, cells `px-2 py-1`. Strategy: the key label (`apiKeyLabelById`), DM Sans 400 `text-text-primary`, left. Weight and Risk contribution: Geist Mono tabular-nums, `text-text-primary`, right, no tone.
- Weight: `formatPercent(w, 1, { signed: false })` → `40.0%` (the S2 Share of AUM form). Risk contribution: the shipped `formatRiskContribution` → `+55.2%`.
- Order: capital share descending, then label ascending (288 §S2 Sort, "By capital, descending"). The bars follow the same order.
- The table is the accessible and printable carrier of the weights; the chart is unchanged.
- No Total row. The weights sum to 100% before rounding.

### States

| State | Reading |
|---|---|
| Several strategies, terminals present | chart + weight table, capital-share weights |
| One strategy (FQ-2) | [288 §S7]: "`risk-decomposition` draws one bar for the one strategy, at weight `100.0%` and risk contribution `100.0%`." The weight table has that one row. |
| One strategy, correlation (FQ-2) | [288 §S7]: "`correlation-matrix` draws a 1×1 matrix: the strategy's label on both axes and only the diagonal cell, `1.00`, in the shipped diagonal style." Under it, one muted caption (12px, `text-text-secondary`): `Correlations appear once your allocation holds a second strategy. Each pair needs at least 2 overlapping days of returns.` "The 2-day floor is the widget's shipped overlap minimum … Read it from the code, never retype it." |
| Two or more keys, terminals absent | the widget renders `allocation.risk.decomposition-pending` in its shipped empty-state container (`flex h-full items-center justify-center text-sm`, muted), never holdings weights (**[ASSUMPTION — founder to confirm]**, new copy, OI-6) |
| A key with a terminal and no per-key series | the decomposition and matrix over the others, plus `allocation.risk.no-returns-excluded` naming it (OI-7) |
| An S2 key not priced on the latest day | in the matrix, out of the decomposition, plus `allocation.risk.not-priced-excluded` naming it (OI-18) |
| No key with a series | the shipped empty lines `No strategy data for risk decomposition` and `No correlation data available` |
| History not ready | the shipped line `This section needs your allocation's history. See the note above.` [288 §S7] |
| Per-widget thresholds | "stay as shipped: VaR/ES at least 10 returns, CVaR `CVAR_MIN_OBS` 60, Regime 200 days, Alpha/Beta at least 10 paired observations." [288 §S7] |
| Series widgets (VaR, tail risk, Alpha/Beta, regime) | unchanged reads: `equityDailyReturns` through `bookRiskInput`. Alpha/Beta reads the leg-derived annualisation helper (PERF-02). |
| A basis change inside the range, EUR view, a no-capital CSV strategy | 296, 296, 299 |

---

## Superseded and re-pointed rows built in 293 [288 § Superseded and re-pointed rows]

| # | Earlier contract or code | Now [288, verbatim] | 293 note |
|---|---|---|---|
| G3 | "198 OQ-9 / TRUST-04: the glance's YTD TWR and Max DD print at 2dp, for byte parity with the Scenario live strip" | "the glance prints at the factsheet's 1-decimal precision and must equal the factsheet (PERF-01). **This supersedes Phase 198 OQ-9 / TRUST-04's 2-decimal byte match with the Scenario live strip, by founder ruling 2026-12-20 ("1 decimal, match factsheet").** Scenario's live strip is out of scope; whether 293 moves it onto the same series is 293's plan decision, recorded there." | Applied per cell in §S4 Glance (C7, C8, OI-1). The Scenario strip stays on its own engine and keeps its own precision (293-CONTEXT). |
| G6 | "`BOOK_FIGURES_SERIES_CAPTION` `Return and risk: live allocation, blended from each key's daily returns.`" | "the S4 caption" | The USD caption and its no-compute-time form in §S4. |

**Copy that leaves the page in 293.** Each line goes RED in a test before it is removed (Rule 9) [288 § Copy that leaves the page]:
- `Return and risk: live allocation, blended from each key's daily returns.`

---

## Acceptance matrix rows for 293's surfaces [288 § Acceptance matrix]

288's cells are quoted for the columns 293 builds. "seam" names the later owner.

| Screen / element | 1 strategy (key) | 1 strategy (CSV) | several (keys) | several (keys + CSV) | USD | EUR | incomplete day | basis-change date | empty / refused |
|---|---|---|---|---|---|---|---|---|---|
| Per-strategy breakdown: Contribution YTD (293's column only) | "contribution = own return (FQ-2)"; the cell equals the Total and the glance `YTD TWR` | seam: 299 | the linked contributions; Total = the glance `YTD TWR`; departed caption when departed keys contributed | seam: 299 (`not weighted: no capital figure`) | `+3.2 pts`, 1dp, toned | seam: 296 | the not-priced row keeps its stored contribution | seam: 296 | not rendered with the table; payload without stored contributions: column not rendered |
| Book performance (glance + factsheet + equity chart) | "that key's own series" | seam: 299 | "one composed series on glance, factsheet and curve; contributions in S2 (S4)" | seam: 299 (`allocation.figures.no-capital-excluded`) | "`Return · USD`; factsheet 1dp; stamp `computed_at`" | seam: 296 | seam: 291 (`allocation.unpriced-history`, extended) | seam: 296 | "rebuilding: shipped `—` cells + `MissingDataMessage`; under 3 days: `FactsheetWarmupNote`; KPI gate: `annualizedCell` withheld"; no compute time: caption without `Computed …`, Terms row `—` |
| Risk section `#risk` | "all six widgets: decomposition one bar at weight and risk contribution `100.0%`; correlation 1×1 diagonal `1.00` + `Correlations appear once your allocation holds a second strategy. …` (FQ-2)" | seam: 299 | "six widgets; decomposition by capital share (EXPO-03)"; the weight table; pre-289 payload: `allocation.risk.decomposition-pending` | seam: 299 (`allocation.risk.no-capital-excluded`) | `Risk · USD` | seam: 296 | "days left out per key are named in S4's history line; no extra line here" | seam: 296 | "history not ready: shipped line; per-widget thresholds as shipped" |

---

## Copywriting Contract

Voice [288]: "declarative, sentence case, active voice, a number wherever one exists, each limitation stated with its threshold, no exclamation marks (DESIGN.md Voice, AI-Slop Ban)." Every degrade sentence goes through the registry (`src/lib/degrade-warnings.ts`) and renders through `DegradeLine`.

| Element | Copy | Origin |
|---------|------|--------|
| Primary CTA | No new primary CTA in 293. The shipped `+ Allocation` (header) stays. | 288 |
| S2 column header | `Contribution YTD` | 288 §S2 |
| S2 contribution figure | `{±x.x} pts`, e.g. `+3.2 pts`, `0.0 pts` | 288 § Words |
| S2 departed keys | `Includes {±x.x} pts from keys no longer in your allocation.` | 293-CONTEXT draft, **[ASSUMPTION — founder to confirm]** |
| S2 contribution `—` (sr-only) | `No contribution to show for this year yet.` | new, **[ASSUMPTION — founder to confirm]** (OI-8) |
| S4 group eyebrows | `Return · USD`, `Risk · USD` | 288 §S4 |
| S4 caption | `Return and risk: one series for your allocation, each strategy weighted by its capital the day before. Computed {day, HH:MM UTC}.` | 288 §S4 |
| S4 caption, no compute time | `Return and risk: one series for your allocation, each strategy weighted by its capital the day before.` | 288 §S4, first sentence only (293-CONTEXT) |
| Empty state heading | none: 293 adds no empty-state heading. The shipped `EmptyState` (no eligible key) is unchanged. | shipped |
| Empty state body (rebuilding) | glance cells `—` + the shipped sr-only `No live figures yet. See the note below.` | shipped |
| Factsheet stamp (Overview) | `Factsheet computed {day}` / `Factsheet computed —` | shipped `TermsPanel` |
| S7 stamp | `Risk · USD` | 288 §S7 |
| S7 weight table headers | `Strategy`, `Weight (capital share)`, `Risk contribution` | 288 §S7 for `Weight (capital share)`; `Strategy` as 288 §S2; `Risk contribution` is the shipped tooltip label `Risk Contribution` in sentence case |
| S7 one strategy | `Correlations appear once your allocation holds a second strategy. Each pair needs at least 2 overlapping days of returns.` | 288 §S7 (FQ-2) |
| Error state (decomposition, pre-289 payload) | `allocation.risk.decomposition-pending`: `The risk decomposition appears after the next daily recompute.` (link none) | new, **[ASSUMPTION — founder to confirm]** (OI-6) |
| Error state (a key with no per-key series) | `allocation.risk.no-returns-excluded`: `{names} {is|are} not in the decomposition or the correlation matrix: {it has|they have} no daily returns yet.` (link none) | new, **[ASSUMPTION — founder to confirm]** (OI-7) |
| Error state (an S2 key not priced on the latest day) | `allocation.risk.not-priced-excluded`: `{names} {is|are} not in the decomposition: {it is|they are} not priced for {day}, so {it has|they have} no weight.` (link none; `{day}` as in 289's `not priced for {day}`) | new, **[ASSUMPTION — founder to confirm]** (OI-18) |
| S7 history not ready | `This section needs your allocation's history. See the note above.` | shipped |
| S7 empty | `No strategy data for risk decomposition`; `No correlation data available` | shipped |
| Destructive confirmation | none in 293 | — |

**New registry ids** (closed vocabulary; origin: this UI-SPEC, the rows above): `allocation.risk.decomposition-pending`, `allocation.risk.no-returns-excluded`, `allocation.risk.not-priced-excluded`. None carries an action id.

---

## Responsive and accessibility (the 293 subset of [288])

- The Contribution YTD column sits in 289's `ResponsiveTable`; "`#main-content` never scrolls sideways at 320px" (`e2e/reflow-sweep-authed.spec.ts` covers `/allocations`; the several-strategy fixture now has six columns).
- Table semantics: `<th scope="col">` headers in both tables. "A `—` cell carries sr-only text naming why" [288]: the Contribution `—` carries `No contribution to show for this year yet.`
- The decomposition weight table is the accessible carrier of the weights; the Recharts chart keeps `accessibilityLayer={false}`.
- The glance's sr-only pointer stays as shipped.
- axe: `/allocations` Overview, one and several strategies, USD, must report zero `wcag2a`, `wcag2aa` and `best-practice` violations.
- Contrast [288]: `text-text-muted` #64748B on white is 4.85:1 and `text-text-secondary` #4A5568 well above AA, for the 10px and 12px captions.

---

## Open items (288 silent, in conflict, or resting on an unmeasured premise)

Each item names the gap and the default this spec builds to. Every default marked **[ASSUMPTION — founder to confirm]** is listed in the phase hand-back.

| # | Topic | Gap | Default this spec builds to |
|---|---|---|---|
| OI-1 | Glance precision (G3, C7, C8) | G3 says "1 decimal, match factsheet". The factsheet prints YTD at 2dp only, Max DD at 1dp (strip) and 2dp (rail). 288 § Words and the S1 mockup print Max DD at 2dp. | **[ASSUMPTION — founder to confirm]** YTD TWR 1dp signed; Max DD 12m 1dp (G3 over § Words and the mockup, Rule 7); Sharpe 2dp. Each glance cell equals the one factsheet cell named in §S4. The factsheet's 2dp `Year-to-date` and `Max Drawdown` rail rows are unchanged, because the rail is shared with strategy factsheets. The § Words sentence and the mockup are flagged to the 288 owner. |
| OI-2 | The 12m window | The factsheet stores no trailing-year drawdown. | `windowView` over the trailing 365 days ending on the last return day, the factsheet's own windowed derive (§S4). Anchored to the series, never the clock. **[ASSUMPTION — founder to confirm]** (CONTEXT's window anchor). |
| OI-3 | The compute stamp on Overview (C1) | CONTEXT expected `Computed · not yet`; it never renders on Overview. | The `TermsPanel` row (shipped `—`) and the caption's `Computed …` sentence, omitted when absent. No new copy. |
| OI-4 | The annualisation basis caption (C3) | 288 says the factsheet "already prints" one; none renders on Overview. | **[ASSUMPTION — founder to confirm]** no caption is added. The leg-derived basis is pinned by one test per arm (SC-2). A caption would be new copy inside the shared `FactsheetBody`. If the founder wants one, the shipped idiom `sample/{N} basis` (`BatchDPanels.tsx`) is the candidate to reuse. |
| OI-5 | The weight column (C4) | 288 names a `Weight (capital share)` column on a widget that has no table. | **[ASSUMPTION — founder to confirm]** the weight table in §S7 Anatomy: the smallest carrier in 288's table idiom, the one DOM the SC-4 test can read. |
| OI-6 | Decomposition on a payload without terminals | CONTEXT: the not-available state. 288 FQ-2: one strategy is 100.0% "by construction". | **[ASSUMPTION — founder to confirm]** one key: one bar at 100.0% (a single weight needs no capital). Two or more keys: `allocation.risk.decomposition-pending`, new copy. No shipped line fits: `No strategy data for risk decomposition` states no reason or threshold, and `A-WAIT-RECOMPUTE` ("They appear …") has no subject on its own. |
| OI-7 | A key with a terminal and no per-key series | CONTEXT: named, not dropped. No shipped line fits. | **[ASSUMPTION — founder to confirm]** `allocation.risk.no-returns-excluded`, new copy, shaped like 288's `allocation.risk.no-capital-excluded`. |
| OI-8 | A Contribution `—` | 289's `No return to show for this year yet.` would sit beside a Return YTD that may print a value, so it is not true for this cell. | **[ASSUMPTION — founder to confirm]** new sr-only `No contribution to show for this year yet.` The planner may remove the state by having the compose write an entry, `0`, for every key with a terminal; then the cell prints `0.0 pts`. |
| OI-9 | A payload written before the 293 compose | 288 gives no reading. | **[ASSUMPTION — founder to confirm]** the column is not rendered (289's shipped table), so no new copy is needed. It appears after the next compose on a build carrying the 293 backend PR. |
| OI-10 | Contribution rounding | 288's rounding caption covers money only. Printed 1dp rows can miss the printed Total. | **[ASSUMPTION — founder to confirm]** no caption for points. The test pins the unrounded sum. |
| OI-11 | `allKeysStale` | At HEAD the stale flag blanks the glance cells while the factsheet below prints, which breaks PERF-01 parity. 288 is silent. | **[ASSUMPTION — founder to confirm]** the glance prints what the factsheet prints; the shipped `StalenessBanner` stays the staleness cue for both. |
| OI-12 | One strategy: contribution = own Return YTD | The row's Return YTD reads the per-key dailies (289's `returnYtd`). The contribution and Total read the composed series. So 288's "equal" is a property of the data, not of the code. | The test pins contribution = Total = composed YTD TWR. The equality with the row's own Return YTD is checked on the one-key fixture and in the founder's UAT (298). A difference there is a data finding, not a rendering rule. |
| OI-13 | Who adds `· USD` | 288 places `Return · USD` / `Risk · USD` and the `Risk · USD` stamp in §S4 and §S7 "in both views". | 293 adds the USD arm (§S4 and §S7 are 293's); 296 adds the EUR arm. A scope reading, flagged so the planner of 296 does not add it twice. |
| OI-14 | The glance header stamp | `Figures through {day}` reads the retired baseline's series end. After 289, the AUM row's `As of {day}` names the curve's last day as well. | Re-sourced to the composed series' last return day, form unchanged. That the two stamps can print the same day is flagged, not redesigned. |
| OI-15 | 289's OI-4 and OI-5 | 289 omitted the Contribution column until 293, and printed the Total Return YTD from the glance's value at a different precision. | Closed: the column is added (§S2), and the glance and the Total row now print one value at 1dp. |
| OI-16 | Scenario live strip | G3 leaves it to 293. | It stays on its own engine and its own precision (293-CONTEXT, **[ASSUMPTION — founder to confirm]**); only the glance stops reading `liveBaselineMetrics`. |
| OI-17 | A series that starts after the year's first session (C11) | 288 equates the Total contribution, the Total Return YTD and the glance `YTD TWR`, and lets an S2 row's Return YTD run `from {day}`. The factsheet withholds YTD for such a series. | **[ASSUMPTION — founder to confirm]** the glance follows the factsheet (`—`, 169 D-11); the S2 Total Return YTD reads the glance value (289 OI-5), so it prints `—`; the Contribution column prints `—` (one gate, §S2). Row Return YTD keeps 289's `from {day}` form. The alternative the founder may prefer: contributions and the Total measured `from {first day}` with 288's `from {day}` caption, which leaves the glance as the one `—`. A new allocation sees no contributions until its first full calendar year under the default. |
| OI-18 | An S2 key not priced on the latest day, in S7 | 288 keeps it in S2 and gives S7 no reading. It has no terminal, so no capital weight. | **[ASSUMPTION — founder to confirm]** in the correlation, out of the decomposition, named by `allocation.risk.not-priced-excluded` (new copy), following 288's FQ-5 pattern. |

---

## UI Considerations

Step 9.5 probe run 2026-12-21 (autonomous mode; the founder could not be asked, so kind-confirmation was done by the orchestrator per the `--auto` convention). The engine classified the S2 Contribution column and the S7 decomposition/weight table (17 applicable categories) and left the glance, the factsheet stamp and the correlation matrix unclassified; the orchestrator authored those three from the prose (rows below). Every engine category is resolved below; one row (S7 decomposition, loading) was added by the probe. Copy lives in § Copywriting Contract and is not restated.

Applicable state considerations resolved: 23 covered, 3 backstop, 0 unresolved. Rows citing an OI rest on a default marked **[ASSUMPTION — founder to confirm]**; the planner lifts them as assumptions, not as settled truths.

| Category | Element(s) | Status | Resolution / Reason |
|----------|------------|--------|---------------------|
| populated | S2 Contribution YTD | ✅ covered | Each row prints its stored contribution in points at 1dp; the Total prints their sum and equals the glance YTD TWR value. |
| empty | S2 Contribution YTD | ✅ covered | A payload without stored contributions renders 289's table without the column (OI-9); AUM refused or terminals absent: no table. |
| partial | S2 Contribution YTD | ✅ covered | A row key with no stored entry, or a glance `YTD TWR` of `—`, prints `—` with the sr-only reason (OI-8, OI-17); keys with no S2 row render as the departed caption (CONTEXT assumption). |
| zero-one-many | S2 Contribution YTD | ✅ covered | One strategy: the row's contribution equals the Total; many: rows sum (unrounded) to the Total. |
| error | S2 Contribution YTD | ✅ covered | A non-finite stored value prints `—`, never `0.0 pts`. |
| overflow | S2 Contribution YTD | 🧪 backstop | The six-column table scrolls inside `ResponsiveTable`; `#main-content` never scrolls sideways at 320px (reflow sweep, several-strategy fixture). |
| loading | S2 Contribution YTD | ✅ covered | Server-rendered with the page; no client loading state. |
| populated | S4 glance | ✅ covered | YTD TWR, Sharpe and Max DD 12m come from the one `FactsheetPayload`; each prints the same string as its named factsheet cell. |
| empty | S4 glance | ✅ covered | Rebuilding or untrustworthy: `—` cells with the shipped sr-only pointer when the note renders below. |
| error | S4 glance | ✅ covered | No compute time: the caption drops its `Computed …` sentence; nothing prints the load time. |
| partial | S4 glance | ✅ covered | Under the KPI gate the Sharpe is withheld through `annualizedCell`; YTD and Max DD 12m show. A trailing year under 2 returns prints Max DD 12m `—`. A series not covering the year's first session prints YTD TWR `—` (C11, OI-17). Every key stale: values print under the banner (OI-11). |
| loading | S4 glance | ✅ covered | Server-rendered; no client loading state. |
| populated | S4 factsheet stamp | ✅ covered | `Factsheet computed {day}` reads `derivedCurveComputedAt`. |
| error | S4 factsheet stamp | ✅ covered | No compute time: `Factsheet computed —` (shipped never-computed form). |
| populated | S4 annualisation | ✅ covered | Any crypto leg annualises on 365; an all-MT5 allocation on 252; one test per arm, derived from the legs. |
| populated | S7 decomposition | ✅ covered | Weights are capital shares from the per-key terminals; a key with no holdings rows gets its capital weight, shown in the weight table (OI-5). |
| empty | S7 decomposition | ✅ covered | Two or more keys on a payload without terminals: `allocation.risk.decomposition-pending` (OI-6); no key with a series: the shipped empty line. |
| partial | S7 decomposition | ✅ covered | A key with a terminal and no series is named by `allocation.risk.no-returns-excluded` (OI-7); an S2 key not priced on the latest day is named by `allocation.risk.not-priced-excluded` and stays in the matrix (OI-18). |
| zero-one-many | S7 decomposition | ✅ covered | One strategy: one bar and one table row at 100.0%; many: sorted by capital share descending. |
| loading | S7 decomposition | ✅ covered | Computed in the browser from the server-rendered payload; no fetch, so no loading state. |
| error | S7 decomposition | ✅ covered | Capital summing to zero or non-finite prints the shipped empty line, never equal weights. |
| overflow | S7 weight table | 🧪 backstop | Long key labels wrap in the Strategy cell; the table scrolls inside `ResponsiveTable` at 320px. |
| populated | S7 correlation | ✅ covered | With terminals: the S2 key rows with a series; without: the shipped key set (C5, OI-18). |
| zero-one-many | S7 correlation | ✅ covered | One strategy: the 1×1 matrix and the second-strategy caption. |
| empty | S7 correlation | ✅ covered | No key with a series: the shipped `No correlation data available`. |
| long-text | S2 departed caption | 🧪 backstop | The caption wraps at 320px; verified visually. |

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
