---
phase: 300-outofwindow-a-book-s-out-of-window-flow-untrustworthy-verdic
plan: 03
subsystem: analytics-service derive (Bybit ccxt writer), proof records
tags: [bybit, nav-marks, freeze, PROOF-01, replay, out_of_window_flow, human_needed]

requires:
  - phase: 300-01
    provides: "_realized_era_frozen_at_first_mark, the Bybit-gated freeze at the ccxt combine call, the tracer and the Fraction oracle"
  - phase: 300-04
    provides: "helper, fallback, log-line and trailing-mark gates"
  - phase: 300-02
    provides: "other-venue, apply-input and mode-parity gates; the log key fix (reason=)"
provides:
  - "PROOF-01 records N0 to N19: every gate of plans 01, 04 and 02 plus the founder-rule pin, RED under its own neuter with its named arm first, byte-restored, GREEN"
  - "one gate fix (N15): the frozen combine call's balance_error and open_unrealized_usd arguments are asserted"
  - "the before and after replay of id-17-BYBIT-1 on PROD-read inputs through the shipped helper"
  - "the criterion-3 record (census, by-construction argument, gate per key class) and the human_needed items H-1 to H-4"
affects: [300-verify, 301-UTAMARK]

actuals:
  tokens: 12400
  tasks: 2
  commits: 1

plan_head_before: 52e8ec17769f723b75f7fc0c1b781e5212d3a85a
plan_head_after: 6a6f4508e719a91c3de58e1bf51775a98ebbdae6

tech-stack:
  added: []
  patterns:
    - "A neuter is applied from a byte backup by an exact-one-occurrence replace, run, restored with cp, checked with cmp, re-run GREEN"
    - "A flag the combine only echoes into its returned meta cannot be seen in stored rows; its recorded call arguments are the gate"

key-files:
  created: []
  modified:
    - analytics-service/tests/test_bybit_first_mark_freeze.py

key-decisions:
  - "N15's gate is strengthened (the call's own arguments), not the expectation: the plan's named arm stayed GREEN under its neuter"
  - "The replay takes history_reaches_inception from FULL_HISTORY_VENUES exactly as the compose does (False for Bybit) and prints it, never from the value that yields the exemption"
  - "No production file changed: both are byte-identical to HEAD at the start of this plan"

requirements-completed: [PROOF-01]

coverage:
  - id: D1
    description: "Every gate of plans 01, 04 and 02 and the founder-rule pin goes RED under its own neuter with its named arm first, is restored byte for byte and goes GREEN (N0 to N19)"
    requirement: PROOF-01
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py and tests/test_allocator_equity_inception.py (102 passed); neuter table in this SUMMARY"
        status: pass
    human_judgment: false
  - id: D2
    description: "id-17-BYBIT-1's real history: the before arm reproduces out_of_window_flow (flags out_of_window_flows 1, opening_deposit_exempted 1, first return day 2026-01-26); the after arm, through the shipped helper, combine and apply, has no degrade reason and first return day 2026-01-23"
    requirement: PROOF-01
    verification:
      - kind: other
        ref: "$P300_SCRATCH/freeze_replay.py on the orchestrator's PROD-read extracts (scratchpad, never tracked); readings in this SUMMARY"
        status: pass
    human_judgment: true
    rationale: "The replay inputs are PROD-derived and stay in the session scratchpad, so the verifier cannot re-run it; the PROD reading after merge (H-2) is the proof that matters"
  - id: D3
    description: "Criterion 3: the census, the by-construction argument and plan 02's spy arms show no key outside id-17-BYBIT-1 reaches the freeze"
    requirement: PROOF-01
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_other_venues_call_the_combine_unchanged_with_stored_marks"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_other_venues_native_never_reach_the_freeze"
        status: pass
    human_judgment: true
    rationale: "The six-book before and after reading of equity_curve can only be taken on PROD after merge, deploy and the next nightly derive and compose (H-1, H-2)"

duration: 75min
completed: 2026-12-20
status: complete
---

# Phase 300 Plan 03: PROOF-01 and the before/after replay Summary

