---
phase: 269-recompute-a-recompute-that-fails-halfway-or-races-a-classifi
plan: 03
subsystem: analytics-service
tags: [debt-10, refresh-snapshot, derive-broker-dailies, job-worker]
requires:
  - phase: 269 plan 01
    provides: "public.capture_refresh_snapshot(p_strategy_id uuid, p_chain_job_id uuid) RETURNS text ('captured' | 'kept'); mocked here, pinned against the migration by plan 06"
provides:
  - "CAPTURE_REFRESH_SNAPSHOT_RPC, RESTORE_REFRESH_SNAPSHOT_RPC, REFRESH_SNAPSHOT_JOB_ID_KEY, RefreshSnapshotCaptureUnavailable in services/job_worker.py"
  - "hop-1 capture before the first write to the snapshotted set, and the refresh_snapshot_job_id chain-edge key"
affects: [269-04, 269-05, 269-06]
key-files:
  created:
    - analytics-service/tests/test_refresh_snapshot_capture.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_derive_broker_dailies_dualmode.py
    - analytics-service/tests/test_ledger_refresh_reuse_collision.py
decisions:
  - "Capture gate is _refresh_publish_status in STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES (non-None only in strategy mode under the single-key marker); no separate marker predicate."
  - "A failed or unconfirmed capture raises RefreshSnapshotCaptureUnavailable (HandlerIOUnavailable, TRANSIENT); a programming error propagates as itself."
  - "No ctx.exchange close before the raise: the crawl's own finally has already closed it at the capture site."
metrics:
  tasks: 2
  completed: 2026-12-10
status: complete
actuals:
  tokens: 14000
  tasks: 2
  commits: 2
plan_head_before: b1d96285a3d4ddf491bbd9545df2c8bbac831712
plan_head_after: f0c90d88fd558346896e693e0b4dcc8eba5b0b12
---

# Phase 269 Plan 03: Hop-1 snapshot capture Summary

On a marked ledger refresh over a published strategy, hop 1 now calls `capture_refresh_snapshot` with its own job id as the chain id immediately before its first write to the snapshotted set, fails TRANSIENT if the capture is not confirmed, and hands hop 2 the chain id on the chain edge beside `publish_status`.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 (tracer) | a394dc29e | feat(269-03): snapshot a published strategy at hop-1 entry and hand hop 2 the chain id |
| 2 | f0c90d88f | test(269-03): pin the capture failure modes, the retry and the ungated paths |

## What was built

- `services/job_worker.py`: three contract constants under one Phase 269 / DEBT-10 comment block (names both residuals of the founder ruling, below); `RefreshSnapshotCaptureUnavailable(HandlerIOUnavailable)`; the capture block immediately before the `_read_last_success_row` read; the chain-edge key inside the existing terminal-success block of `_enqueue_csv_analytics`; a dated Phase 269 note under the SFH-R3-04 paragraph (hop-1 exhaustion is not covered by the restore; routed to the founder).
- `tests/test_refresh_snapshot_capture.py`: 20 test cases (12 test functions plus parametrisations, 6 classes, each carrying a "Neuter to redden" line).
- Harness: `_build_ctx` (dual-mode suite) and the reuse-collision fake RPC answer `'captured'` to the capture RPC.

## Residuals of the founder ruling (2026-12-09), as the ruling words them

1. A hop-2 job that ends `failed_final` through reclaim exhaustion never runs its handler, so nothing restores it.
2. Hop 1's key-level writes (`csv_daily_returns`, `allocator_equity_derived`, the `api_keys` unit stamp, MT5 clock readings) are not snapshotted.

Plus, routed to the founder (not part of the ruling): hop-1 exhaustion (every retry failing at the chain edge) is a hop-1 failure and is not covered by the restore.

## Test files changed besides the two named

- `analytics-service/tests/test_ledger_refresh_reuse_collision.py`: its fake RPC answered `None` to every unknown RPC name, so a marked, published derive failed at the new capture (`TestMirrorDirection::test_the_lost_protection_is_logged_and_not_laundered`). Taught the same one-line `'captured'` answer as `_build_ctx`. No other test fake in the family needed it.

## PROOF-01

Backup: `job_worker.py` copied to the session scratchpad before N2 (`cp`), restored with `cp` and checked with `cmp` after each neuter; no `git checkout`, `restore` or `stash` was used.

