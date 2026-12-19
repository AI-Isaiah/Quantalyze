---
phase: 272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account
plan: 03
subsystem: analytics-service
tags: [okx, data-quality-flags, sync-flags, derive, csv-rebuild, proof-01]
requires: []
provides:
  - OKX_SYNC_FLAG_KEYS and the two-tuple carry in services/binance_sync_flags.py
  - the venue-scoped `keys` keyword on clear_absent_binance_sync_flags
  - _okx_read, okx_flags_cleared and the OKX clear branch in run_sync_trades_job
  - DataQualityFlags.okx_fills_reach_clamped
affects: [272-05]
tech-stack:
  added: []
  patterns: ["separate allowlist tuple per venue", "venue-scoped clear through a keys keyword"]
key-files:
  created: []
  modified:
    - analytics-service/services/binance_sync_flags.py
    - analytics-service/services/analytics_runner.py
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_binance_sync_flags.py
    - analytics-service/tests/test_derive_broker_dailies_dualmode.py
    - analytics-service/tests/test_csv_analytics_runner.py
    - analytics-service/tests/test_binancefills_cursor.py
key-decisions:
  - "OKX key in its own OKX_SYNC_FLAG_KEYS tuple, never a tenth Binance key; the nine-key pins are untouched"
  - "Function names carry_binance_sync_flags and read_binance_sync_flags kept; the carry iterates both tuples and so serves all six wholesale writers without touching a call site"
  - "The clear is venue-scoped through a keyword-only `keys` defaulting to the Binance allowlist; _okx_read is its own boolean"
requirements-completed: [TODO-03]
status: complete
duration: about 70 minutes
completed: 2026-12-10
commits: 3
plan_head_before: a24d461a734dd4bf29033a2e54053c60d675bebb
plan_head_after: 706b03cc1724caed725d407797145214daa03ef2
actuals:
  tokens: 7500
  tasks: 3
  commits: 3
---

# Phase 272 Plan 03: carry and clear okx_fills_reach_clamped Summary

`okx_fills_reach_clamped` now survives the chained derive prestamp, the derive's failed stamp, the CSV rebuild and the runner's three failure writers, as the constant True only, and the next clean OKX fills read clears it without ever touching a Binance key (and the reverse).

## What was built

- `services/binance_sync_flags.py`: `OKX_SYNC_FLAG_KEYS = ("okx_fills_reach_clamped",)`; `_valid` treats it as True-only; `carry_binance_sync_flags` iterates the Binance tuple then the OKX tuple; `clear_absent_binance_sync_flags(existing, fresh, *, keys=BINANCE_SYNC_FLAG_KEYS)`; docstring updated (ten keys, `sync_truncated_okx` and `sync_truncated_okx_pages` never carried).
- `services/analytics_runner.py`: `DataQualityFlags.okx_fills_reach_clamped: bool`; the CSV rebuild's carry comment names the key. The carry loop and the three failure writers needed no edit.
- `services/job_worker.py` (minimal local hunks): import, `_okx_read = False` beside `_binance_read`, set in the OKX branch, reset in the orphan branch, the OKX clear twin after the Binance block, and `elif binance_flags_cleared or okx_flags_cleared:`.
- Tests: `TestStrategyModeOkxSyncFlagCarry` (prestamp, failed stamp, not-a-guard-key), `test_the_csv_rebuild_carries_the_okx_flag`, five OKX allowlist arms plus the `keys` unit arm in `test_binance_sync_flags.py`, and `TestOkxSyncFlagClearing` (five arms) in `test_binancefills_cursor.py`.

## Commits

- f102dd316 feat(272-03): carry okx_fills_reach_clamped through the derive prestamp and the CSV rebuild
- 269e51b37 test(272-03): pin the OKX sync flag's shape, failure-writer carry and non-warning status
- 706b03cc1 feat(272-03): the next clean OKX read clears okx_fills_reach_clamped, venue-scoped

## PROOF-01 transcripts

Backups of the edited file went to the session scratchpad with `cp`; each neuter was restored with `cp` and `cmp` printed nothing (exit 0) before the GREEN re-run. No git checkout, restore or stash was used.

