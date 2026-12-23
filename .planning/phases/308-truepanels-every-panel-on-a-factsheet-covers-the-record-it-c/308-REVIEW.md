---
phase: 308-truepanels
scope: PR-1, PR-2, PR-3, PR-4
status: clean
---

# Phase 308 review

## PR-1
Code reviewer: 1 MEDIUM (the age alert included the S&P file, which this PR leaves old), fixed. Silent-failure hunter: clean. The coverage text later moved from the drawing to a list below it, after CI showed it would be about 5 px high; that move was checked by CI's screenshots only.

## PR-2
Round 1, both reviewers: 2 HIGH, 4 MEDIUM.
- **HIGH, FIXED.** The nightly job never loaded OKX's contract sizes, so a contract outside the built-in table would have been stored in contracts, not coins.
- **HIGH, FIXED.** A Binance symbol traded for the first time lost its opening fills for good. The read starts three days earlier.
- **MEDIUM, FIXED.** The store went past days an earlier sync had recorded as unread. It now stores nothing until a sync reads them. The reviewers proposed starting from that day; a Bybit read stopped by its budget would then restart there every night and never pass it.
- **MEDIUM, FIXED.** The store went past days the venue no longer serves.
- **MEDIUM, FIXED.** A strategy with no stored fill at its venue was skipped in silence.
- **MEDIUM, RECORDED.** An OKX backlog above 10,000 fills per instrument type is refused every night, with an error.

Round 2: 1 MEDIUM, FIXED (the Binance look-back could cross the venue's reach and be refused).

Migration reviewer and RLS auditor: clean.

## PR-3
Migration reviewer and RLS auditor: clean.

## PR-4
Code reviewer: 1 HIGH and 2 MEDIUM, fixed; re-review clean. Silent-failure hunter: 1 MEDIUM (the span's first return may be a mark over several days), fixed; its re-check found the same gap in the benchmark's own return, fixed by aligning the span from the day before the marks cover. The third check found that this reached back over tiny-base days: 1 MEDIUM, fixed with a test that fails without it. That last fix had no further review round.
