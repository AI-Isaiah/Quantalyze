---
phase: 269-recompute-a-recompute-that-fails-halfway-or-races-a-classifi
plan: 05
subsystem: analytics-service
tags: [debt-12, asset-class, post-done-check, job-worker, main-worker, interleaving]
requires:
  - phase: 269 plan 02
    provides: "the route half of DEBT-12 (the refusal removed, the fill's enqueue awaited)"
  - phase: 269 plan 04
    provides: "DispatchResult.after_final_failure and the FAILED-branch hook containment in main_worker, mirrored here"
provides:
  - "DispatchResult.after_done (last field), ASSET_CLASS_FOLLOWON_SOURCE, _post_done_asset_class_check in services/job_worker.py"
  - "main_worker's DONE branch awaiting the hook only after the done-mark landed, contained in its own try/except"
affects: [269-06]
key-files:
  created:
    - analytics-service/tests/test_asset_class_fill_interleaving.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/main_worker.py
    - analytics-service/tests/test_csv_analytics_runner.py
    - analytics-service/tests/test_main_worker.py
decisions:
  - "The check runs AFTER the confirmed done-mark (not at the terminal write), so the tail sliver is covered and the follow-on enqueue inserts a fresh job."
  - "The check compares STATE (current asset_class vs the persisted cash_settlement conventions.periods_per_year), not a returned value: the runner's pinned return contract is untouched."
  - "Not gated on the job's source: a fill absorbed by a refresh-marked hop 2 is still caught."
  - "A missing strategy row, missing cash series row or non-integer stored value is no observation: one WARNING, no enqueue."
metrics:
  tasks: 3
  completed: 2026-12-10
status: complete
requirements-completed: [DEBT-12]
actuals:
  tokens: 10900
  tasks: 3
  commits: 3
plan_head_before: 1fc3c99cb
plan_head_after: see the git log of this branch (the SUMMARY commit follows the two code commits)
---

# Phase 269 Plan 05: Post-done asset-class check Summary

After a `compute_analytics_from_csv` job's done-mark is confirmed, the worker compares the strategy's current `asset_class` with the persisted annualization basis and enqueues a follow-on when they differ, so a fill that landed mid-compute ends with the figures on the new class whether the route's enqueue was absorbed, dropped or never issued.

## What changed