**All 19 neuters (plus the tracer's pre-fix RED) turn their gate RED with the named arm first and GREEN after a byte restore; one gate (N15) did not bite and was strengthened; the real id-17-BYBIT-1 history replayed through the shipped helper loses `out_of_window_flow` and its first return day moves from 2026-01-26 to 2026-01-23.**

## Performance

- **Duration:** about 75 min
- **Started:** 2026-12-20T14:10Z (approx.)
- **Completed:** 2026-12-20T15:25Z (approx.)
- **Tasks:** 2
- **Files modified:** 1 tracked (`tests/test_bybit_first_mark_freeze.py`, +10 lines); this SUMMARY

## Accomplishments

- PROOF-01 run formally for every neuter N1 to N19 with plan 01's tracer RED as N0. Every named arm is RED first in its own run; one (N15) was not, and the gate was fixed.
- No neuter survives: `cmp` of both production files against their byte backups exits 0, and `git diff --quiet 52e8ec177 -- analytics-service/services` exits 0 (the production files are byte-identical to HEAD at the start of this plan).
- The replay of id-17-BYBIT-1 on the PROD-read extracts, before and after, through the shipped `_realized_era_frozen_at_first_mark`, `combine_realized_and_funding`, `apply_marks` and `replay_key_equity`.
- The criterion-3 record and the human_needed items H-1 to H-4 with the H-2 pass rule.

## Task Commits

1. **Task 1: PROOF-01 neuters.** One commit, `6a6f4508e` (test): N15's gate. All other neuters leave no tracked diff by design, so there is no per-neuter commit and no empty commit.
2. **Task 2: replay.** No tracked file but this SUMMARY (the replay stays in the scratchpad).

**Plan metadata:** the docs commit with this SUMMARY follows (`docs(300-03)`).

## Procedure and conventions

Byte backups were taken once, before the first neuter, from HEAD `52e8ec177` (`$P300_SCRATCH/proof/job_worker.py.bak` and `allocator_equity_derive.py.bak`; each `cmp`-equal to `git show HEAD:<path>`). `$P300_SCRATCH` is the session scratchpad `.../scratchpad/p300`. A driver in the scratchpad applied each edit to a fresh read of the backup as an exact-one-occurrence replace (it asserts the anchor occurs once and the result differs), wrote the file, ran the commands, restored with `cp`, ran `cmp` (silent, rc 0) and re-ran the same commands. No `git checkout`, `git restore` or `git stash`, and no neuter was ever committed. A home-directory prefix would be shown as `<home>`; none of the pasted lines held one. Every command is run from `analytics-service/` and is written below as `.venv/bin/python -m pytest ...`. Wall-clock figures differ per run.

## PROOF-01 record

### N0: the tracer's pre-fix RED (plan 01, copied verbatim from its SUMMARY)

Pre-fix code (test file present, `job_worker.py` unchanged):

```
E       AssertionError: ['out_of_window_flow']
E       assert 'out_of_window_flow' not in ['out_of_window_flow']
tests/test_bybit_first_mark_freeze.py:379: AssertionError
FAILED tests/test_bybit_first_mark_freeze.py::test_out_of_window_flow_is_gone_when_the_live_wallet_converts_after_the_first_mark
1 failed in 4.93s
```

GREEN after the fix: `1 passed, 17 deselected in 5.14s`. The same test is RED under N1 on the current code (below), so the tracer is shown RED twice, once on the real pre-fix code and once on the neutered fix. (The line number moved with later plans.)

### Summary table (first RED arm of each neuter's first command)

| id | neuter | first RED arm |
|----|--------|---------------|
| N1 | freeze condition false | `test_out_of_window_flow_is_gone_when_the_live_wallet_converts_after_the_first_mark` |
| N2 | quiet-S append dropped | `test_the_helper_cuts_at_the_first_mark_inclusive[quiet-S-gets-a-zero-record]` |
| N3 | moved-in flow dropped | `test_flow_on_or_after_the_first_mark_is_placed_as_the_apply_places_it[flow-on-S+1-before-read]` |
| N4 | venue condition true for all | `test_other_venues_call_the_combine_unchanged_with_stored_marks[okx]` |
| N5 | live flows rebound to the era's | `test_the_apply_still_gets_the_full_flows_and_instants[key-mode]` |
| N6 | helper call after the shared tail | `test_other_venues_native_never_reach_the_freeze[mt5-key-mode]` |
| N7 | freeze needs `is_key_mode` | `test_key_mode_and_strategy_mode_store_the_same_rows[conversion]` |
| N8 | wallet finite/dust check removed | `test_the_freeze_falls_back_to_the_live_call[wallet-dust]` |
| N9 | empty-era check removed | `test_the_freeze_falls_back_to_the_live_call[no-realized-era]` |
| N10 | record cut at `< S` | `test_the_helper_cuts_at_the_first_mark_inclusive[record-on-S-kept]` |
| N11 | caller's list filtered in place | `test_the_helper_cuts_at_the_first_mark_inclusive[inputs-unmutated]` |
| N12 | info line logs `account_balance` | `test_the_freeze_log_line_carries_counts_and_an_iso_day_only` |
| N13 | `out_of_window_flows` forced to 0 | `test_non_adjacent_pre_window_flow_keeps_out_of_window_flow` |
| N14 | base `nav` not `nav - open_pnl` | `test_pre_mark_rows_ignore_the_live_wallet[key-mode-conversion]` |
| N15 | live `balance_error` to the frozen call | `test_pre_mark_rows_ignore_the_live_wallet[key-mode-live-read-failed]` (after the gate fix; GREEN before it) |
| N16 | `equity` rebound to the era's wallet | `test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day[trailing-live-dust]` |
| N17 | `equity` and `balance_error` rebound | `test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day[trailing-live-read-failed]` |
| N18 | `realized` and `funding` rebound | `test_the_freeze_log_line_carries_counts_and_an_iso_day_only` (completion-line assertion) |
| N19 | fallback WARNING key back to `token=` | `test_the_freeze_log_line_carries_counts_and_an_iso_day_only` (pure-scrub assertion) |

### The verbatim records

Each block: the edit, the exact command, the first `FAILED` line and the summary line of the RED run, the `cp`/`cmp` result, and the GREEN summary line. "rc" is the pytest exit code. `$P300_SCRATCH` stands for the scratchpad path.

#### N1

- Edit: job_worker call site: the freeze condition `if venue == "bybit":` (the block before the combine) -> `if False:`.
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "out_of_window"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_out_of_window_flow_is_gone_when_the_live_wallet_converts_after_the_first_mark
  RED  1 failed, 47 deselected in 5.65s
  GREEN rc=0 1 passed, 47 deselected in 5.10s
  ```
- Command 2: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "pre_mark_rows"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_pre_mark_rows_ignore_the_live_wallet[key-mode-conversion]
  RED  10 failed, 6 passed, 32 deselected in 5.57s
  GREEN rc=0 16 passed, 32 deselected in 5.40s
  ```
- Command 3: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "trails_the_label_day"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day[trailing-live-sound]
  RED  1 failed, 2 passed, 45 deselected in 5.21s
  GREEN rc=0 3 passed, 45 deselected in 5.11s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N2

- Edit: helper: the quiet-S zero-record append, `if not dated_on_s and dated_after:` -> `if False:`.
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "helper_cuts"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_helper_cuts_at_the_first_mark_inclusive[quiet-S-gets-a-zero-record]
  RED  2 failed, 7 passed, 39 deselected in 5.17s
  GREEN rc=0 9 passed, 39 deselected in 5.09s
  ```
- Command 2: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "pre_mark_rows"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_pre_mark_rows_ignore_the_live_wallet[key-mode-quiet-S]
  RED  2 failed, 14 passed, 32 deselected in 5.42s
  GREEN rc=0 16 passed, 32 deselected in 5.45s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N3

- Edit: helper: the moved-in `ExternalFlow` append (the `placed_flow_instants` sum), `if moved_in != 0.0:` -> `if False:`.
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "flow_on"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_flow_on_or_after_the_first_mark_is_placed_as_the_apply_places_it[flow-on-S+1-before-read]
  RED  1 failed, 2 passed, 45 deselected in 5.20s
  GREEN rc=0 3 passed, 45 deselected in 5.20s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N4

- Edit: call site: the venue condition `if venue == "bybit":` -> `if True:` (the freeze runs for every ccxt venue).
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "other_venues"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_other_venues_call_the_combine_unchanged_with_stored_marks[okx]
  RED  4 failed, 5 passed, 39 deselected in 5.73s
  GREEN rc=0 9 passed, 39 deselected in 5.12s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N5

- Edit: call site: after the helper returns an era, `external_flows = _freeze_era.external_flows` (rebind the live flow list to the era's).
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "full_flows"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_apply_still_gets_the_full_flows_and_instants[key-mode]
  RED  2 failed, 46 deselected in 5.27s
  GREEN rc=0 2 passed, 46 deselected in 5.21s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N6

- Edit: one helper call inserted right after the shared-tail `if not _nav_mark_written_early:` block, which every venue passes (a literal `AppliedMark`, empty lists, `dust_floor=0.0`).
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "native_never_reach"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_other_venues_native_never_reach_the_freeze[mt5-key-mode]
  RED  4 failed, 44 deselected in 5.34s
  GREEN rc=0 4 passed, 44 deselected in 5.13s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N7

- Edit: call site: the freeze condition also requires `is_key_mode` (`if venue == "bybit" and is_key_mode:`).
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "same_rows"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_key_mode_and_strategy_mode_store_the_same_rows[conversion]
  RED  2 failed, 46 deselected in 5.28s
  GREEN rc=0 2 passed, 46 deselected in 5.17s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N8

- Edit: helper: the wallet finite-and-dust check, `if not math.isfinite(wallet) or wallet <= dust_floor:` -> `if False:`.
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "falls_back"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_freeze_falls_back_to_the_live_call[wallet-dust]
  RED  3 failed, 1 passed, 44 deselected in 5.22s
  GREEN rc=0 4 passed, 44 deselected in 5.13s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N9

- Edit: helper: the empty-era check, `if not dated_on_or_before:` -> `if False:`.
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "falls_back"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_freeze_falls_back_to_the_live_call[no-realized-era]
  RED  1 failed, 3 passed, 44 deselected in 5.17s
  GREEN rc=0 4 passed, 44 deselected in 5.08s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N10

- Edit: helper: records cut at `< S` instead of `<= S` (`if day > s_day:` -> `if day >= s_day:` in `_seen`).
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "helper_cuts"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_helper_cuts_at_the_first_mark_inclusive[record-on-S-kept]
  RED  5 failed, 4 passed, 39 deselected in 5.22s
  GREEN rc=0 9 passed, 39 deselected in 5.13s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N11

- Edit: helper: filters the caller's `realized` list in place (`realized[:] = kept_realized` before the return) instead of building a new list.
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "helper_cuts"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_helper_cuts_at_the_first_mark_inclusive[inputs-unmutated]
  RED  1 failed, 8 passed, 39 deselected in 5.13s
  GREEN rc=0 9 passed, 39 deselected in 5.17s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N12

- Edit: call site: the freeze info line also logs the era's `account_balance` (one more `wallet=%s` placeholder and one more %-argument).
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "log_line"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_freeze_log_line_carries_counts_and_an_iso_day_only
  RED  1 failed, 47 deselected in 5.19s
  GREEN rc=0 1 passed, 47 deselected in 5.08s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N13

- Edit: `allocator_equity_derive.replay_key_equity`: `out_of_window_flows = 0` forced right after its count (the `) - len(opening_run)` line); backup is `allocator_equity_derive.py.bak`.
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_allocator_equity_inception.py::test_non_adjacent_pre_window_flow_keeps_out_of_window_flow -q -p no:cacheprovider`
  ```
  RED  rc=1  FAILED tests/test_allocator_equity_inception.py::test_non_adjacent_pre_window_flow_keeps_out_of_window_flow
  RED  1 failed in 5.22s
  GREEN rc=0 1 passed in 5.19s
  ```
