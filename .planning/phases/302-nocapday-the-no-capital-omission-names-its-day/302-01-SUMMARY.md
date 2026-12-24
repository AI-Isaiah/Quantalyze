---
phase: 302-nocapday
plan: 01
status: complete
requirements-completed: [PROOF-01]
---

# Phase 302 Plan 01: the backend half (PR-A)

On `main` since 2026-12-24 through #1662 (v0.133.162.124), which carried #1585's code unchanged. #1585 itself is closed.

Each `nonpositive` entry of `payload.key_omissions` now carries `day`: the ISO day the account first had no capital, or `null` when the key's own stored row does not prove one.

## What changed
- `analytics-service/services/job_worker.py`: `_no_capital_since` rolls the stored realized terminal back over the row's writer basis and returns the first day of the zero-or-below run that ends on the terminal day. It is called in the `key_inputs` loop, before the no-capital rule edits any input, and the result rides the `_compose` closure, so the reverted compose carries it too.
- `analytics-service/services/allocator_equity_compose.py`: optional `no_capital_since_by_key`, copied onto `nonpositive` entries only.

## PROOF-01
Command for every arm, from `analytics-service/`: `python -m pytest tests/test_derive_allocator_equity_job.py tests/test_allocator_equity_terminals.py -q -p no:cacheprovider`. Each file was backed up with a byte copy, restored with `cp`, and `cmp` was silent.

Red first, on the unchanged code: `21 failed, 257 passed`, every failure for the missing `day`.

| Neuter (edit) | RED line, named arm first |
|---|---|
| N1 drop `or terminal[1] >= _NO_CAPITAL_LEVEL_USD` | `...day_is_not_proven_says_so[terminal_shows_capital]`, 1 failed, 277 passed |
| N2 drop `or max(pnl) != terminal_day` | `[terminal_day_without_pnl]`, 1 failed, 277 passed |
| N3 drop `or not flows.keys() <= pnl.keys()` | `[flow_day_without_pnl]`, 1 failed, 277 passed |
| N4 `if any(day > terminal_day ...)` to `if False:` | `[flow_after_the_terminal]`, `[pnl_after_the_terminal]`, `[return_after_the_terminal]`, 3 failed, 275 passed |
| N4a drop the event flows from `later_days` | `[flow_after_the_terminal]`, 1 failed, 277 passed |
| N4b drop the dropped-day P&L from `later_days` | `[pnl_after_the_terminal]`, 1 failed, 277 passed |
| N4c drop the last return day from `later_days` | `[return_after_the_terminal]`, 1 failed, 277 passed |
| N5 the ledger comparison to `if False:` | `[mt5_ledger_disagrees]`, 1 failed, 277 passed |
| N6 `if terminal_is_live_read:` to `if True:` | `test_a_ledger_that_disagrees_only_blanks_the_day_where_the_terminal_is_the_live_read`, 1 failed, 277 passed |
| N7 `_NO_CAPITAL_LEVEL_USD = 1e-9` | `test_a_nonpositive_omission_names_the_last_time_the_capital_ended`, 1 failed, 277 passed |
| N8 keep walking, return the first run ever | `test_a_nonpositive_omission_names_the_day_the_capital_ended[with_returns-mt5]`, 7 failed, 271 passed |
| N9 the final `return None` to `return min(pnl)` | `[never_any_capital]`, 1 failed, 277 passed |
| N10 the terminal day or a clock where the helper says None | `[no_terminal]`, `[no_basis]` and eight more, 10 failed, 268 passed |
| N11 the caller passes `no_capital_since_by_key=None` | `test_a_nonpositive_omission_names_the_day_the_capital_ended[with_returns-mt5]`, 7 failed, 271 passed |
| N12 the compose writes `day` on every reason | `test_every_other_omission_reason_carries_no_day[dust]`, 17 failed, 261 passed |

GREEN after the last restore: `278 passed, 3 warnings in 12.88s`.

After review round 1 (same command):

| Step | Line |
|---|---|
| the two new arms on the unfixed code | `[position_still_open_after_the_balance_was_gone]`, `[funded_again_and_lost_within_one_day]`, 2 failed, 278 passed |
| N13 drop `-flow >= _NO_CAPITAL_LEVEL_USD or` | `[withdrawal_after_the_balance_was_gone]`, 1 failed, 281 passed |
| N14 `-flow` to `abs(flow)` | `test_a_broker_clearing_a_debit_does_not_hide_the_day`, 1 failed, 281 passed |
| N15 drop `or abs(pnl[day]) >= _NO_CAPITAL_LEVEL_USD` | `[position_still_open_after_the_balance_was_gone]`, `[funded_again_and_lost_within_one_day]`, 2 failed, 280 passed |
| N7 again on the corrected residue case | `test_a_nonpositive_omission_names_the_last_time_the_capital_ended`, 1 failed, 279 passed |
| GREEN after the last restore | `282 passed, 3 warnings in 6.29s` |

After verification. The round 1 fix had disarmed N9 (the new rule answered `[never_any_capital]` first), which the verifier caught. One arm added:

| Step | Line |
|---|---|
| N9 the final `return None` to `return min(pnl)` | `[never_funded]`, 1 failed, 282 passed |
| N8 keep walking, return the first run ever | `test_a_nonpositive_omission_names_the_day_the_capital_ended[with_returns-mt5]`, 8 failed, 275 passed |
| GREEN after the last restore | `283 passed, 3 warnings in 6.38s` |

Not covered by a neuter: the caller's own `== "nonpositive"` test. Without it the map would hold days for other reasons, and the compose's filter (N12) still drops them, so nothing visible changes.

## Criterion 3: nothing else moves
The 25 test files that reach the compose, as they stand on `main`, were run over `main`'s two service files and over this branch's, recording every payload the real compose returned (`composed_at` set aside):

`tests 454 payloads 529 differ 13 nonpositive entries 13 differ after day is set aside 0`

The other reasons in those payloads: 41 dust, 10 balance_error, 8 native_unit, 5 flow_drop, 5 nonfinite. Three existing assertions fail on the new code, all exact pins of a `nonpositive` entry's two fields, updated here.

## MT5 figures
None can move: no level, terminal, return, flag or degrade reason changes, and nothing on `main` reads `key_omissions` outside `analytics-service` (`git grep key_omissions origin/main -- src` finds nothing). The held reader in #1564 reads `api_key_id` and `reason` from an entry and ignores other fields.
