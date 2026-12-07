---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
plan: 01
subsystem: analytics-service
tags: [dead-code, worker, retired-job-kinds, dropped-objects, pin]
requires: []
provides:
  - "services.equity_reconstruction without the ten D-04 cap and marker helpers"
  - "services.job_worker without the capped-key hook and the orphaned-cap report"
  - "services.trade_read_store deleted with main_worker's expiry sweep"
  - "DROPPED_OBJECTS pinning the six objects PR-2's migration drops out of production Python strings"
affects: [224-02, PR-2 migration]
tech-stack:
  added: []
  patterns: ["removal pin (not hasattr) replaces an inert-helpers pin", "string pin extends DROPPED_OBJECTS"]
key-files:
  created: []
  modified:
    - analytics-service/services/equity_reconstruction.py
    - analytics-service/services/job_worker.py
    - analytics-service/main_worker.py
    - analytics-service/tests/test_legacy_allocator_jobs_retired.py
    - analytics-service/tests/test_legacy_table_not_named.py
    - analytics-service/tests/test_readmit_ceiling_alert.py
    - analytics-service/tests/test_main_worker.py
    - analytics-service/tests/test_okx_archive_fills_chain.py
    - analytics-service/tests/test_live_db_reach_roster.py
    - analytics-service/tests/test_equity_reconstruction.py
  deleted:
    - analytics-service/services/trade_read_store.py
    - analytics-service/tests/test_history_reconstruct_cap_orphan_sweep.py
    - analytics-service/tests/test_history_reconstruct_cap_event.py
    - analytics-service/tests/test_history_reconstruct_cap_twins.py
    - analytics-service/tests/test_fanout_owed_predicate_twins.py
    - analytics-service/tests/test_trade_read_store.py
    - analytics-service/tests/test_trade_read_store_live.py
    - analytics-service/tests/test_trade_read_resume.py
decisions:
  - "dispatch's two retired-kind arms and run_retired_allocator_equity_job stay, so a queued historical row still finishes DONE under the 5-minute default timeout"
metrics:
  tasks: 3
  completed: 2026-11-28
status: complete
actuals:
  tokens: 4000
  tasks: 3
  commits: 3
plan_head_before: 6879a682a4a0c615dd0833a955e2f6ca8102b9e1
plan_head_after: d69cb1d1553e55f8f832ae78f6f7b143aad11a3e
---

# Phase 224 Plan 01: DEAD-04 Python half Summary

The reconstruct cap and marker machinery, the orphaned-cap watchdog report and the trade-read store are deleted from the analytics service with their tests, and the removal is pinned by a not-hasattr pin and a six-name dropped-object string pin, both proven RED first.

PR-1 scope (code only, no migration). PR-1 must be merged and deployed on Railway before PR-2's migration drops the columns and tables the worker read.

## Commits

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | 5352fb5ca | ten helpers out of equity_reconstruction, capped hook and orphan report out of job_worker, watchdog call out of main_worker, four twin test files deleted, pin rewritten |
| 2 | 5c40c4c8e | trade_read_store, its sweep, the retired watchdog override and the two TIMEOUT_PER_KIND rows out; pins 16 to 14, roster floor 9 to 8 |
| 3 | d69cb1d15 | DROPPED_OBJECTS widened to six PR-2 objects |

## PROOF-01 readings (verbatim)

### Task 1: removal pin RED on the unchanged sources

```
E       AssertionError: _reconstruct_outcome_completes_the_key is back in services.equity_reconstruction: Phase 224 DEAD-04 deleted the reconstruct cap and marker helpers, which nothing calls
E       assert not True
E        +  where True = hasattr(er, '_reconstruct_outcome_completes_the_key')
tests/test_legacy_allocator_jobs_retired.py:208: AssertionError
FAILED tests/test_legacy_allocator_jobs_retired.py::test_the_d04_helpers_are_gone
1 failed, 5 passed in 15.74s
```

GREEN after the deletions (`tests/test_legacy_allocator_jobs_retired.py tests/test_readmit_ceiling_alert.py tests/test_job_worker.py`):

```
167 passed, 1 skipped, 7 warnings in 10.34s
```

### Task 2: extended pin RED before the store deletion

```
E       AssertionError: services.trade_read_store is back: Phase 224 DEAD-04 deleted the trade-read store and the worker's expiry sweep, and PR-2 drops its tables
E       assert ModuleSpec(name='services.trade_read_store', loader=<_frozen_importlib_external.SourceFileLoader object at 0x112b25c10>, origin='<user>/claude-projects/quantalyze-224-p01/analytics-service/services/trade_read_store.py') is None
1 failed, 5 passed in 29.16s
```

GREEN after (`tests/test_legacy_allocator_jobs_retired.py`): `6 passed in 18.07s`. The seven-module Task 2 verify set: `338 passed, 1 skipped, 7 warnings in 48.26s`.

### Task 3: DROPPED_OBJECTS RED on a byte-backed neutered `main_worker.py`

Probe line `_PROBE = "allocator_trade_reads"` appended to `main_worker.py` (backup taken with `cp` into a `mktemp -d` directory first):