- Restore: `cp "$P300_SCRATCH/proof/allocator_equity_derive.py.bak" analytics-service/services/allocator_equity_derive.py`, then `cmp "$P300_SCRATCH/proof/allocator_equity_derive.py.bak" analytics-service/services/allocator_equity_derive.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N14

- Edit: helper: anchor on `first_mark.nav` (drop `- float(first_mark.open_pnl)`).
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "pre_mark_rows"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_pre_mark_rows_ignore_the_live_wallet[key-mode-conversion]
  RED  12 failed, 4 passed, 32 deselected in 5.62s
  GREEN rc=0 16 passed, 32 deselected in 5.46s
  ```
- Command 2: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "helper_cuts"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_helper_cuts_at_the_first_mark_inclusive[account-balance-is-the-wallet]
  RED  1 failed, 8 passed, 39 deselected in 5.24s
  GREEN rc=0 9 passed, 39 deselected in 5.10s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N15

- Edit: call site: the frozen call passes the live `balance_error` instead of False (`_combine_balance_error = False` -> `= balance_error`).
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "pre_mark_rows"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_pre_mark_rows_ignore_the_live_wallet[key-mode-live-read-failed]
  RED  2 failed, 14 passed, 32 deselected in 5.48s
  GREEN rc=0 16 passed, 32 deselected in 5.38s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: only the uncommitted gate fix in the test file (committed as `6a6f4508e` straight after; see "Gate fix: N15 did not bite"). The run before the gate fix (GREEN under the neuter, `16 passed, 32 deselected`, rc 0) is described there.

