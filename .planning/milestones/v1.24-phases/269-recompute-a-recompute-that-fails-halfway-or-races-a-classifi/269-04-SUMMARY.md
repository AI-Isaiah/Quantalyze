---
phase: 269-recompute-a-recompute-that-fails-halfway-or-races-a-classifi
plan: 04
subsystem: analytics-service
tags: [debt-10, refresh-snapshot, restore, job-worker, main-worker]
requires:
  - phase: 269 plan 01
    provides: "public.restore_refresh_snapshot(p_strategy_id uuid, p_chain_job_id uuid) RETURNS text ('restored' | 'no_snapshot'); mocked here, pinned against the migration by plan 06"
  - phase: 269 plan 03
    provides: "RESTORE_REFRESH_SNAPSHOT_RPC, REFRESH_SNAPSHOT_JOB_ID_KEY and the chain-edge key refresh_snapshot_job_id"
provides:
  - "DispatchResult.after_final_failure, _protected_refresh_chain_id, _hop2_failure_is_final, _restore_hop1_writes in services/job_worker.py"
  - "main_worker's FAILED branch awaiting the hook only after the failed mark landed, contained in its own try/except"
affects: [269-05, 269-06]
key-files:
  created:
    - analytics-service/tests/test_refresh_snapshot_restore.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/main_worker.py
    - analytics-service/services/analytics_runner.py
    - analytics-service/tests/test_main_worker.py
decisions:
  - "The restore is NOT placed in the runner's six arms. dispatch attaches a hook on the queue's own finality rule (permanent, or attempts >= max_attempts) and main_worker runs it only after mark_compute_job_failed landed."
  - "The restore re-reads the marker on the live job row and restores only on MarkerLiveState.PRESENT."
  - "The F3 abort arm is read as 'a budget-timeout abort that is final' (see Handback note)."
metrics:
  tasks: 3
  completed: 2026-12-10
status: complete
requirements-completed: [DEBT-10]
actuals:
  tokens: 21000
  tasks: 3
  commits: 3
plan_head_before: 60e249c72bc643b4ddc9f1dff2dbcfc56cac3195
plan_head_after: 476f87373ba075c75897587ae4c91a9b741680dd
---

# Phase 269 Plan 04: Restore hop 1's writes after a final hop-2 failure Summary

A hop-2 failure that the queue has finalized, on a protected refresh that owns a snapshot, now restores hop 1's flags, by-basis columns and basis series through `restore_refresh_snapshot`, but only after the failed mark has landed and only with the marker still live on the job row.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 (tracer) | 1643d63cd | feat(269-04): restore hop 1's writes after a final hop-2 failure's failed mark lands |
| 2 | 8d9ef86cd | test(269-04): pin the restore's finality, protection, live-marker, teardown and landed-mark matrix |
| 3 | 476f87373 | docs(269-04): point the runner's D-15 docstrings at the new restore site |

## What was built

- `services/job_worker.py`
  - `DispatchResult.after_final_failure` (last field).
  - `_protected_refresh_chain_id(job)`: the single-key marker, a terminal-success `publish_status` and a UUID chain id, or `None`.
  - `_hop2_failure_is_final(job, result)`: the queue's own rule; absent or non-int (bool rejected) counts are not final.
  - `_restore_hop1_writes(job)`: live marker re-read, then the RPC through `db_execute`.
  - `dispatch` attaches the hook (`dataclasses.replace` + `functools.partial`) for a FAILED `compute_analytics_from_csv` result that is final and protected. Every other result is byte-unchanged.
- `main_worker.py`: in the `else:` arm of the FAILED branch (the failed mark landed), `elif result.after_final_failure is not None:` awaits the hook in its own `try/except Exception`, logging at ERROR and capturing to Sentry. `BaseException` is not caught.
- `services/analytics_runner.py`: one dated sentence in each of the `_guard_failure_payload_inplace` and `_restore_publish_state_on_abort` docstrings pointing at `_restore_hop1_writes`. Comment only.
- `tests/test_refresh_snapshot_restore.py` (15 test functions, 49 cases) and `tests/test_main_worker.py::TestPostFailureRestoreHook` (7 cases).

## Residuals, as the founder ruling (2026-12-09) words them

1. A hop-2 job that ends `failed_final` through reclaim exhaustion never runs its handler, so nothing restores it.
2. Hop 1's key-level writes (`csv_daily_returns`, `allocator_equity_derived`, the `api_keys` unit stamp, MT5 clock readings) are not snapshotted.

