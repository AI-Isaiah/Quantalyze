---
phase: 302-nocapday
plan: 03
status: complete
requirements-completed: [PROOF-01]
---

# Phase 302 Plan 03: a healthy small account stays in AUM when one poll fails (#1607, HELD)

HELD until Phase 155.2 plan 14 is done; merges after #1564. It moves AUM and the curve of a book that holds an MT5 key drained to under 5% of its 30-day peak.

## What changed
`run_derive_allocator_equity_job` (`analytics-service/services/job_worker.py`), the rule that takes a failing or marked key out of the book:
- A key's last good day is the later of its last return day and the last day its own row states in `tiny_base_days`.
- A key already leaving (no capital, a missing close) ends on its exit day, whatever its row states.
- Only a key with an anchor sets the book's last day.

## Are NAV marks evidence too? No
A mark is always above the dust floor, so the next day has a usable base and gets a return row or an entry in `tiny_base_days`. Several marked days in a row with neither cannot happen while the account holds more than dust. One isolated day can (the first mark, or a refill after dust).

## PROOF-01
Command, from `analytics-service/`: `python -m pytest tests/test_derive_allocator_equity_job.py -q -p no:cacheprovider`. Restored with `cp`, `cmp` silent each time.

| Step or neuter | Line |
|---|---|
| the first arms on `main`'s code | `test_a_healthy_small_account_stays_in_aum_when_one_poll_fails`, `test_a_key_that_stopped_leaves_after_its_last_measured_day[3-error-False-sync_failing]` and four more, 6 failed |
| F1 return days only | the healthy account, 6 failed, 216 passed |
| F2 the first stated day, not the last | the healthy account, 4 failed, 218 passed |
| F3 the stated day wins over a later return | `test_a_return_after_a_stated_small_balance_day_is_the_last_good_day`, 1 failed, 222 passed |
| F4 the book ends on its last return | `test_a_stated_small_balance_day_also_moves_the_books_last_day`, 1 failed, 221 passed |
| F5 the exit still uses the last return day | `test_a_key_that_stopped_leaves_after_its_last_measured_day[3-error-False-sync_failing]`, 4 failed, 218 passed |
| review fix 1, red before it | `test_a_drained_key_that_left_does_not_push_the_books_last_day`, 1 failed, 223 passed |
| review fix 2, red before it | `test_a_key_left_out_whole_does_not_push_the_books_last_day[stated_to_day_5]` and `[returns_to_day_5]`, 2 failed, 224 passed |
| F6 no fallback when no key has an anchor | `test_a_book_where_no_key_has_an_anchor_still_ends_in_its_refusal`, 1 failed, 226 passed |
| GREEN | `227 passed, 3 warnings in 6.25s` |

Payloads composed by the 25 test files that reach the job, `main`'s code against the final code: 535 identical, 6 different, all 6 from tests this plan adds.

## Verification
The plan's goal is met: 150 of 190 independent probe cases fail on `main` and all pass on the branch. Verified before review fix 2, which has its own arms and a clean third review round.

## Left as it is
- A DISCONNECTED small account still ends on its last return day: `departed_history_inclusion` reads return rows only, and `src/lib/departed-history.ts` mirrors it.
- A failing key with stated days and no return row at all is still left out and named without a day.