#### N16

- Edit: call site: after the helper returns an era, also `equity = _combine_balance` (the era's wallet), leaving `balance_error` alone.
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "trails_the_label_day"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day[trailing-live-dust]
  RED  1 failed, 2 passed, 45 deselected in 5.28s
  GREEN rc=0 3 passed, 45 deselected in 5.17s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N17

- Edit: call site: after the helper returns an era, also `equity = _combine_balance` and `balance_error = False`.
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "trails_the_label_day"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day[trailing-live-read-failed]
  RED  2 failed, 1 passed, 45 deselected in 10.17s
  GREEN rc=0 3 passed, 45 deselected in 9.87s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N18

- Edit: call site: after the helper returns an era (after its info line), also `realized = _freeze_era.realized` and `funding = _freeze_era.funding`.
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "log_line"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_freeze_log_line_carries_counts_and_an_iso_day_only
  RED  1 failed, 47 deselected in 8.93s
  GREEN rc=0 1 passed, 47 deselected in 7.82s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

#### N19

- Edit: call site: the freeze fallback WARNING's key `(reason=%s ...)` -> `(token=%s ...)` (plan 02's deviation fix reverted).
- Command 1: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "log_line"`
  ```
  RED  rc=1  FAILED tests/test_bybit_first_mark_freeze.py::test_the_freeze_log_line_carries_counts_and_an_iso_day_only
  RED  1 failed, 47 deselected in 5.77s
  GREEN rc=0 1 passed, 47 deselected in 5.17s
  ```
- Command 2: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "falls_back"`
  ```
  RED  rc=0  (no FAILED line)
  RED  4 passed, 44 deselected in 5.10s
  GREEN rc=0 4 passed, 44 deselected in 5.11s
  ```
- Restore: `cp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`, then `cmp "$P300_SCRATCH/proof/job_worker.py.bak" analytics-service/services/job_worker.py`: rc=0, output `''`. `git status --porcelain -- analytics-service` after: `''`.

### Which assertion each RED fired on (first `E` lines, verbatim, for the log and anchor neuters)

