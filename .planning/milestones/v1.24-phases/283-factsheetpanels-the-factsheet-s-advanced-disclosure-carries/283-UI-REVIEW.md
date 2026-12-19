# Phase 283 — UI Review

**Audited:** 2026-12-10
**Baseline:** 283-UI-SPEC.md (approved contract), DESIGN.md
**Screenshots:** not captured (code-only audit, as briefed; no dev server was started)
**Interaction captures:** off (workflow.ui_interaction_capture not set; interaction findings are code-derived)

Advisory and non-blocking.

---

## Pillar Scores

| Pillar | Score | Key Finding |
|--------|-------|-------------|
| 1. Copywriting | 3/4 | Every contracted string is verbatim. One sentence the contract does not list (`greeks-unavailable`). |
| 2. Visuals | 3/4 | Hierarchy follows the contract (h2 → h3 → h4). The static chart's y labels skip the contracted baseline fitting. |
| 3. Color | 4/4 | Accent appears only on the 4 reserved marks. Every colour is a `var(--color-*)`. No tone, no literal hex. |
| 4. Typography | 4/4 | 3 sizes (`text-sm`, `text-small`, `text-micro`) and 2 weights, exactly as declared. |
| 5. Spacing | 2/4 | Both panels wrap their figures in `gap-6`, which overrides the contracted 40px `gap-10` section stack. Some values are off the declared scale. |
| 6. Experience Design | 3/4 | The state ladders and gate precedence are complete. The exposure caption can disagree with the chart on a non-finite last point. |

**Overall: 19/24**

---

## Top 3 Priority Fixes

