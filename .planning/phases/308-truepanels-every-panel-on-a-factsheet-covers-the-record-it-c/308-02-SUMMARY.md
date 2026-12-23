---
phase: 308-truepanels
plan: 02
status: complete
requirements-completed: [PROOF-01]
---

# Phase 308 Plan 02: trades (PR #1605)

Bybit funding payments are no longer trades, only the current venue's fills count, the nightly `reconcile_strategy` job stores new fills, and the panel says through which day it runs.

## Root cause of 68 open positions against 1
66 were Bybit positions of an account the strategy had left, kept open by 1,131 funding payments stored as trades, each with the whole position size. The other two are OKX: a position that was open before the stored fills begin, and a spot purchase, which the matcher counts as a position. So the panel should show about 2 after the fix, not 1. Taking the open count from the venue's own snapshot is approved and booked as Phase 312.

## Measured
- Bybit: 971 to 2,100 executions a night, 6 to 13 s to read, inside the job's 240 s read budget and 300 s limit.
- 2,563 funding rows on two strategies. They were $3.01M of the $3.84M gross volume stored for the pending Bybit strategy.
- Every one of the 2,563 rows has a `funding_fees` row for the same strategy, symbol and time (PROD, 2026-12-23), and the same amount (both sums -1,160.22784084). The migration saves each whole row inside its settlement and deletes only what it saved; the rollback restores every column.
- OKX: 1,082 swap fills since 6 September, against the 10,000 one read can hold.
- No headline return, risk figure or MT5 figure reads fills. The panel, the admin review's trade counts and the wizard's trade gate do.

## PROOF-01
Every neuter was made on a byte copy, restored with `cp`, and `cmp` was silent. 32 neuters, all RED.

| Neuter | RED line, named arm first |
|---|---|
| store Funding again | `test_a_funding_settlement_is_left_out_and_a_delivery_is_stored`, 1 failed |
| the migration: type, amount or time match dropped, delete without a copy, copy without a column | `bybit-funding-fills-delete-sql-exec`, 1 failed each |
| the venue filter of either reader | `test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last`, 1 failed each |
| an unreadable exchange counts every venue | `test_a_key_with_no_readable_exchange_stores_nothing`, 1 failed |
| ten neuters of the nightly store | `tests/test_nightly_fills.py`, 1 to 3 failed each |
| `okx_unknown_ctval` ignored | `test_nothing_is_stored_past_a_span_the_read_lost[okx-flags3-kept3]`, 1 failed, 15 passed |
| the reach clamp ignored | the same test, `[okx-flags1-kept1]` and `[binance-flags2-kept2]`, 2 failed, 14 passed |
| the re-read bound ignored | `test_a_recorded_unread_span_stops_the_store_until_a_sync_reads_it`, 1 failed, 15 passed |
| no Binance look-back | `test_binance_reads_back_past_the_daily_symbol_discovery`, 1 failed, 15 passed |
| the look-back without its floor | `test_the_binance_look_back_stays_inside_what_the_venue_serves[83]`, 2 failed, 16 passed |
| no OKX `load_markets` | `test_okx_markets_are_loaded_before_the_read_that_needs_the_contract_sizes`, 1 failed, 15 passed |
| no error for a never-synced strategy | `test_new_fills_of_a_never_synced_strategy_are_reported`, 1 failed, 15 passed |
| the panel's date, allowlist, sentence and cache key | `trade-stats`, `TradesAndPositionsPanel`, `page.public-cache-key`, RED each |

GREEN after the last restore: 18 passed in `test_nightly_fills.py`, 183 over the reconcile and worker files, mypy strict clean.

## After the deploy
Count the Bybit `Funding` fills on PROD. If any are left, run the migration's statement again.
