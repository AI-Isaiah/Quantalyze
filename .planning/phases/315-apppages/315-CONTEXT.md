# Phase 315: APPPAGES - Context

**Gathered:** 2026-12-23
**Status:** built in two PRs, not merged, not closed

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

## Waiting on another PR

- Organizations tab hidden: branch `ship/315-org-tab`, after #1582.
- One colour scale for correlation: branch `ship/315-risk-colours`, after #1618.

## Verification still open

Screenshots of the live stage per page, role and width. The lists are in the PR reports.
