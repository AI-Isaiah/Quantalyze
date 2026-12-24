---
phase: 302-nocapday
plan: 04
status: complete
requirements-completed: [PROOF-01]
---

# Phase 302 Plan 04: a small account no longer looks stale (#1614 and #1613, both HELD)

Both are held until Phase 155.2 plan 14 is done. #1614 changes when MT5 strategies are recomputed and applies a migration. #1613 changes labels only.

## What changed
- `ledger_refresh_staleness.last_return_date` is the last covered day: the later of the last return row and the last day the finished compute states in `tiny_base_days`. `last_return_row_date` is new and holds the old meaning. The hourly function is unchanged.
- Both key-mode exits of `run_derive_broker_dailies_job` pass the last measured or stated day to the re-entry.
- Four labels judge the covered day. Where that day is the later one, the badge says "Data ends" and the factsheet chip "Data", because "Track record" is the last return.

## PROOF-01
Restored with `cp`, `cmp` silent each time.

| Step or neuter | Line |
|---|---|
| the view as it was | `TEST FAILED (O): a strategy whose last row is 9 days old and whose small-balance days are stated through today read is_stale=t (reason=series_behind), expected FALSE/NULL` |
| the hourly function on that view | `TEST FAILED (TB1): a strategy whose small-balance days are stated through yesterday produced 1 new job(s), expected 0` |
| mutation runner | staleness `biting: 24` of 24, composite `biting: 30` of 30, fan-out `biting: 51` of 51 |
| the old worker | `test_a_day_stated_without_a_return_row_is_a_newer_day_of_the_key[under-2-day exit]` and `[main exit]`, 2 failed |
| M1 main exit, rows only | `[main exit]`, 1 failed, 36 passed |
| M2 short exit, rows only | `[under-2-day exit]`, 1 failed, 36 passed |
| M3 short exit, no stated start value | `[stated days only]`, 1 failed, 36 passed |
| M4, M5 the last mark day counts | `test_a_later_mark_day_that_is_not_stated_is_not_a_newer_day`, 1 failed, 36 passed each |
| GREEN | `37 passed`; the wider run `981 passed, 1 skipped` (the skip needs a live database) |
| the labels before the change | `12 failed, 214 passed (226)` |
| label neuters L1 to L10 | each fails its own label's test |
| L11 an alias input is not dropped | survived first, the test was widened, then 1 failed, 6 passed |
| the wording fix, before it | `4 failed, 222 passed (226)`; five neuters, each red |
| GREEN | `440 passed (440)` |

## Left as it is
- A stated day newer than a strategy with a closed mandate can enqueue one derive a day that cannot advance it. The same happens today when such a key still gets return rows.
- A key with under two return days and a stated day can enqueue a strategy derive that fails as "Insufficient broker history", at most once per 20 hours. A published factsheet stays published.
- An account below the dust floor gets neither a return nor a stated day, so it still reads stale.
