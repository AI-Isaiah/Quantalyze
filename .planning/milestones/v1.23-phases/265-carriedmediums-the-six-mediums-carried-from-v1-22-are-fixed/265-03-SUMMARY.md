---
phase: 265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed
plan: 03
subsystem: analytics-service
tags: [sync_trades, data_quality_flags, logging, silent-failure]
requires:
  - 265-02
provides:
  - "run_sync_trades_job's data_quality_flags write failure logs at ERROR with key names and the exception class only"
  - "_make_supabase(flag_write_error=...) harness parameter, reused by plan 04"
affects:
  - 265-04
tech-stack:
  added: []
  patterns: ["log reads only names bound on every path to the write (existing_flags, owned_before), never the post-merge owned snapshot"]
key-files:
  created: []
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_sync_trades_store_truth.py
key-decisions:
  - "Written and cleared owned keys are derived inside the except arm from existing_flags and owned_before, because the post-merge owned snapshot is bound only when the ccxt daily read ran (an MT5 run would raise NameError out of the arm)"
  - "Exception class name only; no exception text and no exc_info, since a PostgREST error can carry column or row text"
status: complete
commits: 1
plan_head_before: 596ab4a06add927206fac14d74f2e05f5c62c784
plan_head_after: 5a1c888826ce2f44d7458e78ef1fd02acc067daf
verified_at_sha: 5a1c888826ce2f44d7458e78ef1fd02acc067daf
drift_subjects:
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_sync_trades_store_truth.py
metrics:
  completed: 2026-12-06
actuals:
  tokens: 9000
  tasks: 2
  commits: 1
---

# Phase 265 Plan 03: Flag write failure log Summary

A failed `data_quality_flags` upsert in `run_sync_trades_job` now logs at ERROR, naming `phase1_read_refused`, `phase1_failed` and the sync-owned `daily_pnl_*` keys written and cleared, with the exception class only and the job outcome unchanged. Closes `[251-FLAG-WRITE-FAILURE-LOG]` in code (the TODOS.md entry is deleted by the ship, not here).

## What changed

- `analytics-service/services/job_worker.py`: the `except Exception as flag_exc` arm around `await db_execute(_stamp_phase2_flags)` is one `logger.error(...)`. Message: `failed to write data_quality_flags for strategy <id> (<ExcClass>): phase1_read_refused=%s phase1_failed=%s owned_written=%s owned_cleared=%s; the stored flags stay as they were until the next sync re-derives them`. `owned_written` = sorted owned keys of `existing_flags`; `owned_cleared` = sorted keys of `owned_before` absent from `existing_flags`. No `exc_info`, no exception text, no re-raise; `# noqa: BLE001` kept.
- `analytics-service/tests/test_sync_trades_store_truth.py`: `flag_write_error` parameter on `_make_supabase` (raised at the top of `_FakeAnalytics.upsert`'s `_execute`, before anything is recorded or stored), and two handler tests in `TestFlagWrite` driving the REAL handler:
  - `test_failed_flag_write_logs_the_lost_keys_at_error` (refused ccxt run)
  - `test_failed_flag_write_on_mt5_run_logs_without_the_daily_read` (MT5, daily read not run)
  Both plant a sentinel string in the raised exception and assert it appears in no record at any level, assert `exc_info is None`, and assert DONE with zero recorded upserts.

## PROOF-01 evidence (verbatim)

Neutered arm (old WARNING arm text restored in place; fixed file backed up first), both new tests RED:

```
_______ TestFlagWrite.test_failed_flag_write_logs_the_lost_keys_at_error _______
E       AssertionError: ['sync_trades: daily P&L read for strategy strat-251-store was refused (daily_pnl_fetch_error) - nothing was stored an...ore: SENTINEL-pgrst-detail-9f3a', 'sync_trades: enqueued follow-on derive_broker_dailies for strategy strat-251-store']
WARNING  quantalyze.analytics.job_worker:job_worker.py:3583 sync_trades: failed to stamp data_quality_flags phase2_* for strategy strat-251-store: SENTINEL-pgrst-detail-9f3a
_ TestFlagWrite.test_failed_flag_write_on_mt5_run_logs_without_the_daily_read __
E       AssertionError: ["aclose_exchange: mt5 client.close() failed (AttributeError): 'Mt5Session' object has no attribute 'client'", 'sync_t...ore: SENTINEL-pgrst-detail-77c1', 'sync_trades: enqueued follow-on derive_broker_dailies for strategy strat-251-store']
WARNING  quantalyze.analytics.job_worker:job_worker.py:3583 sync_trades: failed to stamp data_quality_flags phase2_* for strategy strat-251-store: SENTINEL-pgrst-detail-77c1
```

Restore from byte backup and compare:

```
cmp exit 0
```

GREEN on the restored fix:

```
2 passed, 37 deselected in 6.41s
```

Guard mutation (the arm reading the post-merge owned snapshot instead of `owned_before`): the refused-run test goes RED on its `owned_cleared=['daily_pnl_truncated_okx']` assertion (the snapshot is post-merge, so cleared reads `[]`); restored, `cmp exit 0`.

## Gates

- `python3 -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` -> `Success: no issues found in 150 source files`
- Acceptance greps: AST count of the new `logger.error` = 1 (HEAD 0); `grep -a -c owned_after job_worker.py` = 2 (unchanged); `grep -a -c flag_write_error` in the test file = 5.
- Whole analytics pytest, run from `analytics-service/`: `19 failed, 18380 passed, 104 skipped, 2 xfailed`. All 19 failures are environmental and unrelated to this plan (files this plan did not touch):
  - 17 in `tests/test_metrics.py` and `tests/test_qstats_gate.py`: the local interpreter has quantstats 0.0.81 installed while the repo pins 0.0.86 (`test_rank05_quantstats_pin_is_still_0_0_86` fails on the same cause, and the live-parity tests compare against the installed version).
  - 1 `tests/test_xdist_group_is_real.py`: the local env lacks pytest-xdist (`unrecognized arguments: -n --dist`).
  - These were not verified red-on-HEAD in a clean env; the cause is the local package set. CI's `python` job installs the pinned requirements. All 38 tests in `test_sync_trades_store_truth.py` pass.

## Deviations from Plan

- **One commit instead of two.** Task 2 adds only a second test to the file Task 1 already edited and changes no production code, so both tasks landed in one commit (`5a1c88882`) rather than splitting one test file by hunk. Task 2's PROOF-01 and full gates were run on the final tree.
- **Comment wording (Rule 1, own mess).** The first draft's explanatory comment named the unbound variable, which moved `grep -c owned_after` from 2 to 3 and would have tripped the plan's guard acceptance. Reworded to "post-merge owned snapshot"; count back to 2.
- The MT5 arrangement from the plan reached the upsert on the first try (stored `phase2_fill_ingestion_failed` True triggers the recovery arm), so no stored-flags adjustment was needed.

## Known Stubs

None.

## Threat Flags

None. T-265-06 (named operator-log reason for a lost write) and T-265-07 (no exception text; sentinel asserted absent from every record) are mitigated and tested.

## Open

- Local env drift (quantstats 0.0.81, no pytest-xdist) makes a local full-suite run show 19 unrelated failures; CI is the authority for those.

## Self-Check: PASSED

- `analytics-service/services/job_worker.py` and `analytics-service/tests/test_sync_trades_store_truth.py`: FOUND, committed in `5a1c88882` (ancestor of HEAD).