Both are stated in the `_restore_hop1_writes` docstring (and in plan 03's comment block beside the contract constants).

Plus, from this plan's placement, routed to the founder (not part of the ruling): the worker dying between its confirmed failed mark and the restore leaves hop 1's writes in place. That is the pre-phase behaviour, never a new inconsistency. It is stated in the same docstring. (Plan 03 additionally routed hop-1 exhaustion, see its summary.)

## Handback note: the abort-arm reading

The ruling says the restore runs "on a FINAL hop-2 failure or on the F3 abort arm". This plan reads the abort arm as "a budget-timeout abort that is final": a budget timeout reaches `dispatch` as `asyncio.TimeoutError` (TRANSIENT), which the queue finalizes at `attempts >= max_attempts`, so the hook is attached at 3 of 3 and not at 1 of 3. The other reading is "always on the abort arm". It was rejected because a retried hop 2 that later succeeds writes only the headline: restoring on attempt 1 of 3 would leave a new headline beside old by-basis figures, the exact mixed generation this phase removes (CONTEXT agent call (i), which was recorded with the ruling). A shutdown cancel or a SystemExit-family exception is not a budget timeout: it escapes `dispatch`, the job stays `running`, the watchdog re-pends it without touching `attempts`, and nothing is restored. The founder should confirm this reading.

## PROOF-01

Backups: `job_worker.py` and `main_worker.py` copied (`cp`) to the session scratchpad before each neuter, restored with `cp`, checked with `cmp` (rc 0, no output). No `git checkout`, `restore` or `stash` was used.

### N1: tracer RED on pre-fix code

Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_restore.py -x -q`

Step A, on the BASE `job_worker.py` (`git show 60e249c72:analytics-service/services/job_worker.py` written over the file, after a `cp` backup; the tracer test file present):

```
E           AttributeError: 'DispatchResult' object has no attribute 'after_final_failure'
FAILED tests/test_refresh_snapshot_restore.py::TestAPermanentHop2FailureRestoresHop1AfterTheRunnersStamp::test_permanent_failure_restores_after_the_protected_stamp[complete]
1 failed, 4 warnings in 15.29s
```

Restore: `cp` back, `cmp` rc 0. GREEN: `2 passed` (tracer file at the time).

Step B (earlier, with only the dataclass field added and no hook attached, so the attachment is the only missing thing):

```
E           AssertionError: a PERMANENT hop-2 failure on a protected refresh carried no restore hook, ...
E           assert None is not None
1 failed, 4 warnings in 10.24s
```

### N2 to N12 (command `cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_restore.py -q`, N8 and N9 on `tests/test_main_worker.py -k PostFailureRestoreHook`)

Every neuter: edit applied by a scratch script, RED run, `cp` back from the byte backup, `cmp` printed nothing (rc 0 for both files), GREEN re-run.

| Neuter | Edit | First RED test and assertion | RED count | GREEN after restore |
| ------ | ---- | ---------------------------- | --------- | ------------------- |
| N2 (job_worker) | `dispatch` no longer attaches the hook (`pass`) | `TestAPermanentHop2FailureRestoresHop1AfterTheRunnersStamp::...[complete]`: `AssertionError: a PERMANENT hop-2 failure on a protected refresh carried no restore hook` | 11 failed, 38 passed | 49 passed |
| N3 (job_worker) | drop the `error_kind == "permanent"` disjunct | same tracer test, same assertion (plus `insufficient-history-attempt-1` and `malformed-config-attempt-1`: `(None is not None) is True`) | 7 failed, 42 passed | 49 passed |
| N4 (job_worker) | drop the attempts disjunct (`return False`) | `TestTheHookAppearsExactlyWhenTheQueueFinalizes::...[computation-failed-3-of-3]`: `CsvComputationFailed at attempt 3 of 3 (error_kind 'unknown'): expected hook=True` | 4 failed, 45 passed | 49 passed |
| N5 (job_worker) | `_hop2_failure_is_final` returns True always | `...[computation-failed-1-of-3]`: `CsvComputationFailed at attempt 1 of 3 (error_kind 'unknown'): expected hook=False` | 8 failed, 41 passed | 49 passed |
| N6 (job_worker) | drop the UUID parse in `_protected_refresh_chain_id` | `TestProtectionParityWithTheRunner::test_hook_only_for_the_fully_protected_job[chain-id-not-a-uuid]`: `assert (functools.partial(<function _restore_hop1_writes ...>) is not None) is False` | 1 failed, 48 passed | 49 passed |
| N7 (job_worker) | skip the live marker re-read (`if chain_id is None:`) | `TestTheRestoreReReadsTheMarkerOnTheLiveRow::...[RETRACTED]`: `AssertionError: the restore ran with the marker in state 'retracted' on the live row.` | 5 failed, 44 passed | 49 passed |
| N8 (main_worker) | run the hook when the mark was swallowed, not when it landed | `TestPostFailureRestoreHook::test_the_hook_runs_once_after_the_failed_mark_landed`: `AssertionError: the restore must run exactly once and only after mark_compute_job_failed returned; saw ['mark_failed']` (the three not-landed cases fail too) | 4 failed, 3 passed | 7 passed |
| N9 (main_worker) | remove the try/except around the hook | `...::test_a_raising_hook_is_contained_and_never_masks_the_failure`: `AssertionError: the failed job was marked more than once or with another cause: a raising restore must never re-mark the job with its own error text` | 1 failed, 6 passed | 7 passed |
| N10 (job_worker, extra) | treat any RPC answer as `restored` | `TestTheRestoreNeverMasksTheFailure::test_an_unconfirmed_restore_is_loud[no_snapshot]`: `AssertionError: an unconfirmed restore was not logged at ERROR` | 4 failed, 45 passed | 49 passed |
| N12 (job_worker, extra) | `dispatch` catches `BaseException` | `TestAWorkerTeardownRestoresNothing::test_teardown_propagates_and_restores_nothing[exc0]`: `Failed: DID NOT RAISE CancelledError` | 2 failed, 47 passed | 49 passed |

(The plan's N9 hazard, found by the advisor: with the try/except removed, a naive "does not propagate" test stays green because the dispatch catch-all contains the exception. The test therefore asserts exactly one `mark_compute_job_failed` for the job, carrying the original error and kind. That is what reddens N9.)

## Verification

- `tests/test_refresh_snapshot_restore.py` + `tests/test_main_worker.py` + `test_job_worker_csv_kind.py` + `test_ledger_refresh_publish_guard.py` + `test_computing_started_at_stamp.py` (JOB-01 census) + `test_job07_reaper_off_worker_loop.py` (JOB-07 gate) + `test_refresh_snapshot_capture.py` + `test_ledger_refresh_hop2_oracle.py`: `248 passed`.
- mypy strict as CI runs it (mypy 2.4.0): `Success: no issues found in 151 source files` (run before each commit and after the docstring edit).
- Full suite `pytest -n auto -q` from `analytics-service/`: `19 failed, 18687 passed, 104 skipped, 2 xfailed`.
  - 18 failures are the known environment cause: `tests/test_metrics.py` (17) and `tests/test_qstats_gate.py` (1), shared venv `quantstats` 0.0.81 against the repo pin 0.0.86 (`test_rank05_quantstats_pin_is_still_0_0_86`). Not fixed, per the brief.
  - 1 failure is NOT mine and NOT the environment: `tests/test_sql_gate_scoped_updates.py::test_scanner_is_not_vacuous` (`D-05 anti-vacuity pin drifted`): plan 01's new `supabase/tests/test_refresh_snapshot_capture_restore.sql` carries 3 `strategy_analytics` UPDATEs and `_EXPECTED_MATCH_COUNTS` does not list the file. This plan touches no SQL test and no census map. It belongs to plan 06 (censuses), where `_EXPECTED_MATCH_COUNTS` must gain `'test_refresh_snapshot_capture_restore.sql': 3`. The orchestrator should make sure plan 06 carries it.

## Deviations from Plan

**1. [Deviation, recorded] `after_final_failure` is declared `field(default=None, repr=False, compare=False)`, not a bare `= None`.** The closure carries the claimed job (metadata) and a result's identity is its outcome, so the hook is kept out of `repr` and `==`. Consequence: `result == DispatchResult(...)` ignores the hook, so the masking test asserts `error_kind` and `error_message` by name against an unprotected twin. Commit 1643d63cd.

**2. N1 was recorded in two steps** (step A on the base file for the true unmodified failure, step B with only the field present), after the advisor pointed out that the first RED run was not taken on the unmodified worker.

**3. Extra neuters N10 and N12** beyond the plan's N1 to N9, because two test classes carried "Neuter to redden" lines no listed neuter exercised.

No other deviations. No auto-fixed issues in other files.

## Known Stubs

None.

## Threat Flags

None. The only new call is a bound-parameter service-role RPC named in the plan's threat model (T-269-19 to T-269-25 are mitigated as planned; T-269-25 is accepted and named above).

## Notes for plans 05 and 06

- Plan 06 reads `RESTORE_REFRESH_SNAPSHOT_RPC` and the payload keys `p_strategy_id`, `p_chain_job_id` from `_restore_hop1_writes` for the contract pin, and owns the `_EXPECTED_MATCH_COUNTS` fix above.
- Plan 05 places its DEBT-12 check after a landed done mark the same way this plan places the restore after a landed failed mark.
- CHANGELOG themes for the ship: a final hop-2 failure on a protected refresh restores hop 1's flags, by-basis columns and basis series once its failure is recorded (`### Fixed`); the restore and main_worker tests (`### Tests`); the two residuals, the post-mark window and the abort-arm reading (`### Notes`).

## Self-Check: PASSED

- `analytics-service/tests/test_refresh_snapshot_restore.py`: present.
- Commits 1643d63cd, 8d9ef86cd and 476f87373 are ancestors of HEAD.
- `grep -a -c "async def _restore_hop1_writes"` 1; `after_final_failure` in job_worker 2 and main_worker 2; `def _hop2_failure_is_final` 1; `MarkerLiveState.PRESENT` 11; `_restore_hop1_writes` in analytics_runner 2; test functions 15; test_main_worker `after_final_failure` 3.
