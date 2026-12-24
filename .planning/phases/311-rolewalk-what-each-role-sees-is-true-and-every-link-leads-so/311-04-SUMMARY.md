---
phase: 311-rolewalk
plan: 04
status: complete
completed: 2026-12-23
---

# 311-04: what the role walk left broken for a user

## What changed
- `/api/admin/intro-request` reads the row's status first and allows only the steps it can take from there, so "Mark Complete" and "Save Note" work on an "Intro made" request. The write is guarded on the status it read, and the audit row names that status.
- A new `intro_accepted` founder alert goes out through Sentry when a manager accepts. It links to `/admin`, where the "Mark Complete" button is.
- `/onboarding`, `/pending-approval`, `/profile`, the dashboard layout, `approval-gate.ts` and `/api/intro` report a failed profile read instead of treating it as "not approved", "no profile" or "not an allocator". `/profile` sent such a user to the blank onboarding form, and saving it erased the company and contacts on file.
- `closed` on the dashboard payload marks a strategy the viewer cannot open. Outcomes, Holdings and the scenario's rows show no factsheet link for it; the scenario row says it is no longer published. Stored optimizer suggestions are filtered to published strategies.
- The alert digest marks an alert as mailed only when the mail went out. The health badge counts the days of the strategy's own record. The manager page says 48 hours.

## RED / GREEN
- First version, on the old sources: 21 failed. GREEN: 2324 passed, 15 skipped, 87 files.
- Review fixes: on the first version the new tests for the profile page, the book leg, the note dialog, the stored suggestions, the alert link, the 503 and the query census fail. (The `/api/intro` test file fails as a whole there, because its mock now answers the new read.) GREEN: 1082 passed, after one census row was added.

## Review
Code review: 3 MEDIUM. Silent-failure review: 6 MEDIUM. One finding is the same in both, so eight in all, none HIGH, all fixed; one of them in #1604 (see 311-01-SUMMARY). No return, Sharpe or drawdown of a book or key moves, so no MT5 figure moves.

## Split and additions, 2026-12-23
- **The introduction part shipped on its own** inside #1647, because "Mark Complete" and "Note" failed for every accepted introduction on production. A saved note no longer answers "no email was sent". The rest of #1616 is not on main: the founder alert on acceptance, the profile reads, the links to closed strategies, the alert digest, the health badge and the 48 hours on the manager page.
- **The Admin role asks first** (inside #1650, UX-22). Granting or revoking it opens a window that names the person and what an admin can do. On the old panel 10 tests fail, because the request went out on the first click. One review, clean.
- **The reject window** kept a note typed for one strategy and offered it for the next one. The fix that shipped is Phase 315's (inside #1660). Open here: the manager's name in the window, and tests for closing it with the X and Escape.
- **#1604 names the year once it is over** (local commit, not pushed), by #1637's rule, so "YTD TWR" does not show last year's return on 1 January.

## Measured on PROD, read only (2026-12-23)
- `portfolio_alerts` has no rows, so no alert was ever marked as mailed by mistake.
- The daily digest has never run: Vercel's cron calls it with GET and the route answers only POST. Left as it is.