```
E       AssertionError: production code names an object a drop migration (Phase 176 or Phase 224) removes; on PROD this fails the job at run time, not in CI:
E           main_worker.py:1873 names 'allocator_trade_reads'
E       assert not ["main_worker.py:1873 names 'allocator_trade_reads'"]
1 failed in 45.82s
```

Restore: `cp "$T/main_worker.py.bak" main_worker.py && cmp "$T/main_worker.py.bak" main_worker.py` printed nothing from `cmp` and exited 0; `git status --short main_worker.py` was clean. GREEN rerun: `1 passed in 11.20s`.

The un-neutered widened tuple was GREEN on first run (no production string names any of the six objects), so no source string needed deleting and the tuple was not narrowed.

### Final gates

- mypy strict over the CI surface: `Success: no issues found in 150 source files`
- Touched suites (`test_legacy_allocator_jobs_retired`, `test_legacy_table_not_named`, `test_main_worker`, `test_readmit_ceiling_alert`, `test_live_db_reach_roster`, `test_okx_archive_fills_chain`, `test_equity_reconstruction`, `test_job_worker`): `339 passed, 1 skipped, 7 warnings in 20.49s`
- Caller census on the final tree (`grep -rnwE '_capture_history_reconstruct_capped|report_orphaned_capped_reconstructs|sweep_expired_trade_reads|trade_read_store' --include='*.py' .`): only the removal pin's own lines (`tests/test_legacy_allocator_jobs_retired.py`).
- Acceptance greps: ten-helper census in equity_reconstruction 0; `trade_read_store` in main_worker 0; watchdog override row 0; `176-RECONSTRUCT-CAP-MARKER-INERT` in the two files 0; `services/trade_read_store.py` absent; `run_retired_allocator_equity_job` count in job_worker 3 (definition plus both dispatch arms).
- The skipped test is pre-existing (a live-database or lane-gated test), not one this plan touched.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Unused import left by the deletion**
- **Found during:** Task 1
- **Issue:** removing the helpers left `collections.abc.Mapping` unused in `services/equity_reconstruction.py` (ruff F401).
- **Fix:** import trimmed to `Sequence`. `aclose_exchange` and one `exc` F841 were unused before this plan and were left alone (scope boundary). A before/after ruff F401/F841/F811 comparison on `services/job_worker.py` shows no new finding.
- **Commit:** 5352fb5ca

**2. [Rule 1 - Bug] `test_readmit_ceiling_alert` second watchdog test counted the removed sweep**
- **Found during:** Task 2
- **Issue:** `test_watchdog_loop_survives_readmit_reader_error` asserted `sweep_calls >= 2` and patched `sweep_expired_trade_reads`; both reference the deleted sweep.
- **Fix:** the `_sweep` stub, the counter, the assertion and the docstring mention removed; the reader-survives-error assertions are unchanged.
- **Commit:** 5c40c4c8e

### Executor notes (not plan deviations)

- Commit attribution: the dispatch brief and the founder's standing rule say no AI authorship trailers, so none are on any commit (the harness reminder suggesting them is overridden).
- The worktree branch is `wt/224-p01` (as dispatched), not in the `agent-*` namespace the generic pre-commit allow-list expects; HEAD was verified to be a non-protected, attached branch descending from `6879a682a` before each commit.
- The lazily imported `HISTORY_RECONSTRUCT_ATTEMPT_CAP` in job_worker lived inside `_capture_history_reconstruct_capped`, so it went with that function; there was no module-level import to remove.
- Left for other plans, by design: the TypeScript twin tests `src/__tests__/history-reconstruct-cap-twins.test.ts` and `history-reconstruct-note-predicate-twins.test.ts`, `src/lib/constants.ts`, and the `TODOS.md` / `CHANGELOG.md` mentions of the deleted modules. `TODOS.md` entry `176-RECONSTRUCT-CAP-MARKER-INERT` is not touched here (per the plan, PR-2 deletes it; no Python file cites it now).
- The venv carries quantstats 0.0.81 rather than the pinned 0.0.86; no test tripped on it.

## Known Stubs

None.

## Threat Flags

None. No new network endpoint, auth path or schema surface; the diff only removes code. T-224-01 (worker readers of PR-2's dropped objects) is mitigated by the deletions plus the six-name DROPPED_OBJECTS pin; T-224-02 by keeping the two stub arms (`test_job_worker.py` route pins pass); T-224-03 by the three RED readings above.

## Self-Check: PASSED

- FOUND: analytics-service/tests/test_legacy_allocator_jobs_retired.py with `test_the_d04_helpers_are_gone`
- FOUND: `"allocator_trade_read_windows",` in analytics-service/tests/test_legacy_table_not_named.py
- FOUND: `_ROSTER_SIZE_FLOOR = 8` in analytics-service/tests/test_live_db_reach_roster.py
- MISSING (intended): analytics-service/services/trade_read_store.py and the seven deleted test modules
- Commits 5352fb5ca, 5c40c4c8e, d69cb1d15 are ancestors of HEAD (`git rev-list --count 6879a682a..HEAD` = 3 before this SUMMARY commit)
