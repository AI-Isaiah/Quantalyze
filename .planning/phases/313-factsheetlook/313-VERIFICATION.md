---
phase: 313-factsheetlook
verified: 2026-12-23T18:10:21Z
status: passed
score: 8/8 success criteria verified (criterion 3 and the name part of criterion 5 by override)
verified_at_sha: f1ea1352320be4e65e23bdd9e02c4880139a1b9d
drift_subjects:
  - src/components/ResponsiveChartFrame.tsx
  - src/components/ui/PrintButton.tsx
  - src/lib/chart-ticks.ts
  - src/lib/ended-year.ts
  - src/lib/factsheet/allocator-portfolio-payload.ts
  - src/lib/factsheet/og-metrics.ts
  - src/app/globals.css
  - src/app/api/og/factsheet/[id]/route.tsx
  - src/app/factsheet/[id]/tearsheet/page.tsx
  - src/app/factsheet/[id]/trade-fetch-lines.tsx
  - src/app/factsheet/[id]/v2/AnalyticalPanels.tsx
  - src/app/factsheet/[id]/v2/BatchDPanels.tsx
  - src/app/factsheet/[id]/v2/CrossSignaturePanels.tsx
  - src/app/factsheet/[id]/v2/DistributionPanels.tsx
  - src/app/factsheet/[id]/v2/FactsheetView.tsx
  - src/app/factsheet/[id]/v2/HeatmapPanels.tsx
  - src/app/factsheet/[id]/v2/HistogramChart.tsx
  - src/app/factsheet/[id]/v2/MandatePanels.tsx
  - src/app/factsheet/[id]/v2/MasterBrush.tsx
  - src/app/factsheet/[id]/v2/MetricsColumn.tsx
  - src/app/factsheet/[id]/v2/SignaturePanels.tsx
  - src/app/factsheet/[id]/v2/StaticSeriesChart.tsx
  - src/app/factsheet/[id]/v2/StressWindowsPanel.tsx
  - src/app/factsheet/[id]/v2/TimeSeriesChart.tsx
  - src/app/factsheet/[id]/v2/chart-configs.ts
  - src/app/factsheet/[id]/v2/chart-export.ts
  - src/app/factsheet/[id]/v2/chart-hint.tsx
  - src/app/factsheet/[id]/v2/format.ts
  - e2e/factsheet-charts-width.spec.ts
  - src/app/factsheet/[id]/error.tsx
  - src/app/factsheet/[id]/not-found.tsx
  - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
  - e2e/layout-narrow.spec.ts
behavior_unverified: 0
overrides_applied: 2
overrides:
  - must_have: "SC3, second half: the notes about data sit in one full-width block under the masthead"
    reason: "The USD and unit notes are just below the block; the notes about small balances, flow timing, left-out days and excluded accounts are under the headline figures they qualify. A caveat belongs beside its figure."
    accepted_by: "the orchestrator, not the founder"
    accepted_at: "2026-12-23"
  - must_have: "SC5, last part: the tear sheet carries one name for itself"
    reason: "Phase 196 D-03 makes the tear sheet the factsheet's print view, so the document is the factsheet."
    accepted_by: "the orchestrator, not the founder"
    accepted_at: "2026-12-23"
re_verification:
  previous_status: gaps_found
  previous_score: 4/8
  previous_sha: 62b3d764be2c707b37933d11598c25c38cb704ad
  gaps_closed:
    - "SC5: the Daily Returns Calendar's labels print at 7 pt or more (#1656)"
    - "SC7: the four founder choices are written down with options and a recommendation each"
    - "SC8: RED and GREEN recorded for the browser checks and for the checks of #1637, #1649, #1653 and #1656"
  gaps_accepted:
    - "SC3: place of some notes"
    - "SC5: the tear sheet's name"
  gaps_remaining: []
  regressions: []
---

# Phase 313: FACTSHEETLOOK Verification Report

**Phase goal:** A visitor who opens a published factsheet can read every chart, caveat and label at 390, 768, 1024 and 1440 px and on Letter paper, and a chart they download is a complete, dated, sourced picture.
**Verified:** 2026-12-23, against main at `f1ea13523`
**Status:** passed, with two deviations accepted by the orchestrator, not by the founder
**Re-verification:** Yes. The first verification at `62b3d764` found 4 of 8.

The three open gaps are closed and checked against their source. Two smaller deviations stay as they are and are accepted. No return, risk or other calculated figure changed.

## Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Charts at the width of their container | VERIFIED | Browser measurement in CI at four widths |
| 2 | Complete downloads | VERIFIED | Export code read; browser download of both formats in CI |
| 3 | 10 px floor, plain caveats, one notes block | VERIFIED, notes block by override | Type part holds; notes in more than one place, accepted |
| 4 | Legends, labels, box plot, wording | VERIFIED | Code read, CI pictures looked at, browser overlap check |
| 5 | Letter paper and the tear sheet | VERIFIED, name by override | Calendar labels measured in the print layout, RED and GREEN |
| 6 | No figure changes value | VERIFIED | No calculation is in the merged diffs |
| 7 | Founder choices written down | VERIFIED | Four choices in `313-CONTEXT.md`, all still open |
| 8 | PROOF-01 | VERIFIED | SUMMARYs compared with the CI log and the local log |

**Score:** 8/8, two of them with an override

### SC1: VERIFIED

- CI run 51398692059, job `e2e-seeded` 158813404414, green at PR head `58f15022e` (341 passed, 9 skipped). That head and main `f1ea13523` have the same git tree, so this is evidence about main. The first verification read the same figures in run 51389938680.
- `e2e/factsheet-charts-width.spec.ts` ran and did not skip. It printed 39 `CHARTWIDTH` lines at each of 390, 768, 1024 and 1440 px. The job's 9 skipped tests all lie outside this file's stretch of the progress line.
- Each line is printed only after the text check has passed: no text under 9.95 px as painted, none cut by its chart, none touching another.
- Equity chart 280 px high and drawdown chart 160 px at all four widths. Narrowest signature chart 242 px (1024 px).
- The equity chart is 280 px high with JavaScript off and after the browser takes over. Heights are fixed in `ResponsiveChartFrame` (`atWidth`), and `charts-at-width.test.tsx` holds every chart to one height at every width.
- Beside the app's sidebar the first chart is 572 px wide at 1024 px (`NARROWCHARTS V1024`).
- At 390 px the calendar and the correlation matrix keep 10 px text and scroll inside their own region.

### SC2: VERIFIED

- The copy is redrawn at 960 px. CSS variables are replaced by their values and the fonts are embedded. Name, title, legend, notes, date range and source are drawn around the plot.
- CI downloaded both formats at 390 px: no `var(` left, `@font-face`, the name, `Source:` and a year are in the SVG. The PNG is 2016 px wide with 4,224 pixels in the strategy colour (`CHARTEXPORT`).
- A failed export is shown to the reader.
- The browser check covers the first chart only. The other charts use the same path and are covered by `chart-export.test.tsx`.

### SC3: VERIFIED, notes block by override

- No text under 10 px under `src/app/factsheet` or in the shared components it renders. No italic except the serif section headings. No caveat sentence is in mono. `page-type.test.tsx` guards this.
- The notes about data are not in one block. The recompute, trade-fetch, gap and rebuilt-range notes are in it. The USD and unit notes are just below it. The notes about small balances, flow timing, left-out days and excluded accounts are under the headline figures. All are readable, left-aligned and plain.
- The orchestrator accepted this on 2026-12-23. The founder did not.

### SC4: VERIFIED

- Daily returns are keyed in both bar colours. Cross signatures are drawn in the two colours their legend names. Signature bands are explained in words. The year-end legend is page text that wraps.
- The box plot says what its whiskers reach, or that they are cut short, with the worst and best day. A shortened whisker has no end cap.
- "heavy compute", "N/A", "DD d", "Page 1 / 1", "noisy" and "allocator_portfolio" are gone.

Low, not counted as gaps:

- On a phone the average label of a rolling chart sits on the line (seen in the 390 px picture, recorded in the review).
- The composer's "vs your allocation" note still says "obs" and "sample/365 basis".

### SC5: VERIFIED, name by override

- Print redraws the charts at 624 px, so 10 px text is 7.5 pt. CI read `0 0 624 280` during a real Letter print. Chart grids stack on paper, so no chart is halved.
- **Daily Returns Calendar, closed by #1656.** A print rule in `globals.css` sets its labels to 14.75 units. On a factsheet with 1 in margins that is 574 / 770 x 14.75 x 0.75 = 8.2 pt.
- The new browser check reads the painted size in the print layout and fails under 7 pt or when the calendar is wider than the paper. It passed in run 51398692059. Without the rule it failed in run 51399321234 with 5.59 pt.
- The tear sheet prints the full factsheet and disclaimer addresses and the factsheet's document number. CI confirmed the page numbers (`TEARSHEETPDF numbered 200157 plain 193909`).
- The tear sheet's first line says "Institutional Factsheet", its text says "tear sheet". The orchestrator accepted this on 2026-12-23. The founder did not. Phase 196 D-03 does say what the reason claims: the tear sheet is the factsheet's print view.

Low, outside the wording of this criterion:

- My allocation has 80 px less room on paper than the factsheet. With 1 in margins its other charts are drawn for 624 px and shown at 544 px, so their text is about 6.5 pt. With the browser's default margins it is about 7.9 pt. Its calendar labels come to 7.1 pt. All three are calculated, not measured.

### SC6: VERIFIED

- Under `src/lib/factsheet` the merges change two files: a cache version of the share card, and the compute date of a client's own book. The metric and payload calculations are untouched. #1655 and #1656 change no figure code.
- Every `toLocaleString`, tick and layout change is presentation. Every changed figure in a test expectation was read: maximum drawdown went from one to two decimals (`-3.7%` to `-3.68%`), and nothing else moved.

| What a reader sees change | Kind |
|---|---|
| Maximum drawdown on the strip, share card and stress table: 1 to 2 decimals | decimals |
| "Year-to-date" becomes "Last year (2026)" once the year is over | label |
| Compute date of a client's own book comes from the curve shown, not an older record | date |
| "Computed (N d)" counts whole elapsed days instead of rounding | age of the page, can read one day lower |
| Terms and Strategy Thesis no longer shown for a client's own book and a scenario | removed text |

Low: the last-but-one change also moves the freshness dot. A compute date between 3 and 4 days old now reads "fresh", and between 7 and 8 days "stale". It now follows the same rule as the track record's own age. The day count was announced in #1653, and the effect on the dot in the CHANGELOG entry of #1656.

### SC7: VERIFIED

`313-CONTEXT.md`, "Founder choices", lists the empty right third, "Compare strategies" for a visitor, the document frame and the Terms wording. Each has its options and one recommendation. All four are open. The criterion asks for them to be written down, not decided.

Choice 4 is more than a matter of taste. `TermsPanel` prints "portion before live date is backtest" only when the live date is before the record starts. The record then holds no day before the live date, so the sentence is wrong wherever it prints. It is older than this phase.

### SC8: VERIFIED

- Plans 01 and 02: 15 unit-level neuters, each with its test, the RED line, the restore by `cp` and `cmp`, and the GREEN line. The logs agree.
- Browser checks (`313-01-SUMMARY.md`): I compared the entry with the log of run 51399321234 and with the diff of its commit. The commit breaks exactly the four things named. The log shows 7 failed and 334 passed, with these lines:

| Broken | RED in the log |
|---|---|
| calendar print rule removed | `Expected: >= 7`, `Received: 5.590777101769911` |
| signature charts split by the screen's width | one or two in a row, wrong at all four widths |
| no gap between a chart title and its buttons | titles listed at 390 and 1024 px |
| page split by the screen's width alone | `Expected: >= 480`, `Received: 144`, on My allocation and Scenario |

- The same checks are GREEN in run 51398692059.
- Follow-ups (`313-02-SUMMARY.md`): five neuters for #1637 and #1653. The local log shows the same counts, 2, 2, 9, 1 and 4 failed, and then 11, 15, 3 and 31 passed.
- The browser spec's RED on a real defect (7.6 px, run 51340480910) is recorded too.

Low: the 240 px floor of the narrowest signature chart has no RED, and the SUMMARY says so. The checks for the box plot caption and for italics have none recorded either. Criteria 3 and 4 were judged by reading the code and the pictures, not on those checks.

## The error and "not available" pages (#1655)

Both now come from the shared `RouteError` and `StatusPage`. I read the code: one heading, plain sentences, a link home and one to `/browse`, and only the reference id of an error is shown. `boundaries.test.tsx` and `page.viewer-chrome.test.tsx` pass. I have not seen a picture of them.

## Checks run

| Check | Result |
|---|---|
| First verification: 7 unit test files | 174 tests passed |
| This verification: `boundaries`, `page.viewer-chrome`, `MetricsColumn.offered-only`, `FactsheetView.chip-honesty`, `year-end-labels`, `AllocationDashboardV2.cagr-span` | 6 files, 115 tests passed |
| CI run 51398692059 at the PR head | every job green |
| CI on main at `f1ea13523` (run 51402292022) | not finished when this was written; same tree as the PR head |
| Contracts on main at `f1ea13523` (run 51402292033) | red, in `ci-apt-bounded.contract.test.ts`, a package download that ran past its 2 s limit. Not a file of this phase; it needs a re-run |

The CI pictures of the first verification were taken before the last commit of #1653. The browser spec checks the arrangement that commit changed.

## Records to correct

- The ROADMAP progress row for 313 says "0/?" and "Not started", and its two plans are unticked.
- The two accepted deviations are in `313-CONTEXT.md` but not in the ROADMAP.

---

_Verifier: gsd-verifier_