1. **WARNING: figures are spaced 24px, not 40px** (`TradesAndPositionsPanel.tsx:298`, `ExposureAndGreeksPanel.tsx:419`). Each panel returns a single `<div className="flex flex-col gap-6">`, so `CollapsibleSection`'s `flex flex-col gap-10` child stack (`CollapsibleSection.tsx:193`) sees one child, and the figures sit 24px apart. The contract (Section Trades, "stacked by CollapsibleSection's gap-10"; Spacing exception "40px") and every neighbouring section use 40px. **Impact:** these two sections read denser than the six sections above them, and the four exposure figures run together visually. **Fix:** return a fragment (`<>…</>`) from both panels so the figures become direct children of the gap-10 stack.
2. **WARNING: the exposure caption and aria-label can show a different last point than the chart** (`ExposureAndGreeksPanel.tsx:297-300` against `StaticSeriesChart.tsx:93`). `onRealDays` filters by date only, but the chart also drops non-finite values per series. If the last snapshot has a non-finite `gross` or `net`, the chart ends one point earlier while the caption prints "Latest {day}: gross — …" for a day the chart does not draw. Turnover has the same gap (`:346-349`). **Impact:** the printed "latest" value is the figure's whole readout without hover, on paper and to a screen reader, so a mismatch misleads. **Fix:** filter on `Number.isFinite` in `onRealDays` (exposure: both fields) so the caption, the guard and the chart use one point set.
3. **WARNING: off-scale and undeclared spacing** (`ExposureAndGreeksPanel.tsx:281` `gap-1.5` = 6px, off the 4px base; `:307` `mt-1` and `gap-4` for the legend; `TradesAndPositionsPanel.tsx:194` `mt-2` on the groups grid, which adds 8px to the figure's `gap-2` for 16px header-to-groups, not the declared 8px). **Fix:** legend swatch `gap-2`, drop `mt-2` on the grid, and either add the legend `mt-1`/`gap-4` to the spec's Spacing table or align them to declared tokens.

---

## Detailed Findings

### Pillar 1: Copywriting (3/4)

These strings match the Copywriting Contract character for character: the section and figure titles, the group eyebrows, both Trade mix subtitles, the singular and plural fill counts (`fillsText`, `:231`), the approximation notes, the dollar-gate lines, the read-error lines, the no-comparator line, the withheld fallback and the four correlation ladder lines. The correlation title and subtitle read `BENCHMARK_ROLLING_WINDOW_DAYS` through `ROLLING_CORR_CONFIG` (`chart-configs.ts:322-337`), so they contain no literal 90. The exposure and turnover say-why lines come from `EXPOSURE_WHY` and `TURNOVER_WHY` in `panel-series`, so they could not be compared against the contract in these files. A follow-up should diff them against the contract rows.

- **WARNING:** `ExposureAndGreeksPanel.tsx:201-203` adds a state and a string the contract does not list: "No benchmark greeks are computed against {short name} for this record." (`greeks-unavailable`). The state is real (a comparator is selected but its block has no joint), and the sentence follows the voice rules. Even so, it is copy outside the approved contract, and nothing checks it against the rail. Record it in the UI-SPEC Copywriting table, or confirm the rail's silence in that state is what the page should match.
- INFO: the `<dt>` labels are rendered `uppercase` by CSS (the mono data voice). The source strings stay sentence case as the contract requires, so this is not a defect. The census reads text content, not rendered case.
- INFO: `TradesAndPositionsPanel.tsx:192`: the `sayWhy ?? ""` fallback can never render an empty `<p>`, because the guard on line 191 makes `sayWhy` non-null there. It is dead, harmless code.

### Pillar 2: Visuals (3/4)

- The heading outline is h2 (`CollapsibleSection`) → h3 (figure) → h4 (group eyebrow) in Trades, and h2 → h3 in Exposure. No level is skipped, as the contract requires.
- The Trade statistics grid anchors the Trades section, as the spec's Dimension 2 note says. The exposure chart anchors the second section, and the greeks grid does when that chart is absent. The header stays in every absent state, so no figure collapses to nothing.
- The Trade mix bars are `aria-hidden`, and the share and count are text. The exposure legend shows only while the chart draws (`last` guard, `:306`), so a legend never labels an absent chart.
- **WARNING:** `StaticSeriesChart.tsx:146-158`: the y tick labels are placed at `Y(value) + font/3`. They do not go through `fitBaselineY`, which the spec's "Static series chart" bullet names for tick labels. The top tick is protected only by `PAD_TOP`. At the mobile viewBox (font 16) a top tick at `hi` can sit close enough to the top edge to clip. This is a backstop row in the spec (320px tick check), and it should be checked visually.
- INFO: the static chart draws no horizontal gridlines, only an axis and an optional zero line. That is consistent with the spec, which declares none, but the y ticks float without a guide. Acceptable for a static whole-record chart.

### Pillar 3: Color (4/4)

- The accent appears in exactly 4 places, matching the reserved list: the Net line (`stroke: "accent"`, `:326`), the Turnover line (`:367`), the Rolling correlation line (through `TimeSeriesChart` and the config), and the Long Trade mix bars (`:272`). No title, value, label or note takes it.
- Gross is drawn with `var(--color-text-secondary)` and `strokeDasharray="6 3"`, Short bars with `var(--color-text-muted)`, and the axis and zero lines with `var(--color-border)`. The dash keeps Gross and Net distinct under the colorblind palette. The 0.2-opacity gross area is gone.
- `grep` finds no hex or `rgb(` literal in the three new files. The amber `text-warning` appears only on `ReadError` (`:265`), as the spec reserves it. No value carries a semantic tone.

### Pillar 4: Typography (4/4)

- Sizes: `text-sm` (h3 figure titles), `text-small` (values) and `text-micro` (labels, subtitles, notes, captions). This is the declared set of 3. SVG ticks are 10 / 16 viewBox units in `var(--font-mono)`, as declared.
- Weights: `font-semibold` and the default 400. That is 2, as declared. No raw `text-[Npx]`.
- The voices stay in their lanes: labels and eyebrows use mono uppercase `tracking-[0.18em]`, values use mono tabular, and prose uses DM Sans. The approximation notes use `italic`, which the spec declares.

### Pillar 5: Spacing (2/4)

- **WARNING (fix 1):** the `gap-6` wrappers at `TradesAndPositionsPanel.tsx:298` and `ExposureAndGreeksPanel.tsx:419` replace the contracted 40px `gap-10` figure stack with 24px, in both new sections only. Neighbouring sections (Streaks at `FactsheetView.tsx`, Signatures) pass their figures straight to `CollapsibleSection`.
- **WARNING (fix 3):** `gap-1.5` (6px) on the legend swatch is off the 4px base. `gap-4` and `mt-1` on the legend row are not in the declared table. The `mt-2` on the groups grid stacks with the figure's `gap-2`.
- These match the contract: the groups grid `gap-x-12 gap-y-6`, the rows `py-1`, the eyebrows `pb-1 mb-2`, the Trade mix `space-y-2` and `gap-3`, the greeks `gap-3`, the bar `h-4`, the `grid-cols-[8rem_1fr_8rem]` from `@md`, and the stacked layout below `@md` (`col-span-2 row-start-2`), which prevents overflow at 320px.

### Pillar 6: Experience Design (3/4)

- **Mount predicates:** Trades mounts on an API record or positions, and Exposure on `view.dates.length > 0`, both off in `scenarioMode` (`FactsheetView.tsx:787-791`). Both sections are `CollapsibleSection`s with the contracted ids, titles, storage keys, `defaultOpen` and `onToggle`. There is no `LazyMount`, as specified.
- **State precedence:** exposure follows read failure → absent → gated → populated (`:313-334`), exactly as the spec's "State precedence" requires. A gated block holds no points. The Dollar figures group follows absent → gated → populated. Turnover has no gate, which is correct (it is a ratio).
- **Empty states:** every absent series renders a header plus one muted `<p>`. There are no empty frames and no `NotEnoughDataPanel`. A total of 0 replaces the Trade mix rows instead of printing `NaN%`. The correlation ladder is first-match in the contracted order.
- **No loading state** by design. The static charts are not focusable and not in the tab order, as the spec requires.
- **WARNING (fix 2):** the exposure and turnover captions and aria-labels can disagree with the drawn series on a non-finite last value.
- INFO: `StaticSeriesChart` returns `null` below 2 valid points. The callers guard before it, but a caller that passes the date guard with all-NaN values would render a caption with no chart. Fix 2 removes that case.

---

## Registry Safety

Not applicable. There is no `components.json`, and the UI-SPEC declares no third-party registry.

---

## Files Audited

- `src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx`
- `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx`
- `src/app/factsheet/[id]/v2/StaticSeriesChart.tsx`
- `src/app/factsheet/[id]/v2/FactsheetView.tsx` (section wiring, lines 696-791 and 940-990)
- `src/app/factsheet/[id]/v2/chart-configs.ts` (`ROLLING_CORR_CONFIG`)
- `src/components/ui/CollapsibleSection.tsx` (child stack gap)
- `.planning/phases/283-factsheetpanels-the-factsheet-s-advanced-disclosure-carries/283-UI-SPEC.md`
