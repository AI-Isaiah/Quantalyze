---
phase: 309-flowcarry
plan: 01
status: complete
requirements-completed: [PROOF-01]
---

# Phase 309 Plan 01: history outlives the read window (PR A, #1593)

A nightly derive no longer rewrites or loses what its venue has stopped serving. No stored figure changes on the day this ships; the first live key would have been hit on 2027-01-23. No MT5 figure moves. Merged on 2026-12-24 as #1593, v0.133.162.118.

## What changed
- `analytics-service/services/job_worker.py`, `run_derive_broker_dailies_job`: a Bybit write floor, stored flows carried below the floor (`_parse_stored_flows`, `_flows_to_carry`), the OKX marks carve-out dropped, `held_out_flows` in the key's row, and the first mark's row kept when only its base has aged out, on both reconcile exits.
- `analytics-service/services/broker_dailies.py`, `gap_fill_daily_returns`: an empty series keeps a date index.
- Decisions D-01 to D-10 in `309-CONTEXT.md`.

## PROOF-01
Command, from `analytics-service/`: `python -m pytest -q tests/test_flowcarry_read_window.py`. Each file was backed up with a byte copy, restored and compared.

| Neuter | RED arm |
|---|---|
| N1 the Bybit floor is off | `test_bybit_edge_day_is_not_rewritten`, 2 failed |
| N2 carried flows are left out of the stored row | `test_the_book_is_the_same_every_night`, 2 failed |
| N3 the carry is keyed on the stored day, not the venue's | `test_a_flow_moved_across_the_floor_counts_once`, 1 failed |
| N4 carried flows do not reach the marks | `test_a_gap_across_the_floor_keeps_its_deposit`, 2 failed |
| N5 the OKX floor sits two weeks earlier than the archive's | `test_okx_marked_day_older_than_the_floor_is_frozen`, 1 failed |
| N6 the empty combine has no date index | `test_a_funded_key_with_no_trades_derives[okx]`, 1 failed |
| N7 a flow before the stored series is carried into the book | `test_a_flow_before_the_stored_series_is_not_kept`, 1 failed |
| N8 the venue's part of a day is added to the stored whole | `test_a_day_the_venue_serves_in_part_keeps_all_its_flows` and the replay, 3 failed |
| N9 the first mark's row is always deleted | `test_a_quiet_stretch_before_the_first_mark_keeps_its_row`, 8 failed |
| N10 the short exit ignores the floor | `test_a_key_whose_marks_stopped_keeps_its_last_rows`, 2 failed |
| N11 `held_out_flows` is not read back | `test_a_deposit_made_while_marks_were_refused_is_never_a_return`, 1 failed |
| N12 a first row on the floor day counts as inside the window | `test_a_quiet_stretch_...[okx-...-since-opening]`, 2 failed |
| N13 flows kept apart do not reach the marks | `test_a_deposit_before_the_first_return_stays_in_its_base` and `test_a_deposit_after_the_only_mark_is_never_a_return`, 5 failed |

GREEN after the last restore: 43 passed.

## Phase 271
Untouched (D-08). The founder's OKX transfer is read from the venue every night until it is about three months old.
