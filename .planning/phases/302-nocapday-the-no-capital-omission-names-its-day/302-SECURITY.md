---
phase: 302-nocapday
scope: PR-A (plan 01)
status: secured
threats_open: 0
---

# Phase 302 security, PR-A

| Threat | Verdict | Evidence |
|---|---|---|
| T-302-01 an invented day | CLOSED | every D-04 clause is in `_no_capital_since`; the only day returned is a stored P&L day; no clock is read |
| T-302-02 a book figure moves | CLOSED | the map has one write and one use, the `day` of a `nonpositive` entry, after the terminals are built |
| T-302-03 a key id, day or amount in a log | CLOSED | no log, Sentry, raise or error-message line is added |
| T-302-04 a malformed row fails the job | CLOSED | the helper reads only values the strict readers validated and cannot raise on them |

The field reaches no new reader: it sits beside `reason` in the same row, under the same two policies (owner SELECT, service role).

Accepted residual (302-CONTEXT D-04, limit 2): on an unmarked key whose position was still open when its balance reached zero, and that booked nothing afterwards, the day is the day the balance reached zero.

## PR-B (plan 02, #1591)

SECURED, 3 of 3 closed. T-302-05: `readKeyOmissions` keeps a day only when `isCalendarDay` passes. T-302-06: the reader's report holds the op, the field name and counts only. T-302-07: held by title and body, and the line prints no amount. Limit: the hold is text only, and the PR carries #1564's commits, so merging it early would ship #1564 too.

## Plan 03 (#1607)

T-302-08 and T-302-09 closed. The stated days are written only by the key's own successful derive, in the same row as its levels, so they cannot run past a stop. An exit on a day without a return row books its last level as an outflow: no loss, checked against levels worked out by hand.

## Plan 04 (#1614 and #1613)

T-302-10, T-302-11 and T-302-12 closed. An account drained to zero is never stated, so it goes stale as before. The auditor ran the view as `anon` and `authenticated`: both are refused before, after and after the rollback. The lists read one more day as a text value; the list of days and the flags object do not reach an anonymous reader.
