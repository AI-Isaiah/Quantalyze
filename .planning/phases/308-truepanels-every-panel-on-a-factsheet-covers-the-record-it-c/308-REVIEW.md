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

Migration reviewer and RLS auditor, first version: clean.

### The migration's second version (it keeps a copy)
The delete removes 2,563 production rows, so it now saves each whole `trades` row inside the matching `funding_fees` row and deletes only what it saved. Both reviewers looked again: no CRITICAL, no HIGH, no cross-tenant read.
- **MEDIUM, both reviewers and the automated PR review: ANSWERED, no change in this PR.** The copy must disappear when a user is erased. It holds the order and fill ids that `sanitize_user` clears on `trades`, and today's `sanitize_user` does not touch `funding_fees`. PR #1602 (Phase 305, `20261224050000`) sets `funding_fees.raw_data` to NULL for the erased user's strategies, before the already-erased early return. It merges after #1605, and its owner was asked to prove it with a gate arm. Until it is applied no erasure may be approved, and the rollback must not be run for a user erased in between. Both files say so.
- **Readers of `funding_fees.raw_data`, checked:** no service, script or admin page selects it. The position matcher, the funding sync and the Bybit reconcile script name their columns. The only reader is the owner's own data export, which selects every column of the owner's rows. The extra key breaks nothing and reaches nobody new.
- **What the copy holds, checked on PROD (read only, 2026-12-23):** the columns of `trades` and nothing else. Its own `raw_data` has two keys on all 2,563 rows, `execType` and `feeCurrency`. The rollback needs every column to restore the row exactly.
- LOW, not fixed: running the statement again for a row the old worker stored twice replaces the first copy.

### One signal with Phase 306
#1601 decided "stale fills" from a finished `sync_trades` job and would have skipped the venue read, which turns the nightly store off for good. Agreed with its owner: `_store_fills_since_last` returns the instant the stored fills are complete through, or nothing when it stored none. #1601 builds that on top of #1605 and merges after it.

A later change on #1601 let a clean report of any age excuse a read that starts at the venue's limit, which could hide a gap after a long pause. Found here and by an automated review, fixed by the 306 agent in `9282ac852`: only a clean report of the last 80 days counts, with a test. #1605 never had it.

The joined job was reviewed on #1601's side. Two limits of #1605's rules came out of it. Both are RECORDED, not fixed: neither occurs on PROD today, and with #1601 both show as one stale alert.
- A Binance symbol with more than about 6,700 fills a day reaches the page cap inside the three-day look-back, so nothing new is stored. No strategy in this job is on Binance.
- An OKX contract that is delisted before the nightly read and is not in the built-in size table has no known size, so the read is refused every night. Whether OKX drops delisted contracts from its list was not checked.

## PR-3
Migration reviewer and RLS auditor: clean.

## PR-4
Code reviewer: 1 HIGH and 2 MEDIUM, fixed; re-review clean. Silent-failure hunter: 1 MEDIUM (the span's first return may be a mark over several days), fixed; its re-check found the same gap in the benchmark's own return, fixed by aligning the span from the day before the marks cover. The third check found that this reached back over tiny-base days: 1 MEDIUM, fixed with a test that fails without it. That last fix had no further review round.