### F-R1 (unmodified services, new arms only)

Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_derive_broker_dailies_dualmode.py tests/test_csv_analytics_runner.py -q -p no:cacheprovider -k okx`

```
FAILED tests/test_derive_broker_dailies_dualmode.py::TestStrategyModeOkxSyncFlagCarry::test_the_okx_flag_survives_the_prestamp   (KeyError: 'okx_fills_reach_clamped')
FAILED tests/test_derive_broker_dailies_dualmode.py::TestStrategyModeOkxSyncFlagCarry::test_the_derive_failed_stamp_still_carries_it   (AssertionError: assert {'csv_source': True} == {'csv_source'...lamped': True})
FAILED tests/test_derive_broker_dailies_dualmode.py::TestStrategyModeOkxSyncFlagCarry::test_okx_key_is_not_a_guard_key   (ImportError: cannot import name 'OKX_SYNC_FLAG_KEYS' from 'services.binance_sync_flags')
FAILED tests/test_csv_analytics_runner.py::test_the_csv_rebuild_carries_the_okx_flag   (AssertionError: the OKX clamp flag must survive the wholesale rebuild ... got {'csv_source': True, 'cumulative_method': 'geometric', 'insufficient_window': True})
4 failed, 10 passed, 219 deselected, 5 warnings in 5.26s
```

(An earlier red run failed for the wrong reason, `RuntimeError: OKX private_get_account_bills returned non-dict response`, because an OKX key row makes the derive read OKX funding and drain the transfer-bill side channel. `_okx_derive_side_channels()` patches both to empty; the arms then failed on the missing flag as shown.)

### F-R2 (unmodified services, new clearing arms)

Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_binancefills_cursor.py tests/test_binance_sync_flags.py -q -p no:cacheprovider`

```
FAILED tests/test_binancefills_cursor.py::TestOkxSyncFlagClearing::test_a_clean_okx_read_clears_the_flag   (assert 'okx_fills_reach_clamped' not in {'okx_fills_reach_clamped': True})
FAILED tests/test_binancefills_cursor.py::TestOkxSyncFlagClearing::test_a_binance_key_never_clears_via_the_okx_gate
FAILED tests/test_binance_sync_flags.py::test_clear_with_okx_keys_pops_only_the_okx_key   (TypeError: clear_absent_binance_sync_flags() got an unexpected keyword argument 'keys')
3 failed, 204 passed in 5.58s
```

### F-N1 (services/binance_sync_flags.py: carry iterates the Binance tuple only)

Neuter edit: `for key in (*BINANCE_SYNC_FLAG_KEYS, *OKX_SYNC_FLAG_KEYS)` -> `for key in BINANCE_SYNC_FLAG_KEYS`.
Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_binance_sync_flags.py tests/test_derive_broker_dailies_dualmode.py tests/test_csv_analytics_runner.py -q -p no:cacheprovider`

```
RED:
FAILED tests/test_binance_sync_flags.py::test_okx_flag_is_carried_with_its_shape
FAILED tests/test_binance_sync_flags.py::test_the_guarded_read_carries_the_okx_flag
FAILED tests/test_derive_broker_dailies_dualmode.py::TestStrategyModeOkxSyncFlagCarry::test_the_okx_flag_survives_the_prestamp
FAILED tests/test_derive_broker_dailies_dualmode.py::TestStrategyModeOkxSyncFlagCarry::test_the_derive_failed_stamp_still_carries_it
FAILED tests/test_csv_analytics_runner.py::test_the_csv_rebuild_carries_the_okx_flag
5 failed, 357 passed, 77 warnings in 9.79s
cmp exit 0
GREEN: 362 passed, 77 warnings in 9.63s
```

### F-N2 (services/binance_sync_flags.py: `_valid` accepts any truthy OKX value)

Neuter edit: before the `_TRUE_KEYS` branch of `_valid`, `if key in _OKX_TRUE_KEYS: return bool(value)`.
Same command as F-N1.

```
RED:
FAILED tests/test_binance_sync_flags.py::test_okx_flag_only_true_is_carried[1]
FAILED tests/test_binance_sync_flags.py::test_okx_flag_only_true_is_carried[x]
FAILED tests/test_binance_sync_flags.py::test_okx_flag_only_true_is_carried[bad4]
3 failed, 359 passed, 77 warnings in 9.97s
cmp exit 0
GREEN: 362 passed, 77 warnings in 9.61s
```

### F-N3 to F-N6 (services/job_worker.py)

Command for all four: `cd analytics-service && .venv/bin/python -m pytest tests/test_binancefills_cursor.py tests/test_binance_sync_flags.py -q -p no:cacheprovider`. The edits were applied by a scratch script and each one restored with `cp` from the byte backup, `cmp` exit 0 each time.

- F-N3, delete the OKX clear block (`okx_flags_cleared = clear_absent_binance_sync_flags(..., keys=OKX_SYNC_FLAG_KEYS)` -> `okx_flags_cleared = False`):
  `FAILED ...TestOkxSyncFlagClearing::test_a_clean_okx_read_clears_the_flag`, `FAILED ...::test_a_binance_key_never_clears_via_the_okx_gate`, `2 failed, 205 passed in 5.63s`.
- F-N4, pass `keys=(*BINANCE_SYNC_FLAG_KEYS, *OKX_SYNC_FLAG_KEYS)` in the OKX block:
  `FAILED ...TestBinanceSyncFlagClearing::test_an_okx_sync_keeps_the_binance_keys`, `FAILED ...TestOkxSyncFlagClearing::test_a_binance_key_never_clears_via_the_okx_gate`, `2 failed, 205 passed in 5.54s`.
- F-N5, pass the same union as `keys` in the Binance block:
  `FAILED ...TestOkxSyncFlagClearing::test_a_binance_sync_keeps_the_okx_flag`, `1 failed, 206 passed in 5.65s`.
- F-N6, `elif binance_flags_cleared or okx_flags_cleared:` -> `elif binance_flags_cleared:`:
  `FAILED ...TestOkxSyncFlagClearing::test_a_clean_okx_read_clears_the_flag`, `FAILED ...::test_a_binance_key_never_clears_via_the_okx_gate`, `2 failed, 205 passed in 5.55s`.
- GREEN after all four restores (`cmp` exit 0 each): `207 passed in 5.41s`.

## Test and type results

- `pytest tests/test_binancefills_cursor.py tests/test_binance_sync_flags.py tests/test_okxtrades_cursor.py tests/test_nullanchor_bound.py tests/test_okx_archive_fills_chain.py tests/test_derive_broker_dailies_dualmode.py tests/test_csv_analytics_runner.py`: `591 passed, 77 warnings in 10.52s`. `tests/test_stamp_io_exhaustive.py` (it imports the module): `112 passed`.
- CI's strict mypy (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 151 source files`.
- The same strict flags over the named test files are NOT clean at HEAD for reasons that predate this plan (CI does not type-check tests): the four named files report 95 errors in 3 files when checked together (measured before the final commit), and `tests/test_binancefills_cursor.py` alone reports two (`raw_error` arg-type, `no-any-return`), all on lines this plan did not write. `tests/test_binance_sync_flags.py` is clean. Every line this plan added to those files is mypy-clean (the new class's `dict` return type was annotated `dict[str, Any]` for that reason).

## Deviations from Plan

1. **[Rule 3 - blocking] OKX derive driver needs two side-channel patches.** The plan said to copy the Binance `_derive` driver with an OKX key row. An OKX row makes the derive call `fetch_funding_okx` and `get_and_clear_last_okx_transfer_read`, which the Binance driver never reaches (first red run died on `RuntimeError: OKX private_get_account_bills returned non-dict response`). Added `_okx_derive_side_channels()` (both answer empty). Commit f102dd316.
2. **Task ordering inside the carry.** The failed-stamp arm and the guard-key arm of `TestStrategyModeOkxSyncFlagCarry` landed in the Task 1 commit (same class, same file as the prestamp arm) instead of Task 2. Task 2's commit carries the allowlist-file arms and the NEUTER header extension. No behaviour difference.
3. **Strict mypy over the named test files** is not clean at HEAD (see above); recorded rather than fixed, per the scope boundary.

Otherwise: plan executed as written. No auth gates. No stubs. No new endpoints, so no threat flags. Threat register: T-272-07 mitigated (True-only carry, F-N2), T-272-08 mitigated (venue-scoped clear, F-N3 to F-N6).

## CHANGELOG theme for the orchestrator's ship entry

`### Fixed`: `okx_fills_reach_clamped` now survives the derive prestamp, the derive's failed stamp and the CSV rebuild, and is cleared by the next clean OKX fills read; neither venue's read clears the other venue's sync keys. `### Tests`: the OKX carry and clear arms and their PROOF-01 neuters. TODO-03 (the carry half) is the closed item; the clamp WARNING is plan 05.

## Self-Check: PASSED

- Created and modified files exist; all three commits are ancestors of HEAD (`git log` shows f102dd316, 269e51b37, 706b03cc1).
- `grep -a -c` acceptance counts: `_okx_read` in job_worker.py 5 (>=4), `keys=OKX_SYNC_FLAG_KEYS` 1, `okx_flags_cleared` 3 (>=2), `okx_fills_reach_clamped` in test_binancefills_cursor.py 8 (>=3).
- `test_the_fixture_names_exactly_the_nine_allowlisted_keys`, `test_the_allowlist_equals_the_set_of_binance_keys_the_producers_write` and `test_an_okx_sync_keeps_the_binance_keys` were not edited.
- STATE.md and ROADMAP.md untouched.
