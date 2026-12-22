---
phase: "291"
slug: "fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with"
status: approved
reviewed_at: "2026-12-21"
shadcn_initialized: false
preset: none
created: "2026-12-21"
---

# Phase 291 — UI Design Contract

> A **scoped derivative** of the approved 288 UI-SPEC. It is not a new design. gsd-ui-researcher wrote it and gsd-ui-checker verifies it.
>
> **Parent contract.** `288-UI-SPEC.md`, approved by the founder on 2026-12-20, verbatim "Design approved". The ROADMAP says Phase 291 is "Built to the 288 UI-SPEC".
>
> **Precedence.**
> - Where this file and 288 differ, 288 wins and the difference is a defect in this file, with one exception: where 288 and `DESIGN.md` disagree, this file follows `DESIGN.md` and lists the point in § Open items (Rule 7).
> - Every 288 copy string, token, size and state below is quoted verbatim, with its 288 section in brackets, for example [288 §S1].
> - What 288 leaves open for 291 (the per-input wording on the census sites, the native caption's exact form, the holdings row basis) is filled here, in 288's voice (`DESIGN.md` § Voice / microcopy), and each such line is marked **new in 291**.
> - A choice no binding source rules is taken as the recommended default and marked `ASSUMPTION (founder to confirm)`. This agent had no founder channel.
>
> **What 291 builds** (291-CONTEXT, Phase Boundary; FX-02, FX-03, FX-06): the S1 amber incomplete line [288 §S1], the S2 native amount and rate caption [288 §S2], EUR keys reaching the S2 `not priced for {day}` row, the extended history line [288 §S4], G8 [288 § Superseded rows], the EUR rows of S9 [288 §S9], the holdings value basis for EUR, EURC and EURI, and the per-input wording of every BTC-only sentence in the 291-CONTEXT census.
>
> **Gate on 289's UI.** `AumRow` (a private function in `GlancePanel.tsx`), `AumByStrategyTable`, `NotInAumList` and 289's degrade-registry entries exist only on branch `phase-289-bookaum`, read at `41a2a2413`. The S1 and S2 parts of this spec are built on 289's UI **after it merges to main** and never duplicate it (291-CONTEXT, "Gated on 289's UI"). If 289's UI has not merged when the UI plan's wave comes, that plan stops and the phase reports it.
>
> **PR tags** (291-CONTEXT A-3). Each element below carries one tag:
> - `[PR-A]`: on main, not held. It moves no displayed MT5 figure.
> - `[PR-B held]`: reachable only once EUR is an MT5 account unit. Held until 155.2 passes (P-12).
> - `[PR-UI]`: needs 289's merged UI. Whether it is held is decided by A-3 and OI-9 below, not by this spec.
>
> **Researched at** `922b1726c` (this phase's branch; `src/` and `analytics-service/` equal main `7e5dfabe8`) and at `41a2a2413` (branch `phase-289-bookaum`, read-only) on 2026-12-21. Cite code by symbol, because line numbers drift.

---

## Scope map: 288 element → 291

| 288 element | Built in 291 | Not 291 (owner) |
|---|---|---|
| §S0 USD / EUR toggle | no | 296 (FX-08) |
| §S1 AUM headline | the amber incomplete line, `allocation.aum.incomplete` and `allocation.aum.incomplete-btc` [PR-UI] | the rest of S1: 289. `allocation.eur.fixing-stale` and `allocation.eur.no-fixing`: 296 |
| §S2 AUM by strategy | line 2's native amount and rate for a non-USD key [PR-UI]; EUR keys reaching the shipped `not priced for {day}` row (no new copy) [PR-UI] | `counted in USD from {date}`: 296 (FX-07). Contribution YTD: 293. EUR view: 296 |
| §S3 Not in AUM | no new line. A EUR key leaves `allocation.not-in-aum.unit` once it converts (SC-1) [PR-B held] | 289, 294, 295 |
| §S4 history line | `allocation.unpriced-history` extended with the input, as a EUR twin entry [PR-A] | the rest of S4: 293, 296 |
| §S5 Basis changes | no | 296 (FX-07) |
| §S6 Holdings | the value basis on EUR, EURC and EURI rows (FX-03) [PR-A], and on a EUR MT5 account row [PR-B held] | exposure, positions layout: 292. EUR view: 296 |
| §S9 key row | the EUR-denominated and EUR-no-fixing rows [PR-B held] | the rest of S9: 289 |
| G8 | yes: the dated arm of `UnpricedAccountNote` leaves the page [PR-UI] | — |
| Other G rows | no | 289, 292, 293, 294 |

---

## Corrections measured at HEAD

Measured at `922b1726c` and `41a2a2413` on 2026-12-21. Each one changes what the planner reads in 288, 291-CONTEXT or the coordinator brief.

| # | Premise | Measured | Consequence |
|---|---|---|---|
| C1 | The census lists `allocation.unpriced-whole` as BTC-only copy. | Its text is `The total {also leaves\|leaves} out {labels} entirely: {it\|they} cannot be priced in USD right now. ` + A-CONTACT-CHECK. It names no input. 289 renders it in S3 through `NotInAumList` (`native_unpriced` → `allocation.unpriced-whole`). | Stays verbatim. It is true for a EUR key with nothing priced, as 288 §S3 requires ("shipped `allocation.unpriced-whole`, moved here"). |
| C2 | `A-WAIT-CLOSE` becomes wrong once EUR converts. | Its sentence `It is priced once that day's BTC close is stored.` is true for a BTC input. It is wrong only if a EUR sentence ends on it. | Stays verbatim and ends only BTC sentences. Every EUR sentence ends on the new `A-WAIT-FIXING` [288 § New action ids]. |
| C3 | `allocation.unpriced-dated` is replaced by the S1 line (G8). | Its only render site is the dated arm of `UnpricedAccountNote` in `AllocationDashboardV2.tsx` (both branches). The history arm sits in the same component. | 291 removes the dated arm and deletes the entry. The history arm stays where it is (§ History line). |
| C4 | S2 needs a `not priced for {day}` row (brief). | 289 built it: `allocation.aum-by-strategy.not-priced` (class `provenance`, scope `key_day`) as the amber caption and as the Capital cell's sr-only text, fed by `buildStrategyRows` from every `kind: "dated"` unpriced entry, whatever its input. | 291 adds **no** S2 incomplete copy. A EUR key reaches the row once the payload names it. |
| C5 | A euro formatter exists (288 § Component Inventory: "A euro twin of each money formatter is added"). | `src/lib/dollar-validation.ts` exports `formatUsd`, `formatUsdSigned`, `formatUsdPrice`, `signAtCents` and `isValidDollar` on both branches. No euro formatter. | 291 adds `formatEur` (whole euros, FQ-9) and one rate formatter (§ Number formats). `formatEurSigned` and `formatEurPrice` stay 296's. |
| C6 | `{N}` is `FX_MAX_CARRY_DAYS`, never retyped. | `FX_MAX_CARRY_DAYS: Final = 4` in `analytics-service/services/fx_rates.py`. No TypeScript value carries it. The precedent for a Python constant in TS copy is `DUST_NAV_FLOOR_USD` (`src/lib/aum-breakdown.ts` on 289), pinned by `src/__tests__/aum-breakdown-literal-pin.test.ts`, which reads the Python file raw. | 291 adds one TS constant for the carry limit, pinned the same way. Copy interpolates it. No sentence contains a typed digit for it. |
| C7 | The MT5 poll's unpriced note is plain copy. | `MT5_NATIVE_UNPRICED_NOTE = "No BTC close stored for {day} yet; left out of holdings."` in `allocator_positions.py` is end-user copy rendered verbatim, and `test_allocator_positions_non_ccxt.py` pins it at 60 characters or fewer. | Its EUR twin must fit 60 characters at its longest (§ Census, row 8). |
| C8 | EUR, EURC and EURI rows read as cash (288 §S5 "a key with EUR, EURC or EURI cash"; §S6 "a EUR cash row"). | `CASH_SYMBOLS` (`src/lib/closed-sets.ts`, pinned to Python `STABLECOINS`) holds USDT, USDC, DAI, BUSD, TUSD, FDUSD and USD. A spot row carries no `quantity_unit`; only the MT5 native row sets it. A holdings row has no field for the fixing day of its mark. | The Type cell is OI-4. The holdings basis needs a stored fixing day (OI-5). |
| C9 | 288 §S2 anatomy prints `€400,000 at 1.1000`. | `DESIGN.md` § Numbers Contract, the EUR row added by 288's own PR: "An exchange rate reads USD per 1 EUR at 4 decimals (`1 EUR = 1.1000 USD`), as the ECB publishes it, and always beside its fixing date." | This spec follows `DESIGN.md` (OI-1). |
| C10 | Strategy-side BTC copy (factsheet `No USD view: …`, Scenario benchmark notes) needs per-input wording. | 291-CONTEXT A-2: a EUR account in strategy mode stays refused by name (`Returns in {code} are not supported yet`). No EUR strategy reaches a USD view. | That copy stays verbatim and is out of scope. |

---

## Design System

| Property | Value |
|----------|-------|
| Tool | none. There is no `components.json` (measured at `922b1726c`). As in [288 § Design System]: "The project uses hand-authored primitives under `src/components/ui/`, with `DESIGN.md` as its design system. shadcn gate: not applicable." |
| Preset | not applicable |
| Component library | Project-authored primitives [288] |
| Icon library | none. Inline SVG only. Permitted glyphs `— · × ✓ ⚠`, each only beside text [288]. 291 uses `⚠` (the S1 line), `—` and `·`. |
| Font | Instrument Serif (page title only), DM Sans (prose), Geist Mono (`.font-metric` / `font-mono` tabular-nums: figures and uppercase eyebrows). No new font [288]. |

No package is added (291-CONTEXT, "No migration is expected"; no dependency named).

---

## Component Inventory

Enumerated by `ls src/components/ui/*.tsx | grep -v '\.test\.tsx$' | wc -l` — 25 components — src/components/ui@922b1726c (a project-authored directory, not an installed package, so the version slot is the HEAD it was read at) — 2026-12-21.

The tool lookup does not apply (Tool: none), so the filesystem count is the only source. The 25 files are: Badge, Button, Card, CardShell, CollapsibleSection, Disclaimer, EmptyStateCard, Field, InfoBanner, Input, LiveRegion, Modal, NowrapWords, PrintButton, ScopedBanner, Select, Skeleton, Table, Tabs, Term, Textarea, TimeframeSelector, Tooltip, VerifiedBadge, WarningBanner. The count matches 288 (`cb1825722`) and 289 (`3d2b3f626`).

This list is **non-exhaustive**: it names the known-good parts 291 touches. Look for an existing part before you write a new one. **291 adds no component.**

| Component | Import path | Use in 291 |
|-----------|-------------|------------|
| `AumRow` (private, inside `GlancePanel`) | `src/app/(dashboard)/allocations/components/GlancePanel.tsx` (289) | Gains the amber incomplete line after its strategy line (§S1) |
| `AumByStrategyTable` (288 calls it `StrategyBreakdownTable`; 289's name is the real one) | `…/allocations/components/AumByStrategyTable.tsx` (289) | Line 2 (`keyLine2`) gains the native amount and rate (§S2). The `not priced` row is unchanged. |
| `buildStrategyRows`, `KeyTerminal` | `src/lib/aum-breakdown.ts` (289) | The terminal gains the native fields (§S2 Reads). The dated-row rule is unchanged. |
| `UnpricedAccountNote` (private) | `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx` | Loses its dated arm (G8); its history arm renders the BTC and EUR history entries |
| `DegradeLine` + `degradeSegments`, `labelSegments` | `src/components/degrade/DegradeLine.tsx`, `src/lib/degrade-warnings.ts` | Every new or changed incomplete sentence. "The copy lives in the registry, never inline (199 D-04)." [288] |
| `HoldingsTable` (`nativeValueBasis`) | `…/allocations/components/HoldingsTable.tsx` | The Value cell's basis (`title` + sr-only) for EUR, EURC, EURI and EUR-unit rows (§S6) |
| `balanceSegment` | `src/components/exchanges/AllocatorExchangeManager.tsx` | The S9 EUR rows (§S9) |
| `unavailableSentence` | `src/lib/departed-history.ts` | The EUR arm of the `native_unpriced` sentence |
| Formatters `formatUsd`, `formatUsdPrice`, `formatDay`, `formatCloseDay`, `nativeAmount` | `src/lib/dollar-validation.ts`, `src/lib/utils.ts`, `src/lib/factsheet/returns-unit.ts` | Unchanged. 291 adds `formatEur` and the rate formatter beside the dollar ones (C5). |

---

## Spacing Scale

Declared values (DESIGN.md 4px base; the subset of [288 § Spacing Scale] that 291 touches):

| Token | Value | Usage in 291 |
|-------|-------|--------------|
| xs | 4px | The S1 incomplete line below the strategy line (the shipped `AumRow` grid `gap-y-1`); the S2 `not priced` caption above its row text (shipped `mt-1`) |
| sm | 8px | Not used by new elements |
| md | 16px | Panel cell horizontal padding (`px-4`), shipped |
| lg | 24px | Not used by new elements |
| xl | 32px | Not used by new elements |
| 2xl | 48px | Not used |
| 3xl | 64px | Not used |

Exceptions:
- 12px (`py-3`): the shipped `AumRow` and `AumByStrategyTable` cell padding [288].
- 44px minimum row height for the S2 rows and the holdings rows, as shipped [288].

---

## Typography

291 adds no size and no weight. Its text sits in the four sizes and two weights of [288 § Typography]:

| Role | Size | Weight | Line height | Where in 291 |
|------|------|--------|-------------|--------------|
| Micro eyebrow | 10px (`text-micro`, Geist Mono, uppercase) | 600 | 1.4 | Not used by new text |
| Caption | 12px (`text-caption`, DM Sans; Geist Mono for a figure inside it) | 400 | 1.5 | S2 line 2 with its native amount and rate; the S2 `not priced for {day}` caption (shipped) |
| Body | 14px (`text-sm`, DM Sans) | 400 | 1.5 | The S1 incomplete line [288: "the incomplete line" is Body]; the history note (shipped `text-sm`) |
| Headline figure | 24px (`text-h2`, `.font-metric`) | 600 | 1.2 | The AUM figure, unchanged |

Shipped exceptions, kept byte for byte: the S9 balance segment stays on its shipped micro caption line [288 §S9]; the holdings basis is `title` and sr-only text, so it has no visible size.

---

## Color

| Role | Value | Usage |
|------|-------|-------|
| Dominant (60%) | #F8F9FA (`bg-page`) | Page background [288] |
| Secondary (30%) | #FFFFFF (`bg-surface`) | The glance panel, the S2 table, the holdings table [288] |
| Accent (10%) | #1B6B5A (`accent`) | Only the elements listed below. 291 adds no accent use. |
| Destructive | #DC2626 (`negative`) | 291 has no destructive action. `negative` appears only where shipped: a finite negative return under the tone gate. |

Accent reserved for (the shipped elements on the surfaces 291 touches; [288 § Color]):
1. The header `+ Allocation` button (existing).
2. The active tab's underline and text (existing).
3. Inline links inside degrade lines ("Exchanges page", "contact form"). No 291 sentence carries a link: `A-WAIT-FIXING` and `A-WAIT-CLOSE` are `link: "none"`.
4. Focus rings (`outline-accent`, full opacity).

Semantic gates [288, binding]:
- **Amber** (`text-warning` #B45309, no fill) in 291 is gate (a) only: "the S1 incomplete-day line (ruled — FQ-1) and the S2 `not priced for {day}` caption". Both are recoverable: the day is priced once its input is stored.
- **Muted** (`text-text-secondary`): S2 line 2 with the native amount and rate, the history note (shipped muted `role="status"`).
- "A `—` cell is colourless." The Capital `—` of an incomplete key carries no tone.
- "**Red** is never used for absence, a zero, an exclusion, a refusal or an incomplete day." A missing rate or price is never red.

---

## Number formats [288 § Words, labels and number formats; DESIGN.md § Numbers Contract]

- Dates: `formatDay` / `formatCloseDay` (`Mar 15, 2027`), UTC, no yearless form. The one exception is the shipped 60-character MT5 poll note, which is already yearless (`Oct 8`), and its EUR twin (§ Census, row 8).
- USD amounts: whole dollars via `formatUsd`. A BTC close is a price, so `formatUsdPrice` (`$100,000.00`).
- **EUR amounts (new in 291, FQ-9 form):** `formatEur`, added to `src/lib/dollar-validation.ts`: whole euros, symbol first, en-US separators (`€400,000`; negative `-€100,000`, the `toLocaleString` output the dollar amounts use). Null is `—`.
- **The rate (new in 291, FQ-9 form):** one formatter in `src/lib/dollar-validation.ts` (the name is the planner's) that prints `1 EUR = 1.1000 USD`: USD per 1 EUR, exactly 4 decimals. Null is `—`. A call site never inlines `toFixed` (DESIGN.md: "one formatter module per surface family").
- **The rate is always beside its fixing date** (DESIGN.md). Every 291 surface that prints a rate prints the fixing's **own** date, read from a stored field, never the valuation day and never a client clock.
- Native quantities: `nativeAmount` (`0.5 BTC`, `400,000.00 EUR`), as shipped. `nativeAmount` is for a quantity in a table cell and the holdings basis. `formatEur` is for a euro amount stated as money (S2 caption, S9).

---

## The two inputs (the closed set every sentence below picks from)

291-CONTEXT: "each `unpriced_native_keys` entry gains an `input` field, `"eur_rate"` or `"btc_close"` (or the unit code; planner's choice of token, closed set), additive so a payload written before 291 still reads as BTC." The tokens below are this spec's names for the two members. The planner may rename them, but the set stays closed at two.

| Input | Unit it prices | What is missing when a day is incomplete | Action |
|---|---|---|---|
| `eur_rate` | EUR, and EURC and EURI at 1:1 with EUR (FX-03) | no ECB fixing dated on that day or within `{N}` days before it (P-4, the 290 read rule) | `A-WAIT-FIXING` |
| `btc_close` | BTC | no stored daily BTC close for that day | `A-WAIT-CLOSE` (shipped) |

Reading rules (they bind every site in this spec):
- **No `input` field** (a payload or row written before 291) reads as `btc_close`. Before 291, BTC was the only priced native unit (291-CONTEXT).
- **An `input` token outside the set** never produces a per-input sentence. A dated entry keeps its S2 row (`not priced for {day}`, which names no input), because "a key that is incomplete on the latest day stays in S2" [288 §S3]. It is never moved to S3 and never dropped. Its S1 sentence is OI-6. `ASSUMPTION (founder to confirm)`.
- **Order** when both inputs appear on one surface: EUR first, then BTC [288 §Copywriting: "When both inputs are missing on the same day, both sentences render, EUR first."]. 291 applies the same order to the history line.
- **`{N}`** is the TS carry-limit constant pinned to `FX_MAX_CARRY_DAYS` (C6).

---

## S1 — The incomplete-day line in the AUM headline (FX-06, P-9) [288 §S1] [PR-UI]

**Place** [288 §S1 Anatomy]. Inside `AumRow`, after the strategy line, spanning the row (`@lg:col-span-2`), 4px below it (the row's shipped `gap-y-1`).

```
AUM                                   As of Mar 15, 2027 · computed Mar 16, 2027, 01:52 UTC
$810,000
5 strategies · 3 counted in AUM
⚠ Mar 15, 2027 is incomplete: the AUM leaves out MT5 — EUR account for that day, because
  no ECB fixing from that day or the 4 days before it is stored. It is priced once an ECB
  fixing for that day is stored.
```

(The mockup is 288's. Its "4" is the example value of `{N}`, never typed into copy.)

**When it renders.** "only when the curve's **last** day is incomplete for at least one key (P-9)" [288 §S1]:
- Source: the `unpriced_native_keys` entries the TS reader reads as `kind: "dated"` (`unpricedNativeAccounts`). The compose writes a dated entry only for "each such key left out of the curve's LAST day" (`compose_allocator_equity` docstring). An entry with only `hole_days` is the history line's, never this one's.
- Only when `aum !== null`. A refused AUM prints S1's refused caption and no incomplete line [288 §S1 States].
- A payload written before 289 (terminals absent) still renders the line: it reads the unpriced list, not the terminals.

**Anatomy.** `AumRow` holds "at most one amber incomplete line" [288 § Component Inventory, `AumRow`], built from "one `DegradeLine` per input kind" [288 §S1]:
- One `<p>` (the line), `text-sm text-warning`, no fill, `data-testid="glance-aum-incomplete"`, holding at most two sentences: the EUR sentence first, then the BTC sentence, one space apart.
- One `⚠` glyph, in its own `<span aria-hidden="true">`, at the start of the `<p>` and beside the text. The glyph is **not** part of the registry text, so the registry tests compare the sentences alone.
- Each sentence is one `DegradeLine` from its registry entry, naming every key that lacks that input. The key labels are its label segments (semibold, `text-text-primary`, the shipped `DegradeLine` label style), sorted by label and joined by `labelSegments`.
- `{day}` is the entries' own `day` (the day whose input is missing), via `formatCloseDay`. It is never replaced by the As-of day. Keys of one input with different days in one payload, and a `day` that differs from the As-of day, are OI-7.
- **New in 291:** the AUM figure's `aria-describedby` lists the stamp line's id and then the incomplete line's id, so a screen reader hears the figure, its day and the incomplete fact together. 288 names only the stamp. This keeps the stamp and adds the line.
- Not `role="status"`: the line is static at first render, like S3.

**Registry entries** (new in 291; copy verbatim from [288 §Copywriting]):

| Id | Class / scope | Action | Text |
|---|---|---|---|
| `allocation.aum.incomplete` | `degrade` / `key_day` | `A-WAIT-FIXING` | `{day} is incomplete: the AUM leaves out {labels} for that day, because no ECB fixing from that day or the {N} days before it is stored. ` + A-WAIT-FIXING |
| `allocation.aum.incomplete-btc` | `degrade` / `key_day` | `A-WAIT-CLOSE` | `{day} is incomplete: the AUM leaves out {labels} for that day, because no BTC close is stored for that day. ` + A-WAIT-CLOSE |

**New action id** (origin: [288 § New action ids], quoted verbatim):

| Id | Sentence | Link |
|---|---|---|
| `A-WAIT-FIXING` | `It is priced once an ECB fixing for that day is stored.` | none |

`A-WAIT-FIXING-ANY` is 296's (the EUR view) and is not added here.

**States.**

| State | Reading |
|---|---|
| Latest day complete for every key | no line [288 §S1] |
| One EUR key without a rate on the latest day | the line with one `allocation.aum.incomplete` sentence naming it |
| One BTC key without a close on the latest day | the line with one `allocation.aum.incomplete-btc` sentence naming it. This replaces the shipped `allocation.unpriced-dated` sentence for that key (G8). |
| Both inputs missing on the same day | the one line with both sentences, EUR first, one `⚠` [288] |
| Several keys, one input, one day | one sentence, labels joined by `labelSegments` (`A and B`, `A, B and C`) |
| AUM refused (`—`) | no line; the refused caption [288 §S1 States] |
| Rate read failed (`FxFixingsReadError`) | never this line. The read raises in the derive (291-CONTEXT "a failed read raises; never an empty 'no fixings'"), so no new payload is written and the page keeps its stored figures with their `computed` stamp. A failed read is never named as a missing fixing. |

---

## S2 — AUM by strategy (FX-02, FX-06) [288 §S2] [PR-UI]

**Unchanged from 289** (cited, not re-specified): the columns, the Total row, the rounding caption, the sort, and the incomplete row ("Capital `—`. Amber caption: `not priced for {day}`. The key stays in the table, never in S3." [288 §S2 States]), built by 289 as `allocation.aum-by-strategy.not-priced` with the same text as the Capital cell's sr-only reason (C4). 291's delta:

1. **A EUR key reaches the incomplete row.** `buildStrategyRows` takes every dated entry whatever its input, so no code change is needed in the row builder. A test pins a EUR dated entry producing the row.
2. **Line 2 gains the native amount and rate** for a non-USD key that holds a terminal [288 §S2 Strategy cell: "venue · account unit, then the native capital and its rate for a non-USD key, then `feeds {strategy name}`"].

**Line 2, exact forms** (caption, `text-text-secondary`, 12px; segments joined by ` · ` in this order):

| Key | Line 2 |
|---|---|
| EUR-denominated, priced | `MT5 · EUR · €400,000 at 1 EUR = 1.1000 USD, ECB fixing of Mar 15, 2027 · feeds Alpha Fund` [PR-B held: reachable only once EUR is an MT5 unit] |
| BTC-denominated, priced | `MT5 · BTC · 0.5 BTC at $100,000.00, daily BTC close of Mar 15, 2027 · feeds Alpha Fund` |
| Non-USD key incomplete on the latest day (no terminal) | `MT5 · EUR` / `MT5 · BTC` (289's shipped form). No amount and no rate, because none was priced that day. |
| Non-USD key, native fields absent (a payload written before 291) | 289's shipped form, venue · unit. Never a computed rate. |
| USD-valued exchange account that holds EUR, EURC or EURI | 289's shipped form. No native part: the venue's USD equity already valued the euro balance, and P-3 keeps that field as it is. |
| USD-family key | 289's shipped form, unchanged |

- **New in 291:** the native segment `{native amount} at {rate}, {rate source} of {day}`. EUR: `{formatEur(native)} at {1 EUR = r USD}, ECB fixing of {fixing day}`. BTC: `{nativeAmount(native, "BTC")} at {formatUsdPrice(close)}, daily BTC close of {close day}`.
- 288's anatomy prints `€400,000 at 1.1000`. This spec prints the full rate and its fixing date, because `DESIGN.md` requires both (C9, OI-1).
- `counted in USD from {date}` is 296's (FX-07) and is not printed by 291. When 296 adds it, it sits after the native segment and before `feeds` [288 §S2 anatomy order].
- The Capital column stays in USD: "A non-USD key's native amount sits in the caption, never in the column." [288 §S2]

**Reads (stored fields).** "Native amount, unit and rate (caption): **added by Phase 291 (FX-02)**" [288 §S2 Reads]. The planner adds four fields to each 289 per-key terminal (`key_terminals[]`, read as `KeyTerminal`), named once in the plan:
- the native level on the curve's last day;
- the native unit (`EUR` or `BTC`);
- the USD-per-unit rate the compose used for that level;
- that rate's own date (the ECB fixing day, or the BTC close day).

The UI never derives a rate by dividing two stored figures, and never sums or reads `key_inputs` rows for it (288 R1). A terminal missing any of the four prints the 289 form.

- The four fields are payload, so they ship with the backend PR that writes the converted level: the BTC arm in PR-A (BTC byte-identical), the EUR arm in PR-B held. The TS reader that parses them ships with the payload. The caption that prints them is PR-UI.
- A test pins that native level × rate equals the row's Capital before rounding (one terminal, one rule), so the caption can never disagree with the column beside it.

---

## History line (FX-06) [288 §S4 States; §Copywriting "S4 history line"] [PR-A]

288: "An incomplete interior day for a key: the key's history line (`allocation.unpriced-history`, extended with the input name, §Copywriting) under the glance. The day is left out for that key. Never filled."

**Place and style: unchanged.** The history arm of `UnpricedAccountNote`, one muted `<p role="status">` under the glance (`text-sm text-text-secondary`), sentences one space apart, as shipped.

**Entries.** 288's template, `The equity history leaves out {label} on {n} {day|days}: no {BTC close|ECB fixing} is stored for {that day|those days}, so it could not be priced in USD. ` + A-WAIT-CLOSE / A-WAIT-FIXING, carries one input per sentence, while the shipped entry joins several keys in one sentence with one action. A mixed list cannot be one sentence, so the template becomes two entries, one per input:

Both entries are class `degrade`, scope `key`, surface `my-allocation`, as the shipped entry is.

| Id | Status | Action | Text |
|---|---|---|---|
| `allocation.unpriced-history` | shipped, **byte-identical** (its BTC arm is 288's template) | `A-WAIT-CLOSE` | `The equity history leaves out {label} on {n} {day\|days}[, … and {label} on {n} {day\|days}]: no BTC close is stored for {that day\|those days}, so {it\|they} could not be priced in USD. ` + A-WAIT-CLOSE |
| `allocation.unpriced-history-eur` | **new in 291** (the id is this spec's) | `A-WAIT-FIXING` | `The equity history leaves out {label} on {n} {day\|days}[, … and {label} on {n} {day\|days}]: no ECB fixing is stored for {that day\|those days}, so {it\|they} could not be priced in USD. ` + A-WAIT-FIXING |

- The plurality rules are the shipped entry's (`those days` when there are several keys or any key has more than one day; `they` when there are several keys).
- When both inputs have history entries, the EUR sentence renders first.
- Keeping the BTC entry byte-identical means the two BTC MT5 keys on PROD read exactly the sentence they read today.
- The EUR clause is 288's short form. It does not repeat the carry limit (OI-3).

---

## G8 — the dated note leaves the page [288 § Superseded rows, G8] [PR-UI]

| Earlier | Now | Why |
|---|---|---|
| `allocation.unpriced-dated` (`UnpricedAccountNote`, dated arm): `The total leaves out {labels} for {day}: no BTC close is stored for {that day\|those days} yet, so {it\|they} cannot be priced in USD. It is priced once that day's BTC close is stored.` | `allocation.aum.incomplete` / `allocation.aum.incomplete-btc` in S1 | "one fact, one sentence; the latest-day fact belongs to the headline (P-9)" [288 G8] |

- The dated arm and the entry are deleted in the same change that adds the S1 lines, so the fact never prints twice and never prints zero times.
- A test goes RED on the old sentence's presence before it is removed (Rule 9; 288 "Copy that leaves the page" convention).
- `UnpricedAccountNote` renders only when a history entry exists. Its shipped guard (`some((a) => a.kind !== "whole")`) narrows to the history kind.
- `src/__tests__/degrade-warning-scan.test.ts` pins, per scanned file, the set of registry ids the file names. The `AllocationDashboardV2.tsx` and `GlancePanel.tsx` rows of that census move together in the same change.

---

## S6 — Holdings rows valued at the EUR rate (FX-03, FX-02) [288 §S6]

288 rules the layout and says: "a price-gap row keeps the shipped `No price`; a EUR cash row with no fixing prints `—`". It does not say what a euro row's value basis reads. 291 fills that, using the shipped mechanism: `nativeValueBasis`'s string is the Value cell's `title` and its sr-only parenthesis. The table's visible cells do not change.

| Row | Value cell basis (`title` and sr-only) | PR |
|---|---|---|
| BTC MT5 account row (`quantity_unit = 'BTC'`) | shipped, verbatim: `{nativeAmount(q, "BTC")} × {formatUsdPrice(mark)}, converted from BTC at the stored daily BTC close` | unchanged |
| EUR MT5 account row (`quantity_unit = 'EUR'`, 291-CONTEXT A-4) | **new in 291:** `{nativeAmount(q, "EUR")} at 1 EUR = {rate} USD, ECB fixing of {fixing day}` → (invented figures) `400,000.00 EUR at 1 EUR = 1.0842 USD, ECB fixing of Dec 18, 2026` | PR-B held |
| Exchange spot row valued at the EUR rate, symbol `EUR` | **new in 291:** `{nativeAmount(q, "EUR")} at 1 EUR = {rate} USD, ECB fixing of {fixing day}` | PR-A |
| Exchange spot row valued at the EUR rate, symbol `EURC` or `EURI` | **new in 291:** `{nativeAmount(q, symbol)} at 1 EUR = {rate} USD, ECB fixing of {fixing day}; 1 {symbol} counts as 1 EUR` → (invented figures) `1,000.00 EURC at 1 EUR = 1.0842 USD, ECB fixing of Dec 18, 2026; 1 EURC counts as 1 EUR` | PR-A |
| Any euro row with no rate for its day (a named `price_gap`) | shipped: `—` (aria-hidden) and the caption `No price`. No basis. | unchanged |
| A spot row with a euro symbol and **no** stored fixing day (a row written before 291, valued from the venue ticker; or a row the backend did not mark) | no basis (the shipped "nothing to state" rule: `nativeValueBasis` returns null). The rate is never printed without its date (DESIGN.md). See OI-5. | PR-A |

- **What triggers the EUR basis.** For an MT5 account row, the stored `quantity_unit` (`EUR`), as shipped. For an exchange spot row, **only** the stored fixing day written with the row (OI-5). The symbol never triggers it: the shipped `HoldingRow` rule is that "The unit is never inferred from `symbol`", and a EURC row written before 291 carries the same symbol with a ticker price. The symbol is only the word the basis prints.
- **Spot rows gain no `quantity_unit`.** Setting it would switch the Quantity cell to `nativeAmount` and change a visible cell. The Quantity, Entry and P&L cells stay as shipped. The Type cell is OI-4.
- The shipped BTC basis wording "stored daily {unit} close" is correct only for BTC. The census flagged it as wrong for EUR, so the basis picks its wording by input: `btc_close` gives the shipped string, `eur_rate` gives the EUR string. A row whose stored unit is neither prints no basis.
- `{rate}` is the row's stored mark (USD per 1 EUR; for EURC and EURI the mark equals the EUR rate, 1:1), printed as the 291 rate formatter's 4-decimal number. `{fixing day}` is the stored field (OI-5).
- An OKX or Bybit account read through its USD equity field is not re-valued (P-3). Only rows the book values per currency are valued at the EUR rate (291-CONTEXT, FX-03 book side).

---

## S9 — Profile → Exchanges key row, EUR rows (FX-02) [288 §S9] [PR-B held]

Quoted from [288 §S9]. The BTC rows stay exactly as shipped.

| Key | Balance segment | `title` on the segment |
|---|---|---|
| EUR-denominated, priced | ` · Balance €400,000 · ≈ $440,000 at the ECB fixing of Mar 15, 2027` [288] | **new in 291:** `Converted from EUR at the ECB fixing of {fixing day}.` |
| EUR, no fixing within the carry limit | ` · Balance €400,000` [288] | `No USD value yet: no ECB fixing from that day or the {N} days before it is stored.` [288] |
| BTC-denominated, priced | ` · Balance 0.5 BTC · ≈ $50,000 at Mar 15, 2027 close` (shipped `nativeAmount` form) | shipped: `Converted from BTC at the stored daily BTC close for {day}.` |
| BTC, no close | ` · Balance 0.5 BTC` (shipped) | shipped: `No USD value yet: the latest daily BTC close is not stored.` |

- The shipped template is `Converted from ${unit} at the stored daily BTC close for …`. With `unit = EUR` it would say a euro was converted at a BTC close. So the title picks its wording by unit: BTC keeps the shipped string, and EUR takes the new one.
- `{fixing day}` and the date in the visible segment both read `api_keys.account_balance_usdt_close_date`. For a EUR key it holds the fixing's own date (291-CONTEXT: a live EUR balance is "stored with that rate's own fixing date").
- The EUR amount is `formatEur` (C5). The basis line under the segment is 289's, unchanged.
- "The row does **not** follow the My allocation toggle." [288 §S9]

---

## Census — every BTC-only sentence, per input

291-CONTEXT "Census", re-measured. "Stays" means byte-identical. Each site picks its sentence from the § The two inputs table.

| # | Site (by symbol) | Shipped sentence | After 291, `btc_close` | After 291, `eur_rate` | PR |
|---|---|---|---|---|---|
| 1 | `ACTION_SENTENCES["A-WAIT-CLOSE"]` (`degrade-warnings.ts`) | `It is priced once that day's BTC close is stored.` | stays | not used; EUR sentences end on `A-WAIT-FIXING` | PR-UI / PR-A |
| 2 | `allocation.unpriced-dated` | (G8 row above) | deleted, replaced by `allocation.aum.incomplete-btc` | `allocation.aum.incomplete` | PR-UI |
| 3 | `allocation.unpriced-history` | (History line) | stays | `allocation.unpriced-history-eur` | PR-A |
| 4 | `allocation.unpriced-whole` | `The total {also leaves\|leaves} out {labels} entirely: {it\|they} cannot be priced in USD right now. ` + A-CONTACT-CHECK | stays (input-neutral, C1) | stays | none |
| 5 | `unavailableSentence`, case `native_unpriced` (`departed-history.ts`) | `History not available: no BTC close is stored for this account's last day, so its last balance cannot be priced in USD.` | stays | **new in 291:** `History not available: no ECB fixing from this account's last day or the {N} days before it is stored, so its last balance cannot be priced in USD.` | PR-B held |
| 6 | `balanceSegment` title, priced (`AllocatorExchangeManager.tsx`) | `Converted from {unit} at the stored daily BTC close for {day}.` | stays | **new in 291:** `Converted from EUR at the ECB fixing of {fixing day}.` | PR-B held |
| 7 | `balanceSegment` title, unpriced | `No USD value yet: the latest daily BTC close is not stored.` | stays | `No USD value yet: no ECB fixing from that day or the {N} days before it is stored.` [288 §S9] | PR-B held |
| 8 | `MT5_NATIVE_UNPRICED_NOTE` (`allocator_positions.py`; rendered verbatim as the key's sync note, 60 characters or fewer) | `No BTC close stored for {day} yet; left out of holdings.` | stays | **new in 291**, a twin constant: `No ECB fixing from {start} to {day}; left out of holdings.` `{start}` is `{day}` minus `FX_MAX_CARRY_DAYS`, in the same short format, computed from the constant. Its longest form (`No ECB fixing from Sep 26 to Sep 30; left out of holdings.`) is 58 characters. The 60-character pin applies to the twin too. | PR-B held |
| 9 | `nativeValueBasis` (`HoldingsTable.tsx`) | `{q} × {mark}, converted from {unit} at the stored daily {unit} close` | stays for BTC | the EUR basis in §S6 | PR-A / PR-B held |

**Read and left verbatim, with the reason:**
- `MT5_NON_USD_NOTE` (`MT5 account currency is {ccy} — USD conversion isn't supported yet, so this account was skipped.`): after 291-CONTEXT A-4 a EUR account no longer reaches it, and it stays true for an unpriced unit such as GBP.
- The strategy-mode refusal `Returns in {code} are not supported yet, …` (`job_worker.py`): stays for EUR by 291-CONTEXT A-2.
- `unavailableSentence`, case `native_unit` (`… this account is measured in its own currency, not USD, …`): after 291 it is reachable only for an unpriced unit, and it stays true there.
- `allocation.not-in-aum.unit` (`{label}: its account is in {unit}, which we cannot price in USD. ` + A-CONTACT-CHECK): 288 §S3 already scopes it to "any unit other than USD-family, BTC and EUR" after 291. A EUR key leaves it in PR-B (SC-1).
- The factsheet and Scenario BTC-close messages (C10).

**Which unit picks the wording at sites 5 to 9.** Site 5 reads the departed key's `key_inputs` `native_unit`; sites 6 and 7 read `api_keys.account_currency`; site 8 is the poll's own unit; site 9 reads the row's stored `quantity_unit`, or, for an exchange spot row, the stored fixing-day marker (§S6), never the symbol. At every site, an absent unit on a native row is BTC (a row written before 291), and any other unit takes no per-input sentence: it takes its shipped refusal.

---

## Copywriting Contract

Voice: declarative, sentence case, active voice, a number wherever one exists, each limitation with its threshold, no exclamation marks (DESIGN.md § Voice / microcopy; AI-Slop Ban). Every degrade sentence lives in `src/lib/degrade-warnings.ts` and renders through `DegradeLine` [288].

| Element | Copy |
|---------|------|
| Primary CTA | None. 291 adds no action control. The shipped `+ Allocation` stays [288]. |
| Empty state heading | None new. A complete latest day shows no incomplete line, and an allocation with no key keeps the shipped `EmptyState` [288 §S1]. |
| Empty state body | None new. |
| Error state (incomplete latest day, EUR rate) | `allocation.aum.incomplete`: `{day} is incomplete: the AUM leaves out {labels} for that day, because no ECB fixing from that day or the {N} days before it is stored. It is priced once an ECB fixing for that day is stored.` [288] |
| Error state (incomplete latest day, BTC close) | `allocation.aum.incomplete-btc`: `{day} is incomplete: the AUM leaves out {labels} for that day, because no BTC close is stored for that day. It is priced once that day's BTC close is stored.` [288]. When both inputs are missing on the same day, both render, EUR first. |
| S2 incomplete caption | `not priced for {day}` (289, shipped; also the Capital `—` cell's sr-only text) [288] |
| S2 native segment, EUR | `{€amount} at 1 EUR = {rate} USD, ECB fixing of {day}` (new in 291; OI-1) |
| S2 native segment, BTC | `{amount} BTC at {$price}, daily BTC close of {day}` (new in 291) |
| History line, BTC | `allocation.unpriced-history`, shipped verbatim |
| History line, EUR | `allocation.unpriced-history-eur`: `The equity history leaves out {label} on {n} {day\|days}: no ECB fixing is stored for {that day\|those days}, so {it\|they} could not be priced in USD. It is priced once an ECB fixing for that day is stored.` [288 template, EUR arm] |
| Holdings basis, EUR | `{amount} EUR at 1 EUR = {rate} USD, ECB fixing of {day}` (new in 291) |
| Holdings basis, EURC / EURI | `{amount} {symbol} at 1 EUR = {rate} USD, ECB fixing of {day}; 1 {symbol} counts as 1 EUR` (new in 291) |
| S9 EUR | ` · Balance {€amount} · ≈ {$amount} at the ECB fixing of {day}` [288]; title `Converted from EUR at the ECB fixing of {day}.` (new in 291); unpriced title `No USD value yet: no ECB fixing from that day or the {N} days before it is stored.` [288] |
| Departed history, EUR | `History not available: no ECB fixing from this account's last day or the {N} days before it is stored, so its last balance cannot be priced in USD.` (new in 291) |
| MT5 poll note, EUR | `No ECB fixing from {start} to {day}; left out of holdings.` (new in 291; 60 characters or fewer) |
| Action `A-WAIT-FIXING` | `It is priced once an ECB fixing for that day is stored.` [288 § New action ids] |
| Destructive confirmation | None. 291 has no destructive action. |

**Copy that leaves the page** (each goes RED in a test before it is removed, Rule 9):
- `allocation.unpriced-dated` and its sentence `The total leaves out {labels} for {day}: no BTC close is stored for {that day|those days} yet, so {it|they} cannot be priced in USD.` (G8).

---

## Responsive and accessibility (the 291 subset of [288])

- The S1 line wraps inside `AumRow`'s `@container`, on the panel's width, never a viewport breakpoint (the shipped `GlancePanel` rule). The reflow sweep (`e2e/reflow-sweep-authed.spec.ts`, `/allocations`) adds a fixture with one EUR and one BTC key incomplete on the latest day. `#main-content` never scrolls sideways at 320px.
- S2 line 2 wraps inside its cell. The table keeps scrolling inside `ResponsiveTable`.
- The `⚠` glyph is `aria-hidden`. The sentence carries the meaning.
- The AUM figure's `aria-describedby` names the stamp and the incomplete line (§S1).
- The S2 incomplete Capital `—` keeps 289's sr-only `not priced for {day}`.
- The holdings basis is in the Value cell's sr-only parenthesis as well as its `title`, as shipped, so it is not mouse-only.
- Contrast: amber `#B45309` text on white is 5.05:1 [288].
- axe on `/allocations` (Overview with the incomplete fixture, Holdings with a EURC row) and `/profile?tab=exchanges` with a EUR key reports zero `wcag2a`, `wcag2aa` and `best-practice` violations.

---

## Open items (288 silent or in conflict; each takes a default and says so)

Each item names what 288 says, what 291 needs, and the default this spec took. Every one is listed in the handback.

| # | Topic | 288 / source says | Gap or conflict | Default taken |
|---|---|---|---|---|
| OI-1 | The S2 rate's form | 288 §S2 anatomy: `MT5 · EUR · €400,000 at 1.1000 · counted in USD from Jan 5, 2027`. `DESIGN.md` Numbers Contract (added in 288's own PR): a rate reads `1 EUR = 1.1000 USD` "and always beside its fixing date". | The bare `1.1000` with no date breaks the Numbers Contract. | `ASSUMPTION (founder to confirm)`: `€400,000 at 1 EUR = 1.1000 USD, ECB fixing of Mar 15, 2027`. `DESIGN.md` is the normative contract, and CLAUDE.md forbids deviating from it without founder approval. The BTC segment follows the same shape. |
| OI-2 | S1 `{N}` and every `{N}` | "`{N}` is Phase 290's carry-limit constant" [288]; 291-CONTEXT: "read by symbol, never retyped". | No TS value exists (C6). | A TS constant pinned to `FX_MAX_CARRY_DAYS` by a raw-read literal test, the `DUST_NAV_FLOOR_USD` precedent. Carrying it in the payload instead is the planner's alternative; typing a digit into copy is never allowed. |
| OI-3 | The EUR history clause | 288 template: `no ECB fixing is stored for {that day\|those days}`. 288's S1 EUR line: `no ECB fixing from that day or the {N} days before it is stored`. | A weekend day also has no fixing and is carried, so the short clause is literally true but less precise than S1's. | 288's wording kept verbatim (binding). Flagged for the founder; this spec does not reword approved copy. |
| OI-4 | The Type cell of EUR, EURC and EURI rows | 288 §S5 and §S6 call them "cash" ("a EUR cash row"). | `CASH_SYMBOLS` holds no euro symbol (C8), so the row reads `Spot` and counts in Spot, not Cash, on the exposure card. Changing the set moves exposure figures, which is 292's area. | `ASSUMPTION (founder to confirm)`: 291 leaves `CASH_SYMBOLS` and its Python twin unchanged. The rows read `Spot`, as shipped. 291 values them at the EUR rate only. Adding EUR, EURC and EURI to the cash set is booked for 292 or a founder ruling. |
| OI-5 | The fixing date of a holdings row's mark | DESIGN.md: a rate is always beside its fixing date. 291-CONTEXT: a live EUR balance is "stored with that rate's own fixing date". | A holdings row has no field for it (C8). | The backend stores the fixing day with each euro-valued holdings row (field and place are the planner's; `raw_payload` needs no migration). A row without it prints no basis. The value still shows. |
| OI-6 | An `input` token outside the closed set | 291-CONTEXT: a closed set; absent reads as BTC. 288 §S3: a key incomplete on the latest day stays in S2, never S3. | Silent on an unknown token. The same compose writes the token and the closed set, so the case is a writer defect, not a data state. | `ASSUMPTION (founder to confirm)`: the dated entry keeps its S2 row (`not priced for {day}` names no input). S1 renders no sentence for it, because no 288 sentence is input-neutral, and the TS reader logs the refusal by name (the house closed-set reader convention). A test pins that an unknown token never yields a BTC or EUR sentence. Never moved to S3, never dropped from S2. |
| OI-7 | S1 `{day}` vs the As-of day, and several days for one input | 288's mockup shows one incomplete day, equal to the As-of day. The compose writes a dated entry only for a key "left out of the curve's LAST day". 288 gives S1 one sentence per input kind. | Not measured: whether an entry's `day` can differ from `payload.curve[last].date` (for example when the incomplete key is the only key, so the curve ends on its last priced day), and whether two keys of one input can carry different days in one payload. | The sentence prints the entries' own `day`. A compose test pins `day == curve[last].date` for every dated entry (so one input has one day), or the planner measures the case and returns it for a ruling. No second sentence per input is invented. Listed ⚠ unresolved in § UI Considerations. |
| OI-8 | The `.dust` line for a EUR key | 288 §S3: the dust threshold "is stated in USD in both views because the rule is a USD rule". 291-CONTEXT A-1: the EUR floors row uses the USD numbers "read as euros" (`dust_nav = 100.0` EUR). | 289's `allocation.not-in-aum.dust` prints `formatUsd(DUST_NAV_FLOOR_USD)` for every key. For a EUR key judged against €100 it would print `$100`. The same holds today for a BTC key (pre-existing, 289). | `ASSUMPTION (founder to confirm)`: for a key judged against a native floor, the line states that floor in the key's unit (`€100` via `formatEur`; BTC via `nativeAmount`), read from the floors constant pinned to Python. The founder may instead rule that EUR dust is judged in USD. Reachable only in PR-B. |
| OI-9 | P-12 and PR-UI's BTC arms | 291-CONTEXT A-3: PR-UI "Held too if it ships with PR-B's EUR MT5 copy reachable"; PR-B holds "any change to the BTC MT5 key's incomplete-day behaviour". | PR-UI moves the BTC incomplete sentence from the note into the headline and adds a native caption to the two PROD BTC MT5 keys' S2 rows. No figure changes, but the display of an MT5 key does. | Not a design question. The spec tags it `[PR-UI]` and leaves the hold to A-3 and the orchestrator. |
| OI-10 | Merge order of PR-B and PR-UI | 291-CONTEXT A-3: PR-B is held until 155.2 passes; PR-UI waits for 289's UI. Neither order is ruled. | If PR-B merges first, a EUR key incomplete on the latest day renders through the shipped `allocation.unpriced-dated`, whose sentence says "no BTC close is stored". That is a false sentence on screen. | `ASSUMPTION (founder to confirm)`: PR-B never merges before PR-UI. The PR-B body states it, and a test in PR-B pins that a EUR dated entry never reaches `allocation.unpriced-dated`. If the founder rules the other order, the interim is to render no dated sentence for a EUR entry until PR-UI lands, with the S2 row as its only reading. No interim copy is written. |
| OI-11 | The history line's plural form | 288 §Copywriting "S4 history line": `…, so it could not be priced in USD.` | 291's two history entries read `so {it\|they} could not be priced`, and the EUR twin adds the shipped multi-key join `[, … and {label} on {n} days]`; the action sentence (A-WAIT-FIXING / A-WAIT-CLOSE) stays singular (`for that day`), as 288 approved for BTC. | Disclosed departure (checker D1, 2026-12-21): the shipped plural rule is followed. Whether a plural-aware action sentence is wanted is a founder question. |

---

## UI Considerations

Hand-authored by gsd-ui-researcher on 2026-12-21, in 289's `--auto` convention, because no founder could be asked. The ui-phase step 9.5 probe replaces these rows if it runs. Status vocabulary: `✅ covered` is a plain truth a test can check; `🧪 backstop` needs a held-out or visual check and goes to `human_needed` without wired evidence; `⚠ unresolved` is an explicit planner assumption. Copy is in § Copywriting Contract and is not restated.

Applicable state considerations resolved: 15 covered, 4 backstop, 1 unresolved.

| Category | Element(s) | Status | Resolution / Reason |
|----------|------------|--------|---------------------|
| empty | S1 incomplete line | ✅ covered | The latest day is complete for every key: no line renders, and the row is byte-identical to 289's. |
| populated | S1 incomplete line | ✅ covered | One dated EUR entry renders the line with one `allocation.aum.incomplete` sentence naming the key, the entry's day and `{N}` from the pinned constant. |
| zero-one-many | S1 incomplete line | ✅ covered | Both inputs on one day render one line with two sentences, EUR first, and one `⚠`. Several keys on one input share one sentence, joined by `labelSegments`. |
| error | S1 incomplete line | ✅ covered | AUM refused: no line, the refused caption. A rate read failure never renders the line (it raises in the derive). |
| partial | S1 incomplete line | ⚠ unresolved | An entry whose `day` differs from the As-of day, or two days for one input (OI-7). The planner treats "the sentence prints the entries' own day" as an assumption until the compose contract is pinned or ruled. |
| long-text | S1 incomplete line | 🧪 backstop | Many key labels wrap inside the panel at 320px with no sideways scroll (the reflow sweep with the two-key incomplete fixture). |
| loading | S1 incomplete line | ✅ covered | Server-rendered from the stored payload; no client loading state. |
| populated | S2 row, line 2 | ✅ covered | A priced EUR terminal prints `€{amount} at 1 EUR = {rate} USD, ECB fixing of {day}`, and a BTC terminal prints its BTC form. Capital stays in USD, and native level × rate equals it before rounding. |
| partial | S2 row, line 2 | ✅ covered | An incomplete key prints 289's `MT5 · EUR` with Capital `—` and the amber `not priced for {day}`. A terminal missing a native field prints 289's form, never a derived rate. |
| long-text | S2 row, line 2 | 🧪 backstop | Line 2 with the native segment and a long `feeds` list wraps inside the Strategy cell at 320px. |
| populated | History line | ✅ covered | A EUR hole renders `allocation.unpriced-history-eur`. A BTC hole renders the shipped `allocation.unpriced-history`, byte-identical. |
| zero-one-many | History line | ✅ covered | Both inputs: two sentences, EUR first, in the one muted note. No history entry: the note does not render. |
| populated | G8 (the dated note) | ✅ covered | `allocation.unpriced-dated` leaves the registry and `UnpricedAccountNote`. A test goes RED on it first. The latest-day fact prints once, in S1. |
| populated | Holdings basis | ✅ covered | A EURC row marked with its stored fixing day has a Value cell `title` and sr-only text reading the EURC basis with the rate and that day. The value is never $1 × quantity. |
| error | Holdings basis | ✅ covered | A euro row with no rate is the shipped price-gap row (`—`, `No price`), never $0 and never $1. |
| partial | Holdings basis | ✅ covered | A row with no stored fixing day (including a ticker-valued row written before 291) prints no basis, never a rate without its date (OI-5). |
| populated | S9 EUR rows | ✅ covered | 288's EUR segment and the new title, dated by `account_balance_usdt_close_date`. |
| error | S9 EUR rows | ✅ covered | No fixing within the carry limit: the native amount only, with 288's `title` reason. |
| long-text | MT5 poll note, EUR | 🧪 backstop | The twin's longest form is measured at 58 characters, and the existing 60-character pin is extended to it. |
| populated | Departed history, EUR | 🧪 backstop | A departed EUR key with `native_unpriced` renders the EUR sentence. A departed BTC key keeps the shipped sentence (fixture test; visual check in the founder's UAT). |

**Step 9.5 probe run (2026-12-21, `--auto` convention, no founder channel).** The ui-consideration-probe engine was run over six elements (S1 line, S2 row line 2, history line, Holdings basis, S9 EUR rows, MT5 poll note): 31 applicable considerations across `empty`, `loading`, `error`, `populated`, `partial`, `overflow`, `zero-one-many`, `long-text`, 1 unclassified (the MT5 poll note, a fixed string). The rows above keep their explicit truths. Every probe pair not in the table (for example `overflow` and `loading` on S2, Holdings and S9, which are server-rendered from stored rows like S1) is `{ statement: "covered by the shipped component's behaviour, unchanged by 291", verification: backstop }` under the autoResolve floor, and routes to `human_needed` at verify if no evidence is wired. The `partial` S1 row stays ⚠ unresolved (OI-7).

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
