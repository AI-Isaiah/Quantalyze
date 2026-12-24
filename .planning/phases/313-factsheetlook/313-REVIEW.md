---
phase: 313-factsheetlook
reviewed: 2026-12-23T08:30:00Z
depth: deep
rounds: 2
head: 405a2a797478ef5ed88c45347f550fea1def08f8
findings: {critical: 1, high: 1, medium: 17}
status: fixed
---

# Phase 313 Review

Two readers per round: gsd-code-reviewer and silent-failure-hunter. MEDIUM and above.

## Round 1: charts (ff12e3acb)

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | MEDIUM | A chart that printing mounts misses the paper width and prints oversized | 865bb001f |
| 2 | MEDIUM | A saved image drops the USD conversion and unit switch statements (both readers) | 865bb001f |
| 3 | MEDIUM | A saved image of an unpublished strategy carries the Quantalyze mark without saying so | 865bb001f |
| 4 | MEDIUM | A gap label is dropped for a neighbour that is not drawn | 865bb001f |
| 5 | MEDIUM | The daily bars are keyed in a colour they are not drawn in | 865bb001f |
| 6 | MEDIUM | A held arrow key on the timeline derives the figures at every repeat | 865bb001f |

## Round 2: fixes and page (405a2a797)

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | CRITICAL | The headline strip read a variable an edit had deleted; every factsheet would throw. Never pushed | 4afdfd764 |
| 2 | HIGH | Tests outside the diff pinned the old page; two absence checks measured nothing | 4afdfd764, fixtures with the CI bake |
| 3 | MEDIUM | A saved image drops missing and rebuilt days | 4afdfd764 |
| 4 | MEDIUM | The image test read a hand-written copy of the page | 4afdfd764 |
| 5 | MEDIUM | Rolling charts state the wrong warm-up on short and weekday records (both readers) | 4afdfd764 |
| 6 | MEDIUM | Terms says "compounded" for summed composites (both readers) | 4afdfd764 |
| 7 | MEDIUM | The browser strip check printed one page only and skipped the benchmark line | 4afdfd764 |
| 8 | MEDIUM | The touch hint names a gesture that does nothing on the full record | 4afdfd764 |
| 9 | MEDIUM | Two picker caveats were still capitals in mono, and no test looked | 4afdfd764 |
| 10 | MEDIUM | The one-line test never drew nine cells | 4afdfd764 |

## Re-check of the round 2 fixes (4afdfd764)

Both readers found every earlier item closed except stale pins, and reported four new ones. All are fixed.

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | MEDIUM | "no value yet" was printed beside a narrow band, over days that have a value | the label is drawn only inside its band |
| 2 | HIGH | Three more tests pinned the old page, one of them the silent clipboard failure | pins moved |
| 3 | MEDIUM | A saved image missed days left out for a nearly empty account and days without a return | both notes are marked to travel with a figure |
| 4 | MEDIUM | Nothing checked in a browser that the notes block is visible | browser test, screen and print |

These last fixes were tested (152 and 147 tests green) and were not read a third time.

## Below the bar, recorded only

- LOW: a handle that has focus releases the hold when a mouse drag starts elsewhere, so that drag derives at every move.
- LOW: a preview deployment without NEXT_PUBLIC_APP_URL prints a localhost address on the tear sheet. A production build without it is refused.
- LOW: one failed font fetch leaves every embedded font out of a saved image; the named system fonts are used.
- INFO: /factsheet-share has no legal links (Phase 314 owns that page).

## Third reading (4afdfd764 to 6356ffc36)

- gsd-code-reviewer: nothing at MEDIUM or above. silent-failure-hunter: 1 MEDIUM, fixed: a saved chart left out the caveats about extreme days, day-level flow timing and accounts that could not be included. The saved sentence about accounts names no key and no venue.
- LOW, not fixed: a manual zoom on the value axis can still move a curve over the label rows; the label room is reserved when the label itself is not drawn; a window with no value in either unit changes the chart's height; a date in a saved note can break over two lines; a warm-up band too narrow for its words has no other label.

## Found in the bake run (51297673625, head 2625ee52b)

- The share card printed the maximum drawdown at one decimal beside a strip that prints two: fixed, both print two.
- The worst-drawdowns table was still cut at the 380 px rail: six columns now, with the days under the dates.
- The average of a rolling chart was printed on the lines: it is named at the left, over the days without a value.
- 16 unit tests failed: the card above, and pins of old wording. All read again.
- The bake run runs only the picture test, so `e2e/factsheet-charts-width.spec.ts` had not run in a browser then. It has since: first RED on a real 7.6 px label (run 51340480910), GREEN in run 51389938680 (#1653).

## Fourth reading (0bac1f601, e6e780abd and the merge at 57818dc73)

- gsd-code-reviewer: nothing at MEDIUM or above. Nothing lost in the merge of main.
- silent-failure-hunter: 1 HIGH and 2 MEDIUM in the browser test, which had never run (its record had no signature charts, a wrong sample count, and a measurement of a hidden element), and 1 MEDIUM: the drawdown table printed "after 1d" under dates three days apart. All fixed. The table now names its unit, "data days"; whether it should count calendar days goes with the open "Longest DD" question.
- LOW, not fixed: a rolling chart's average label can still sit on the line on a phone or in a zoom; two chart labels keep one decimal for a drawdown; the two full-page goldens show the table and the label from before e6e780abd, inside the tolerance.

## Follow-ups after the main PR (#1637, #1649, #1653)

- #1637 (a finished year is named), #1649 (readable chart width beside the sidebar at 1024 px) and #1653 (a client's own book is not described like a fund for sale) were read by an Opus reviewer before their pushes; nothing at MEDIUM or above was left open.
- Found in the CI pictures, not by a reader: the signature charts went one per row under 672 px, which made My allocation 2,000 px longer at 1440 px. The limit is 512 px now. The coordinator read and approved that one-line change; no separate reviewer did.
- The error and "not available" pages on the shared parts (#1655): one Opus reader, nothing at MEDIUM or above. LOW, not fixed: no test pins the Sentry area name `factsheet-error-boundary`.
- The calendar's labels on paper (#1656): one Opus reader, two readings. 1 MEDIUM (My allocation's narrower print column stayed under 7 pt), fixed before the push; nothing left at MEDIUM or above. LOW, not fixed: the browser check measures the factsheet only, so My allocation's 7.1 pt is calculated.
