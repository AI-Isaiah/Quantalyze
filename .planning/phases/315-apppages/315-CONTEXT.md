# Phase 315: APPPAGES - Context

**Gathered:** 2026-12-23
**Status:** live in six merges, up to #1674 (v0.133.162.141). Not closed: two branches and founder answers are open.

## Phase boundary

The pages a signed-in allocator, manager or admin uses show the right thing in every state
(loaded, empty, loading, failed read, failed action), can be used at 390 px, and look like one
product. No figure changes and no migration.

Not in this phase: shared components (312), factsheet charts (313), public and sign-in pages (314),
Restore and the draft sweep (294).

## Decisions

- **D-01** Two PRs by topic, not nine: PR-1 is what failed outright or misled, PR-2 is the look and
  the phone layout per page. One CI run then covers more.
- **D-02** A file that a held PR edits is not rewritten on main. The change waits on its own branch.
- **D-03** Percent CSV figures are still divided by 100. The preview now says so.
- **D-04** A day of -100% or worse is still accepted, with a note in the preview. The validator has
  documented the wide bound since 2026-05-07 (percent files and leveraged accounts), so refusing it
  is a founder decision.
- **D-05** "Record interest" names what the bridge button does. It never sent an introduction.
- **D-06** The graduation gate asks for 20 introductions and 40%. Conversions stay a manual check.
- **D-07** `/decks` is removed. Its cards linked to a page that does not exist.
- **D-08** A multi-key draft keeps the wizard token of its own row. A single-key draft does not: its
  token would answer with the old draft without checking the new key.
- **D-09** With no draft on screen and no key named, a stored pointer to a draft never lends its token.
  Before, "start again" could replace the keys of another multi-key draft.

- **D-10** (2026-12-24) The Actions column of the manager's Strategies table is not pinned at any
  width. Pinned at 1440 it hid every figure, at 1760 it cut CAGR in the middle, and a fade beside it
  still let "-26.39%" read as "-26".
- **D-11** (2026-12-24) No scroll snapping. Tried on the live tables: small scrolls jump back to the
  start, and at the far right the left column is cut again. **Known limit:** a table with a fixed
  first column cuts the figure that slides under it, together with its header.

## Merged

| PR | Version | What |
|---|---|---|
| #1636, inside #1647 | v0.133.162.106 | what failed outright, venue sentences |
| #1640 | v0.133.162.109 | export my data, honest answers on introductions and sign-out, benchmark in a scenario |
| #1621 and ended session, inside #1660 | v0.133.162.119 | first bundle, message when the session has ended |
| #1668 | v0.133.162.132 | the pages: look and phone layout |
| #1671 | v0.133.162.137 | seven faults found on the live pages |
| #1674 | v0.133.162.141 | the buttons scroll with the Strategies table |

## Waiting on another PR or an answer

- Organizations tab hidden: branch `ship/315-org-tab`, after #1582 and the founder's answer.
- One colour scale for correlation: branch `ship/315-risk-colours`, after #1618.
- CSV unit in the preview: branch `ship/315-csv-unit`, needs a refresh onto main and a CI slot.
- Founder: remove the trades format, refuse a daily loss of 100% or worse, show old Sharpe and
  drawdown with their date while a sync is late.

## Live check, 2026-12-24, read only, QA users

- First pass on v0.133.162.132 at 390, 768, 1024 and 1440: seven faults, one of them from #1668.
- Retest on .137: six gone, the pinned buttons still cut a figure at 1760.
- On .141 at 390, 768, 1024, 1440, 1760 and 1920: no figure is covered by the buttons, and every button
  can be reached.
- **Not seen live:** anything that needs a connected key (holdings, positions, exposure, risk cards,
  confidence bands on My allocation, "Finish setup"), correlation in a scenario, the replacement
  drawer, and a draft resumed in the wizard. No QA user has a key.
- Focus covered by fixed parts of the Strategies table: `[315-TABLE-FOCUS-COVERED]` in `TODOS.md`.
