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

## Measured on PROD, read only (2026-12-23)
- `portfolio_alerts` has no rows, so no alert was ever marked as mailed by mistake.
- The daily digest has never run: Vercel's cron calls it with GET and the route answers only POST. Left as it is.
