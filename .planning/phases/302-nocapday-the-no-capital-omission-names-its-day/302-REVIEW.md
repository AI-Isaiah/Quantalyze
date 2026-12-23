---
phase: 302-nocapday
scope: PR-A (plan 01)
status: clean
---

# Phase 302 review, PR-A

## Round 1 (code reviewer and silent-failure hunter)

- **HIGH-1 (both reviewers), FIXED.** `_no_capital_since` named a day although a later day of the run booked a P&L (a position was still open) or the account was funded and lost within one day. Such a row now reads `null`. A withdrawal later in the run blanks the day too. A deposit that leaves the level at or below zero (a broker clearing a debit) does not. The reviewers' own wording blanked any flow; narrowed so a true day is not hidden. A test that had pinned the wrong day was corrected.
- **MEDIUM-1, RECORDED, not fixed here.** A key with a stored NAV mark always reads `null`. Honest, but it means most keys emptied from now on show no day. Closing it is a change to the per-key derive. Recorded in 302-CONTEXT D-04 and the CHANGELOG, and put to the founder.

LOW and INFO (not fixed): the causes of a `null` are not counted in a log; a few cents left and swept weeks later move the day to the sweep; a native BTC key funded and emptied on the current UTC day has no close for it yet; the Deribit ledger arm uses a 0.02 gap; `day` in `no_capital_exited_keys` is the last counted day while `day` here is the first day without capital.

## Round 2 (code reviewer, on the fix)

No HIGH, no MEDIUM. HIGH-1 is closed. LOW, not fixed: a same-day round trip keeps the earlier day (added to D-04 as limit 3); an MT5 commission booked a day after the loss reads `null`; no arm pins the one-cent size of the later-P&L rule; the debit test needs a key without returns.

Outside this diff, put to the founder: an MT5 key that loses everything to exactly 0.00 is an exit candidate, the replay refuses it, and Phase 289 leaves a refused candidate unnamed on purpose. It is in no list, so no line can print for it. The book is blocked as untrustworthy (`dropped_key`) meanwhile.

## PR-B (code reviewer, commit `6acae871d`)

No HIGH, no MEDIUM. LOW, not fixed: a damaged day is not told apart from an honest `null` in a log, and no arm pins that; the payload field's comment does not mention `day`; no arm mounts the dashboard with a `nonpositive` omission; the line prints the last counted day for an exit and the first day without capital for an omission.

## Plan 03 (#1607)

Round 1. Code reviewer: no HIGH, no MEDIUM. Silent-failure hunter: **MEDIUM-1, FIXED**: a key that had already left the book could push the book's last day past the curve, so a failing key that was the whole AUM shown was named as no longer counted.
Round 2: MEDIUM-1 closed. **MEDIUM-2, FIXED**: the same false statement through a key left out whole for a missing price; one shape of it was already on `main`.
Round 3: clean.
LOW, not fixed: ledger scalars nobody displays are booked a few days early in one hand-over shape; a BTC key with an interior unpriced day is named through a later day than it is counted; the disconnected-account rule; an operator's log no longer counts a failing key in a book refused for another key's failed balance read.

## Plan 04 (#1614 and #1613)

Migration reviewer and RLS auditor: no CRITICAL, HIGH or MEDIUM. Old and new view compared over 6,000 random strategies: 58 verdicts changed, all stale to fresh, each with published stated days.
Code reviewer (#1614): no CRITICAL, HIGH or MEDIUM.
Silent-failure hunter (both): **MEDIUM-1, FIXED** (#1613): the badge and the factsheet chip called the covered day the track record's end, beside a line that ends it at the last return. They now say "Data".
LOW, not fixed: the rollback does not restore four column comments; the view accepts a success marker that is not text; a corrupt future day counts as covered; the realized (no-marks) half of the stated list has no arm at the two exits; a row without the success marker whose refresh failed can read fresh on the lists; the list alias reads only the last entry of a damaged list; a damaged day is logged under the marks-start name; the runbook's repair check 3 still passes on a stated day alone.