### N1: tracer RED on pre-fix code

Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_capture.py -x -q`

Step A, on the unmodified worker: collection error, `ImportError: cannot import name 'CAPTURE_REFRESH_SNAPSHOT_RPC' from 'services.job_worker'` (the contract names did not exist yet).

Step B, with only the names, the exception class and the harness answer added (no capture call, no chain-edge key), first failing assertion:

```
E       assert [] == [{'p_strategy...d2b3c4d5e6f'}]
E         Right contains one more item: {'p_strategy_id': 'strat-snapshot-capture', 'p_chain_job_id': '6f1c2f0e-7d3a-4c55-9a56-1d2b3c4d5e6f'}
FAILED tests/test_refresh_snapshot_capture.py::TestHop1CapturesBeforeItsFirstSnapshottedWrite::test_capture_precedes_every_snapshotted_write[complete]
1 failed, 4 warnings
```

GREEN after the capture and the chain-edge key: `4 passed` (tracer file at the time), later `20 passed`.

### N2: capture call deleted (gate `... and False`, chain id stays None)

RED: `17 failed, 3 passed` in `tests/test_refresh_snapshot_capture.py`; first named test `TestHop1CapturesBeforeItsFirstSnapshottedWrite::test_capture_precedes_every_snapshotted_write[complete]` with `E       assert [] == [{'p_strategy...d2b3c4d5e6f'}]` and `E       AssertionError: assert 0 == 1` (retracted-marker arm). Restore: `cp` back, `cmp` printed nothing (`cmp=0`). GREEN: `20 passed`.

### N3: confirmed-pair check dropped (`if _snapshot_answer not in ("captured", "kept"):` replaced by `if False:`)

RED: `6 failed, 14 passed`; all six are `TestAnUnconfirmedCaptureFailsHop1BeforeAnySnapshottedWrite::test_unexpected_answer_raises_and_writes_nothing[...]` (answers `1`, `None`, `""`, `"CAPTURED"`, `True`, `["captured"]`), each `E   Failed: DID NOT RAISE RefreshSnapshotCaptureUnavailable`. Restore: `cp` back, `cmp=0`. GREEN: `20 passed`.

### N4: chain id forwarded outside the terminal-success block (`_metadata_out[REFRESH_SNAPSHOT_JOB_ID_KEY] = job.get("id")` before the publish-state check)

RED: `1 failed, 19 passed`: `FAILED tests/test_refresh_snapshot_capture.py::TestOrdinaryDerivesMakeNoCapture::test_marked_derive_over_an_unpublished_row_makes_no_capture` with `E   AssertionError: a chain id rode out for an unpublished row. metadata={'source': 'ledger-refresh', 'chained_from': 'derive_broker_dailies', 'refresh_snapshot_job_id': '6f1c2f0e-7d3a-4c55-9a56-1d2b3c4d5e6f'}`. Restore: `cp` back, `cmp=0`. GREEN: `20 passed`.

### N5: programming-error arm dropped (`if False and isinstance(_capture_exc, _READ_PROGRAMMING_ERRORS):`)

RED: `1 failed, 19 passed`: `FAILED tests/test_refresh_snapshot_capture.py::TestAnUnconfirmedCaptureFailsHop1BeforeAnySnapshottedWrite::test_a_programming_error_propagates_as_itself` with `E   services.job_worker.RefreshSnapshotCaptureUnavailable: derive_broker_dailies: the pre-refresh snapshot capture failed for a marked refresh, so the job stopped before writing anything (TypeError: boom)`. Restore: `cp` back, `cmp=0`. GREEN: `20 passed`. After N5, `git status` showed `job_worker.py` unmodified against the commit.

## Verification

- `tests/test_refresh_snapshot_capture.py` plus the 12-file derive and ledger-refresh family (including the JOB-01 census file `test_computing_started_at_stamp.py` and the JOB-07 gate `test_job07_reaper_off_worker_loop.py`): `384 passed`.
- mypy strict as CI runs it (mypy 2.4.0, Python 3.12): `Success: no issues found in 151 source files`.
- Full suite `pytest -n auto -q` from `analytics-service/`: `18 failed, 18632 passed, 104 skipped, 2 xfailed`. All 18 failures are in `tests/test_metrics.py` (17) and `tests/test_qstats_gate.py` (1), none touch `job_worker`. Cause is environmental: the shared venv carries `quantstats` 0.0.81 while the repo pins 0.0.86 (`test_rank05_quantstats_pin_is_still_0_0_86`: `AssertionError: quantstats pin moved to 0.0.81 ... assert '0.0.81' == '0.0.86'`). Not caused by this plan and not fixed here (CI installs the pinned version).

## Deviations from Plan

### Auto-fixed

**1. [Rule 3 - Blocking] reuse-collision fake RPC answered None to the capture**
- Found during: Task 2 family run
- Fix: one-line `'captured'` answer in `test_ledger_refresh_reuse_collision.py`, same as `_build_ctx`.
- Commit: f0c90d88f

**2. N1 recorded in two steps.** The plan's "first failing assertion on the unmodified worker" is an ImportError at collection because the test imports the new contract names, so the assertion-level RED was recorded with the names added and the capture not (step B above).

No other deviations. The key-mode test asserts no capture call and no chain id on any enqueue (key mode chains to `derive_allocator_equity`, not to a marked hop 2).

## Known Stubs

None.

## Threat Flags

None. The only new call is a bound-parameter service-role RPC named in the plan's threat model.

## Notes for plans 04 to 06

- Plan 04 reads `REFRESH_SNAPSHOT_JOB_ID_KEY` from hop-2 job metadata and uses `RESTORE_REFRESH_SNAPSHOT_RPC`.
- T-269-18 stands: until plan 01's migration applies, hop 1 over a published strategy fails TRANSIENT on the missing function and retries.
- CHANGELOG themes for the ship: a protected refresh snapshots hop 1's outputs before writing them (`### Added`); the capture tests (`### Tests`).

## Self-Check: PASSED

- `analytics-service/tests/test_refresh_snapshot_capture.py`: present.
- Commits a394dc29e and f0c90d88f are ancestors of HEAD.