- `services/job_worker.py`: `DispatchResult.after_done` (new last field, `default=None, repr=False, compare=False`, beside plan 04's `after_final_failure`); `ASSET_CLASS_FOLLOWON_SOURCE = "asset-class-followon"`; `_post_done_asset_class_check(strategy_id, job_id)`; `run_compute_analytics_from_csv_job` returns `DONE` with the hook via `functools.partial`; the comment above `JOB_CHAIN_FOLLOW_ON` gains this re-entry as a non-edge. `JOB_CHAIN_FOLLOW_ON` and `TestReaperThresholdInvariant` are unchanged.
- `main_worker.py`: the DONE branch binds `_safe_mark`'s return as `done_mark_preempted` and awaits `result.after_done()` only when it is False, inside its own `try` / `except Exception`, logging at ERROR and capturing to Sentry exactly as plan 04's FAILED-branch hook does.
- Tests: `tests/test_asset_class_fill_interleaving.py` (new, 14 test functions, 21 cases), three real-runner pins in `tests/test_csv_analytics_runner.py`, five `TestPostDoneAssetClassHook` tests in `tests/test_main_worker.py`.
- Not touched: `_enqueue_compute_job_internal`, `mark_compute_job_done`, every migration (`git diff --stat` over the two functions prints nothing).

## The interleaving test is a deterministic model, not a concurrency proof

`tests/test_asset_class_fill_interleaving.py` models the queue's dedupe (a pending or running job absorbs an enqueue) and the worker's steps (probe P, fill U, route enqueue E, terminal write W, done-mark D, check H) as an event sequence. It runs the REAL `run_compute_analytics_from_csv_job` and the REAL `_post_done_asset_class_check` against a stateful fake client. Nothing runs concurrently, and a mocked client cannot show real concurrency; what it shows is that every enumerated ORDER converges. Its fake runner writes the stored value itself, so it cannot prove the oracle.

## The oracle's evidence: the real runner is pinned

`tests/test_csv_analytics_runner.py::test_csv_runner_269_persists_the_class_it_probed_as_periods_per_year` runs the REAL `run_csv_strategy_analytics` (real `derive_basis_series`, real `persist_basis_series`; only `compute_all_metrics`, the supabase client and the benchmark are patched, as the neighbouring tests do) for a crypto CSV, a traditional CSV and a strategy carrying a `returns_denominator_config`, finds the `cash_settlement` payload in the `upsert_strategy_analytics_series_batch` call, and asserts `conventions.periods_per_year == periods_per_year_for_asset_class(<class>)` and that it is an `int`. That is the exact value the check compares, and the reason the follow-on chain terminates: a run stores the class at its OWN probe, so a follow-on finds a mismatch only when the class moved again.

## Named residual (founder ruling 2026-12-09, DEBT-12, "Record as named residual")

The worker dying between its done-mark and the check, while a fill lands, leaves the figures on the old class with no follow-on. It is recorded by name in the docstring of `_post_done_asset_class_check` (NAMED RESIDUAL), in the characterization test `test_residual_worker_death_between_done_mark_and_check` (W < U < D, E absorbed, hook never run: stored stays 252, nothing pending), and here. The sweep alternative (research candidate E) is not built. Not swept, not endorsed.

## PROOF-01 transcripts

Working directory for every command: the plan worktree's `analytics-service/`. Each neuter was made on a byte backup in the session scratchpad (`cp file <scratch>/p05_<name>.bak`), restored with `cp`, then `cmp` printed nothing (shown here as `CMP_EMPTY_OK`, echoed by `&&` only when `cmp` exited 0), then the same tests were re-run GREEN.

### N1 (tracer, unmodified worker)

Command: `.venv/bin/python -m pytest tests/test_asset_class_fill_interleaving.py -x -q`

First failure (on the unmodified worker, before any `job_worker.py` or `main_worker.py` change; the red state was never committed):

```
E               AttributeError: 'DispatchResult' object has no attribute 'after_done'
tests/test_asset_class_fill_interleaving.py:230: AttributeError
FAILED tests/test_asset_class_fill_interleaving.py::test_fill_mid_compute_absorbed_ends_on_new_class_after_one_followon
1 failed in 7.95s
```

GREEN after the worker change: `1 passed in 8.27s`.

### N2 (main_worker.py: the hook call deleted)

Edit: `await result.after_done()` replaced by `pass  # N2 neuter`.
Command: `.venv/bin/python -m pytest tests/test_main_worker.py -q -p no:cacheprovider -k TestPostDoneAssetClassHook`

```
E       AssertionError: the post-done check must run exactly once and only after mark_compute_job_done returned; saw ['mark_done']
E       assert ['mark_done'] == ['mark_done', 'after_done']
FAILED tests/test_main_worker.py::TestPostDoneAssetClassHook::test_the_hook_is_awaited_once_after_the_done_mark
FAILED tests/test_main_worker.py::TestPostDoneAssetClassHook::test_a_raising_hook_is_contained_and_the_batch_continues
FAILED tests/test_main_worker.py::TestPostDoneAssetClassHook::test_a_teardown_inside_the_hook_is_not_swallowed
```

Restore: `CMP_EMPTY_OK`. GREEN: `5 passed, 110 deselected in 11.43s`.

### N3 (main_worker.py: hook runs when the mark was preempted instead of when it landed)

Edit: `if not done_mark_preempted and result.after_done` became `if done_mark_preempted and result.after_done`.
Command: the same, plus `-k "TestPostDoneAssetClassHook and preempted"` for the named test.

```
E       AssertionError: Expected mock to not have been awaited. Awaited 1 times.
FAILED tests/test_main_worker.py::TestPostDoneAssetClassHook::test_a_preempted_done_mark_leaves_the_hook_unrun
1 failed, 114 deselected in 15.96s
```

(The full class run under the same neuter also reddened `test_the_hook_is_awaited_once_after_the_done_mark`.) Restore: `CMP_EMPTY_OK`. GREEN: `5 passed, 110 deselected in 11.43s`.

### N4 (job_worker.py: the comparison never reports a mismatch)

Edit: `if current == stored:` became `if True:  # N4 neuter: never a mismatch`.
Command: `.venv/bin/python -m pytest tests/test_asset_class_fill_interleaving.py -q -p no:cacheprovider`

```
E       AssertionError: stored periods_per_year is 252, the strategy is 'crypto': the figures are on the OLD class
E       assert 252 == 365
FAILED tests/test_asset_class_fill_interleaving.py::test_fill_mid_compute_absorbed_ends_on_new_class_after_one_followon
8 failed, 13 passed in 7.35s
```

Restore: `CMP_EMPTY_OK`. GREEN: `21 passed in 5.65s`.

### N5 (job_worker.py: the hook only for source "csv-finalize")

Edit: the handler returns `after_done` only `if _source == "csv-finalize"`.
Command: `.venv/bin/python -m pytest tests/test_asset_class_fill_interleaving.py -q -p no:cacheprovider -k test_refresh_marked`

```
E               AssertionError: run_compute_analytics_from_csv_job returned DONE with no after_done hook: a fill absorbed into this job can never be re-checked
FAILED tests/test_asset_class_fill_interleaving.py::test_refresh_marked_job_with_absorbed_fill_still_heals
1 failed, 20 deselected in 15.50s
```

Restore: `CMP_EMPTY_OK`. GREEN: `21 passed in 7.18s`.

### N6 (job_worker.py: a missing stored value treated as a mismatch)

Edit: `if isinstance(stored, bool) or not isinstance(stored, int):` became `if False:  # N6 neuter`.
Command: `.venv/bin/python -m pytest tests/test_asset_class_fill_interleaving.py -q -p no:cacheprovider -k test_no_observation`

```
FAILED tests/test_asset_class_fill_interleaving.py::test_no_observation_enqueues_nothing_and_warns[no-cash-series-row]
FAILED tests/test_asset_class_fill_interleaving.py::test_no_observation_enqueues_nothing_and_warns[stored-value-missing]
FAILED tests/test_asset_class_fill_interleaving.py::test_no_observation_enqueues_nothing_and_warns[conventions-missing]
FAILED tests/test_asset_class_fill_interleaving.py::test_no_observation_enqueues_nothing_and_warns[stored-value-is-a-bool]
FAILED tests/test_asset_class_fill_interleaving.py::test_no_observation_enqueues_nothing_and_warns[stored-value-is-a-float]
FAILED tests/test_asset_class_fill_interleaving.py::test_no_observation_enqueues_nothing_and_warns[stored-value-is-a-string]
6 failed, 2 passed, 13 deselected in 6.34s
```

Restore: `CMP_EMPTY_OK`. GREEN: `21 passed in 5.89s`.

### N7 (main_worker.py: the hook's containment removed)

Edit: `except Exception as done_hook_exc:` became `except ZeroDivisionError as done_hook_exc:` (a `RuntimeError` from the hook now escapes to the catch-all).
Command: `.venv/bin/python -m pytest tests/test_main_worker.py -q -p no:cacheprovider -k TestPostDoneAssetClassHook`

```
E       AssertionError: a raising post-done check must never re-mark a finished job as failed
E       Left contains one more item: {'p_job_id': 'job-1', 'p_error': 'check exploded', 'p_error_kind': 'unknown', 'p_claim_token': 'tok-1'}
FAILED tests/test_main_worker.py::TestPostDoneAssetClassHook::test_a_raising_hook_is_contained_and_the_batch_continues
```

Restore: `CMP_EMPTY_OK`. GREEN: `5 passed, 110 deselected in 14.21s`.

### N8 (analytics_runner.py: a constant 252 into derive_basis_series; temporary, not committed)

Edit: `periods_per_year=_periods_per_year,` became `periods_per_year=252,  # N8 neuter` in the `derive_basis_series(...)` call.
Command: `.venv/bin/python -m pytest tests/test_csv_analytics_runner.py -q -p no:cacheprovider -k 269`

```
E  AssertionError: crypto-csv: the runner persisted periods_per_year=252 for asset_class 'crypto'; the post-done check would see a permanent mismatch
E  AssertionError: denominator-config: the runner persisted periods_per_year=252 for asset_class 'crypto'; the post-done check would see a permanent mismatch
FAILED tests/test_csv_analytics_runner.py::test_csv_runner_269_persists_the_class_it_probed_as_periods_per_year[crypto-csv]
FAILED tests/test_csv_analytics_runner.py::test_csv_runner_269_persists_the_class_it_probed_as_periods_per_year[strategy-with-returns-denominator-config]
2 failed, 1 passed, 113 deselected in 10.27s
```

Restore: `CMP_EMPTY_OK`. GREEN: `3 passed, 113 deselected in 6.49s`. `services/analytics_runner.py` is byte-identical to its pre-neuter state, so no commit carries a change to it.

## Verification lines

- mypy strict (CI's command from `analytics-service/`): `Success: no issues found in 151 source files`
- Task 1 verify: `1 passed`, then `211 passed` over `test_main_worker.py`, `test_job_worker_csv_kind.py`, `test_ledger_refresh_publish_guard.py`, `test_refresh_snapshot_restore.py`, `test_job07_reaper_off_worker_loop.py`
- Task 2 verify: `252 passed` over `test_asset_class_fill_interleaving.py`, `test_csv_analytics_runner.py`, `test_main_worker.py`
- Full suite, `pytest -n auto -q`: `19 failed, 18716 passed, 104 skipped, 2 xfailed, 1015 warnings in 470.78s`. All 19 failures are the two known, out-of-scope groups: 17 in `tests/test_metrics.py` and 1 in `tests/test_qstats_gate.py` (quantstats 0.0.81 in the shared venv against the 0.0.86 pin; `test_rank05_quantstats_pin_is_still_0_0_86` fails for that reason by name), and `tests/test_sql_gate_scoped_updates.py::test_scanner_is_not_vacuous` (red pending plan 06's census move). None touches this plan's files.

## Deviations from Plan

None - plan executed as written. Two notes that are not deviations:

- N5 was run as the plan words it (the hook only for source "csv-finalize"). With that edit, every row that needs the hook reddens, and the named refresh-marked row is among them.
- The tracer's first RED is an `AttributeError` raised by the test's own `result.after_done` access (a frozen slots dataclass has no such attribute), not the friendlier "no hook" assertion beside it. The test imports `ASSET_CLASS_FOLLOWON_SOURCE` through the module object so the RED is that line and not a collection-time `ImportError`.

## Known Stubs

None.

## Threat Flags

None. The only new surface is the worker's own post-done read of `strategies.asset_class` and the `cash_settlement` series row, and one `enqueue_compute_job` call, all through `service_role` and the module's executor idiom.

## Handback notes for the orchestrator

- CHANGELOG themes: after a CSV analytics job finishes, a classification that changed during it triggers a follow-on recompute (`### Fixed`); the interleaving model, runner pin and main_worker tests (`### Tests`); the worker-death window as a named residual (`### Notes`).
- Plan 06's census: `tests/test_asset_class_fill_interleaving.py` is a new test file in `analytics-service/tests/` (no `supabase/tests` file or arm was added).

## Self-Check: PASSED

- `analytics-service/tests/test_asset_class_fill_interleaving.py`: FOUND
- Commit `e4ff01c78` (feat(269-05)): FOUND on the branch
- Commit `d141f545d` (test(269-05)): FOUND on the branch
- `git diff --stat origin/main...HEAD` over `_enqueue_compute_job_internal.sql` and `mark_compute_job_done.sql`: prints nothing
- Acceptance greps: `_post_done_asset_class_check` 1, `after_done` 2 in `job_worker.py` and 2 in `main_worker.py`, `asset-class-followon` 1, `done-mark` 5, test functions 14, `residual` 4, `269` in the runner test file 2, `after_done` in `test_main_worker.py` 5