- N1 tracer: `AssertionError: ['out_of_window_flow']` / `assert 'out_of_window_flow' not in ['out_of_window_flow']`.
- N1 third command (`[trailing-live-sound]`): the same two lines, naming `out_of_window_flow`, with `[trailing-live-read-failed]` and `[trailing-live-dust]` GREEN (`1 failed, 2 passed`), because the anchor does not depend on the freeze.
- N12: `AssertionError: a freeze line carries float 110158.0` (a synthetic fixture amount).
- N14 (first arm): `AssertionError: 2026-03-03` / `assert -0.002977667493796526 == -0.0029850746...6717 ± 3.0e-15`: the first row moves by exactly the 25 open profit on a 10 050 level (-30/10 075 against -30/10 050).
- N15 (after the gate fix): `assert True is False` in both modes (the recorded call's `balance_error`).
- N18: `AssertionError: completion line reads realized=16 funding=2, the fixture holds realized=20 funding=3`, the completion-line assertion, not the freeze-line assertion N12 trips.
- N19: `AssertionError: derive_broker_dailies: bybit realized era not frozen, the live call runs (token=first_mark_wallet_unusable first_mark_day=2026-03-17)` followed by the scrub diff: the pure-scrub assertion fires in this worker.

### Later arms the plan named, checked in the same RED run

| neuter and command | arm | read |
|--------------------|-----|------|
| N1, command 2 | `test_pre_mark_rows_are_byte_equal_across_live_wallets[key-mode]` | RED |
| N1, command 3 | `[trailing-live-read-failed]`, `[trailing-live-dust]` | GREEN, as predicted |
| N2, command 2 | `[key-mode-quiet-S]` | RED (first arm of that command) |
| N4 | the control `test_other_venues_pre_mark_rows_still_move_with_the_live_wallet[okx]` | RED; `[bybit-no-marks]` GREEN |
| N8 | `[wallet-nonfinite]` and `[wallet-negative]` | RED with `[wallet-dust]` (3 failed, 1 passed) |
| N14, command 2 | `[account-balance-is-the-wallet]` | RED |
| N16 | `[trailing-live-sound]`, `[trailing-live-read-failed]` | GREEN, as plan 04 predicts (`1 failed, 2 passed`) |
| N17 | `[trailing-live-dust]` | RED after `[trailing-live-read-failed]` (`2 failed, 1 passed`) |
| N5 | `[strategy-mode]` | RED with `[key-mode]` (`2 failed`) |

### Gate fix: N15 did not bite (the plan's stop rule)

First run of N15, before any test change, saved as the evidence (`16 passed, 32 deselected`, rc 0, restore `cmp` silent, GREEN `16 passed`): the plan's named arm `test_pre_mark_rows_ignore_the_live_wallet[key-mode-live-read-failed]` stayed GREEN under its own neuter. The cause, measured: a live `balance_error` handed to the combine reaches only `transforms._build_meta`, that is the combine's returned meta (`balance_error` and the `computation_status_hint`), and no reader of that meta field was found on the Bybit path (`computation_status_hint` and `meta.get("balance_error")` do not occur in `job_worker.py`; `balance_error` is also excluded from the guard keys the strategy pre-stamp copies). So no stored row can differ, and the plan's expectation that a row arm names N15 was wrong. Per the plan, the gate was fixed in the test file, not the expectation: `test_pre_mark_rows_ignore_the_live_wallet` now asserts the recorded combine call (one call, in both modes) has `balance_error is False` and `open_unrealized_usd == 0.0`, which are plan 01's decisions 2 and 3. Commit `6a6f4508e`. N15 then ran RED with `[key-mode-live-read-failed]` first (and `[strategy-mode-live-read-failed]`), `2 failed, 14 passed`, and GREEN after the restore (`16 passed`). The whole test file after the change: `48 passed`. The module docstring carries the N15 row.

### Residue check

- `cmp $P300_SCRATCH/proof/job_worker.py.bak analytics-service/services/job_worker.py`: rc 0, silent.
- `cmp $P300_SCRATCH/proof/allocator_equity_derive.py.bak analytics-service/services/allocator_equity_derive.py`: rc 0, silent.
- `git status --porcelain -- analytics-service`: empty (after the N15 gate-fix commit).
- `git diff --quiet 52e8ec177 -- analytics-service/services`: rc 0. The only analytics diff against the start is the +10 lines of the test file.
- Verify command: `.venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py tests/test_allocator_equity_inception.py -q -p no:cacheprovider` gave `102 passed in 6.09s` (48 + 54).

## The replay of id-17-BYBIT-1 (Task 2)

Script `$P300_SCRATCH/freeze_replay.py` (scratchpad only, never tracked), run as `cd analytics-service && .venv/bin/python "$P300_SCRATCH/freeze_replay.py"`, exit 0, last line `OK`. Inputs are the orchestrator's PROD-read extracts: 333 daily P&L records, 333 funding rows, the key's 5 stored flows, its 288 stored daily returns and its 35 stored marks (first mark day S = 2026-10-26, last 2026-11-29). It asserts `services.job_worker.__file__` lies under the worktree. Printed figures are days, counts and percentages only.

| | BEFORE (stored rows, replayed) | AFTER (shipped helper, combine, apply) |
|---|---|---|
| degrade reasons | `['out_of_window_flow']` | `[]` |
| flags | `out_of_window_flows: 1`, `opening_deposit_exempted: 1`, `dropped_day_pnl_days: 3` | `opening_deposit_exempted: 1` |
| first return day | 2026-01-26 | 2026-01-23 |
| rows | 288 stored | 311 published (a row every day from 2026-01-23 to 2026-11-29) |
| flows outside the return window | 2026-01-22 ($10k-$100k) and 2026-01-25 ($100k-$1M); the 01-25 deposit is the opening eve and is exempted, 2026-01-22 is counted | 2026-01-22 only, the opening eve of 2026-01-23, exempted |
| NaN days before S | 3 leading days and 20 interior calendar days have no stored row (23 absent) | 1 (2026-01-22, the account's first day) |
| seam row 2026-10-26 | -82.84 % | -2.71 % |
| max absolute return before S | 98.6 % | 18.8 % (2026-10-23) |
| stored `tiny_base_days` / `dropped_day_pnl` | 3 / 3 | 0 / 0 |
| rows dated after S | | max absolute difference from the stored rows 4.7e-17 (none missing or extra) |

How the after arm is built, and where it is limited:

- `_marks_in_series_unit` gave the marks for all 35 stored marks (not `None`). The helper took the first mark and returned a `_FrozenRealizedEra` (records 278, funding 278, flows 5), not a token. The era's instants are empty: the extract holds day aggregates only and the last flow (2026-09-08) precedes S by seven weeks, so no flow can fall on S or S + 1 (RESEARCH Pattern 2, guard 2).
- The combine took the era's wallet with `balance_error=False`, `open_unrealized_usd=0.0` and `full_history=True`. That verdict is the shipped `_ccxt_full_history_verdict` run on the same inputs at 2026-11-30 00:10Z (the derive that follows the last mark day), printed `True`.
- `apply_marks` took the full flows by day, `roll_basis="returns"`, the dust floor, no instants and no `writer_terminal`.
- `dropped_day_pnl` and `tiny_base_days` follow the key-mode block of the derive: both are empty after the freeze (Bybit has no `_day_pnl_usd`; no tiny-base day is named), against 3 and 3 stored.
- `history_reaches_inception` is derived the way the compose derives it: `venue in FULL_HISTORY_VENUES` (`{deribit, mt5}`), which is `False` for Bybit, and the script prints it and asserts it. The exemption `opening_deposit_exempted: 1` therefore follows from the 254 rule, not from a chosen value.
- The anchor and the realized terminal are the payload's, unchanged: both come from the last mark, which the fix does not touch. The stored payload shows the state the key is in: `marks_trailing_since` 2026-11-30 and `nav_mark_refusal` `uta_wallet_mismatch`.
- `nav_twr.flow_coverage_terminus_day` was not patched (the tests patch it to None); on this inputs it predates the first P&L day either way.
- The extract rows are daily aggregates the researcher built from the venue records; they reproduce the stored before arm exactly, which is the check on them.

Sensitivity: the first mark's wallet scaled together (`nav` and `open_pnl`) by 0.7x, 0.8x, 0.9x and 1.0x gives first return day 2026-01-23 in every case (311 rows each). The after arm takes no live wallet argument at all, which is the time-invariance claim by construction; plan 01's `test_pre_mark_rows_are_byte_equal_across_live_wallets` pins it.

Observation for H-3: the frozen combine's meta still carries `negative_nav_guard: True`, fired by the one NaN day 2026-01-22. That day is the account's first day, whose prior capital is not positive (300-CONTEXT.md records the same base: "its base under the freeze is negative"). The fix removes the 23 absent rows and the blocking reason; it does not clear this flag, so the linked strategy's `data_quality_flags` may still show `negative_nav_guard` after the next derive. This is the measured outcome, not a defect found in the fix, and H-3 reads it.

Stop rule: not triggered. The after arm has no `out_of_window_flow` and first return day 2026-01-23; nothing was tuned.

## Criteria map (ROADMAP Phase 300)

- **SC-1: the counted flow is named.** id-17-BYBIT-1's 2026-01-22 deposit, class $10k-$100k, is dated four days before the stored first return day 2026-01-26. The rule by symbol is `allocator_equity_derive.replay_key_equity`'s `out_of_window_flows` count (`out_of_window_flows = sum(1 for fd in fbd if fd < lo or (fd > hi and fd not in stated)) - len(opening_run)`), which raises `DegradeReason.OUT_OF_WINDOW_FLOW`, a member of `_BLOCKING_REASONS`. The PROD measurement is dated 2026-12-20 (300-CONTEXT.md, by MCP; re-measured in 300-RESEARCH.md). It is reproduced on the real stored values by the before arm: `out_of_window_flow`, `out_of_window_flows: 1`, `opening_deposit_exempted: 1`, 288 rows.
- **SC-2 (pre-merge, local): the after arm.** Through the shipped helper, the real combine and `apply_marks` on the PROD-read inputs, id-17-BYBIT-1 has no `out_of_window_flow` and first return day 2026-01-23. The Overview-copy branch (ROADMAP criterion 2, "the flow predates measurable history") is NOT triggered: the first P&L, funding and deposit days are all 2026-01-22, so the flow lies inside measurable history (RESEARCH fork 4). The post-merge PROD reading is human_needed (H-2).
- **SC-3: criterion 3**, per the next section. The changed rows are named as the cause being fixed. The six-book PROD reading is H-1 and H-2.
- **SC-4: PROOF-01**, the table above (N0 to N19).

## Criterion 3 record (300-CONTEXT.md "Criterion 3 evidence", which supersedes the six-book local replay)

No book is replayed here and no `books/` directory is read.

1. **The MCP census**, as 300-CONTEXT.md states it (phase agent, 2026-12-20, from every `key_inputs` row): the other five books hold OKX, Deribit and MT5 keys, plus two Bybit keys, each disconnected and with no stored mark. Inside id-17 only id-17-BYBIT-1 reaches the freeze. id-17-BYBIT-1 is the only Bybit key with stored NAV marks, and it backs one strategy.
2. **By construction**, by symbol: the freeze runs only under `venue == "bybit"`, in the non-switched ccxt arm of `run_derive_broker_dailies_job` (the block before the single `combine_realized_and_funding` call), on a live derive of a key whose `read_key_marks` is non-empty. No census key outside id-17-BYBIT-1 meets all three conditions, so the other books' compose inputs are unchanged by construction.
3. **The gate behind each class of key**, each with its GREEN line from plan 02's SUMMARY and the neuter that shows it bites:

| key class | gate | GREEN (plan 02 SUMMARY) | neuter that turns it RED |
|-----------|------|-------------------------|--------------------------|
| OKX keys | `test_other_venues_call_the_combine_unchanged_with_stored_marks[okx]` and the control `test_other_venues_pre_mark_rows_still_move_with_the_live_wallet[okx]` | `11 passed, 35 deselected` (`-k "other_venues or full_flows"`) | N4: `[okx]` first, `[binance]`, both controls RED |
| Deribit and MT5 keys | `test_other_venues_native_never_reach_the_freeze[deribit\|mt5-key-mode\|mt5-strategy-mode]` (and `sfox`) | same run | N6: all four arms RED, `[mt5-key-mode]` first |
| the two Bybit keys with no mark | `test_other_venues_call_the_combine_unchanged_with_stored_marks[bybit-no-marks]` | same run | none in the PROOF-01 table: under N4 it stays GREEN (a Bybit key with no mark has nothing to freeze either way). Stated as a limit: this arm is the control that a markless Bybit key is unchanged, and no neuter here targets it |

   In this plan's own runs: under the no-neuter tree the whole file is `48 passed`; N4 and N6 are in the table above.
4. **What changes**, named as the cause being fixed and not collateral: id-17-BYBIT-1's pre-mark rows and its seam row; the same rows of its linked strategy (it reads the same stored series); and that strategy's `data_quality_flags` (plan 02 Record A item 8). Nothing else is rewritten.

## human_needed items for the orchestrator (every PROD read goes through the MCP, marker query first)

- **H-1, BEFORE merge:** read all six books' `equity_curve` rows (`is_trustworthy`, `degrade_reasons`, curve points) and which books hold id-17-BYBIT-1 or its linked strategy. This is the baseline for H-2 and re-reads the plan-time census.
- **H-2, after merge, the Railway deploy, the next nightly derive of the key and its strategy, and the next compose:** re-read the six rows. Pass rule:
  - id-17 no longer carries `out_of_window_flow`; `stale_mark_carry` (Phase 301) and `window_truncated` (not blocking) may remain;
  - id-17-BYBIT-1's first csv day is 2026-01-23 and its 2026-10-26 seam row sits in the replay's band (about -2.7 %);
  - every book that holds neither the key nor its strategy keeps its verdict and reasons, and has identical curve points on every day up to H-1's last day; any other difference is attributed to a named cause or reported.
- **H-3:** the linked strategy's csv rows and `data_quality_flags` changed by the same cause. Expect the pre-mark rows and seam row to move as the key's do; expect `negative_nav_guard` to possibly remain (the day-0 NaN, see above).
- **H-4:** id-17's Overview leaves "rebuilding" if no other blocking reason remains.

## Notes for the orchestrator (recorded, not fixed)

- **Phase 301 dependency.** The anchor widening (stable-only to all-asset; RESEARCH Pattern 1, Pitfalls 2 to 5, gates 1 and 5) is routed there. Once 301 clears `uta_wallet_mismatch`, a stable-only anchor would refuse the mark as `wallet_basis_mismatch`.
- **The composite member.** `_reconstruct_ccxt_member` has the same live-anchor shape and is not changed (plan 02 Record B). One Bybit key has marks, so the blast radius today is one key.
- **Pitfall 7.** Day-0 noise on a small positive base is a latent ccxt class that id-17 does not trigger (its base is negative).
- **Retention.** Bybit's 365-day fetch bound drops the earliest records and the 2026-01-22 deposit together from about 2027-01-22. The freeze fixes the anchor, not the record set; this is the existing retention class, unchanged.
- **P-7.** Marks are untouched and derived rows are rewritten as every night. The CHANGELOG, which is the orchestrator's, names the merge date as the date the rule applies (RESEARCH Open Question 5).
- **The extreme returns.** The after arm's maximum absolute return before S is 18.8 % (2026-10-23), against 98.6 % stored; they share the cause.
- **Criterion 1's plan-time re-measure.** This plan had no PROD access; H-1 lets the orchestrator re-read before merge.
- **Full-suite environment failures.** Plan 02's full-suite reading shows 20 failures identical at the base sha, caused by the shared venv's pins (quantstats 0.0.81 against 0.0.86, ccxt) and an xdist-group probe. They are environment, not this phase, and were not touched here.
- **Plan 01's log-line note.** Plan 02 renamed the freeze fallback WARNING key to `reason=%s`; N19 above is the neuter of that fix, and the log gate also asserts the scrubbed line equals the line.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] The N15 gate did not bite; it asserts the recorded call's arguments now**
- **Found during:** Task 1 (N15)
- **Issue:** the plan named `test_pre_mark_rows_ignore_the_live_wallet[key-mode-live-read-failed]` as the first RED arm of N15, but a live `balance_error` passed to the combine only changes the returned meta, which nothing stores, so every row arm stayed GREEN (`16 passed`).
- **Fix:** the plan's own stop rule: fix the gate in the test file, not the expectation. The same test now asserts the one recorded combine call's `balance_error is False` and `open_unrealized_usd == 0.0`.
- **Files modified:** `analytics-service/tests/test_bybit_first_mark_freeze.py` (+9 lines of assertion and comment, +1 docstring row)
- **Verification:** N15 RED with the named arm first in both modes, GREEN after the restore; the whole file `48 passed`; both production files `cmp`-identical to their backups.
- **Commit:** `6a6f4508e`

Also noted, not deviations: N19 was added to the table because the orchestrator asked for it; N19's second command (`-k falls_back`) is `4 passed` in this single process, as the advisor expected (its three arms are RED only in a worker where `configure_logging()` has run, which plan 02 recorded); the `-k "helper_cuts"`-style selections are the plan's own. Nothing from the replay script or its extracts was committed.

**Total deviations:** 1 auto-fixed (Rule 2).
**Impact:** one more assertion in the existing gate; no production code changed.

## Issues Encountered

- The first N6 attempt asserted at the driver (its `_stored_nav_mark, ... = await _write_nav_mark_for_this_derive()` anchor occurs five times), before any write: the tree was untouched (`cmp` silent) and the anchor was widened to the unique `if not _nav_mark_written_early:` plus its body.
- N15's plan-named arm stayed GREEN; see the gate fix.

## Known Stubs

None.

## Threat Flags

None. No endpoint, schema or file access was added. The SUMMARY carries pseudonyms, ISO days, counts, percentages and amount classes only (T-300-09); the replay script and the JSON extracts stay in the scratchpad, and `git status --porcelain` lists no `.py` or `.json` outside the phase directory (T-300-10); every neuter was restored byte for byte, checked with `cmp`, and never committed (T-300-11); the after arm was reported as measured and never tuned (T-300-12). No package was installed (T-300-SC).

## User Setup Required

None.

## Next Phase Readiness

- The orchestrator holds H-1 to H-4. The verification of this phase should read `human_needed` until H-2 is read on PROD.
- STATE.md and ROADMAP.md were not touched, as instructed.

## Self-Check: PASSED

- `analytics-service/tests/test_bybit_first_mark_freeze.py` exists and carries the N15 assertion; this SUMMARY exists in the phase directory.
- Commit `6a6f4508e` is an ancestor of HEAD; `git rev-list --count 52e8ec177..HEAD` was 1 before this SUMMARY's commit.
- `cmp` of both production files against their byte backups is silent (rc 0); `git status --porcelain -- analytics-service` printed nothing; `git diff --quiet 52e8ec177 -- analytics-service/services` exits 0.
- `git status --porcelain` lists nothing outside this SUMMARY; STATE.md and ROADMAP.md are untouched.

---
*Phase: 300-outofwindow-a-book-s-out-of-window-flow-untrustworthy-verdic*
*Completed: 2026-12-20*

## Addendum: PROOF-01 N20 (code-review round 1 HR-01 fix, commit 4a585560e)

Recorded by the phase agent from the fixer round, verbatim.

- Backup: `cp services/job_worker.py <scratchpad>/job_worker.py.hr01.bak`
- Neuter: the condition in `_realized_era_frozen_at_first_mark` reverted to `if not dated_on_s and dated_after:`
- Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "flows_only or flows-only"`
- RED:
  ```
  E           AttributeError: 'str' object has no attribute 'date'   (4 times, the derive arms)
  FAILED tests/test_bybit_first_mark_freeze.py::test_a_flows_only_era_with_a_flow_counted_on_s_still_freezes[key-mode-flow-dated-S]
  FAILED tests/test_bybit_first_mark_freeze.py::test_a_flows_only_era_with_a_flow_counted_on_s_still_freezes[key-mode-flow-on-S+1-before-read]
  FAILED tests/test_bybit_first_mark_freeze.py::test_a_flows_only_era_with_a_flow_counted_on_s_still_freezes[strategy-mode-flow-dated-S]
  FAILED tests/test_bybit_first_mark_freeze.py::test_a_flows_only_era_with_a_flow_counted_on_s_still_freezes[strategy-mode-flow-on-S+1-before-read]
  FAILED tests/test_bybit_first_mark_freeze.py::test_the_helper_cuts_at_the_first_mark_inclusive[flows-only-flow-on-S-gets-a-zero-record]
  5 failed, 48 deselected in 6.48s
  ```
- Restore: `cp` back from the backup; `cmp` against it printed nothing.
- GREEN: `5 passed, 48 deselected in 6.20s`
- Independently re-run by the round-2 reviewer and by the verifier on scratchpad copies: `5 failed, 48 passed` under the neuter, the HR-01 arms named.
