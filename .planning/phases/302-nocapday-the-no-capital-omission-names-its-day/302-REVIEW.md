---
phase: 302-nocapday
scope: PR-A (plan 01)
status: fixed
---

# Phase 302 review, PR-A

## Round 1 (code reviewer and silent-failure hunter)

- **HIGH-1 (both reviewers), FIXED.** `_no_capital_since` named a day although a later day of the run booked a P&L (a position was still open) or the account was funded and lost within one day. Such a row now reads `null`. A withdrawal later in the run blanks the day too. A deposit that leaves the level at or below zero (a broker clearing a debit) does not. The reviewers' own wording blanked any flow; narrowed so a true day is not hidden. A test that had pinned the wrong day was corrected.
- **MEDIUM-1, RECORDED, not fixed here.** A key with a stored NAV mark always reads `null`. Honest, but it means most keys emptied from now on show no day. Closing it is a change to the per-key derive. Recorded in 302-CONTEXT D-04 and the CHANGELOG, and put to the founder.

LOW and INFO (not fixed): the causes of a `null` are not counted in a log; a few cents left and swept weeks later move the day to the sweep; a native BTC key funded and emptied on the current UTC day has no close for it yet; the Deribit ledger arm uses a 0.02 gap; `day` in `no_capital_exited_keys` is the last counted day while `day` here is the first day without capital.
