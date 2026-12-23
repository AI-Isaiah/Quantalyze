---
phase: 306-jobalerts-work-that-fails-for-good-in-production-is-reported
plan: 04
subsystem: reconciliation
tags: [reconciliation, ops-alert, sentry, fills]
requires: ["306-01"]
provides:
  - "a stale_sync report when fills were not synced within the last 24 hours"
  - "a compared window that ends where tonight's read stored fills without a hole, on both sides"
  - "one confirmed founder alert per strategy and reconciliation episode"
affects: [308]
tech-stack:
  added: []
  patterns: ["alert confirmed before the row that ends the alerting is stored"]
key-files:
  created:
    - analytics-service/tests/test_reconcile_episode_alert.py
  modified:
    - analytics-service/services/reconciliation.py
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_reconciliation.py
    - analytics-service/tests/test_job_worker_reconcile_audit.py
    - analytics-service/tests/test_paginate_277_06.py
    - analytics-service/tests/test_binancefills_e2e.py
    - analytics-service/tests/test_job_worker.py
decisions:
  - "The exchange handle is closed in a finally on every path without a venue read, so a cancelled sync read closes it too"
requirements-completed: []
completed: 2026-12-23
status: complete
actuals:
  tokens: 9361
  tasks: 3
  commits: 6
plan_head_before: 49267f26dd5f0edd24e3b6d03edbe85aa691bb8b
plan_head_after: 13b98dca3f579d2eaad93528347750b23a2fe74b
---

# Phase 306 Plan 04: reconciliation episodes Summary

(As built by this plan. The signal and the window were replaced on 2026-12-23, see the last section.) The nightly reconciliation compares the 25 hours that end at the last fill sync, calls stopped fill storage stale, and tells the founder once when a strategy's report turns stale or mismatched.

`commits: 6` is the measured range. Five are this plan's; `fcbe1acde` belongs to plan 306-03, which ran on the same branch at the same time.

## What changed

- `services/reconciliation.py`: pure `stale_sync_report`, `fills_in_window` and `report_state`; the module docstring says who builds the stale report.
- `services/job_worker.py`, inside the reconcile functions only: steps 1 to 3 moved unchanged into `_reconcile_window`. `run_reconcile_strategy_job` reads the last fill sync (the start of the newest done `sync_trades` job, or the standing re-read bound of the job's key when that is earlier; none with raw storage off), chooses stale or compare, sets the run's date, and alerts before the upsert.
- A failed sync read raises, so the queue retries. No venue read and a closed handle on the stale path.
- The portfolio sentence for a stale report says when fills were last read, or that no completed read is on record.
- The alert is source `reconciliation`, cause `stale_fills:<uuid>` or `fill_mismatch:<uuid>`. Its detail holds the state, the count, the run date and, for stale, the last sync time. An unconfirmed alert raises and stores nothing.

## Commits

- `fa245fa8c` feat: stale report, end to end (tracer)
- `3dee6cf49` test: the compared window (RED)
- `642fd900c` feat: the compared window (GREEN)
- `757429585` test: one confirmed alert per episode (RED)
- `13b98dca3` feat: one confirmed alert per episode (GREEN)

## For the phase agent, before ship: one read-only check

The previous state is read from `reconciliation_reports` with this select string:

    status, first_kind:discrepancies->0->>kind

with `strategy_id=eq.<uuid>`, `order=report_date.desc`, `limit=1`. The alias and JSON path are new in this service and no unit test proves that PostgREST accepts them. SQL equivalent:

    SELECT status, discrepancies->0->>'kind' AS first_kind
      FROM reconciliation_reports WHERE strategy_id = '<uuid>'
     ORDER BY report_date DESC LIMIT 1;

Expected: one row with one status and one kind (null for a clean report). If PostgREST refused the string, every non-clean reconcile would fail, so run the REST form.

## Verification

- Plan anchors: `OK: 1 plan file(s), no stale claims.`
- Task 1: `11 failed, 1 passed` before the code; `23 passed in 6.39s` after.
- Task 2: `3 failed, 26 passed` before; the nine-file suite `183 passed in 26.13s` after.
- Task 3: `13 failed, 18 passed` before; the eleven-file suite `295 passed in 30.40s` after.
- `test_job_worker.py -k "econcile or dispatch"`: `26 passed, 117 deselected in 5.33s`
- mypy strict on both source files: `Success: no issues found in 2 source files`
- Thirteen further test files that scan `job_worker.py` or the alert path: `346 passed, 7 xfailed`
- `scripts/unbounded-select-census/ledger-py.txt` is unchanged.
- In Task 2 four window tests were already green before the code (window start, exact sync time, report date, unreadable time). All but the report date also have a direct unit test of `fills_in_window`.

## Existing tests whose seed changed

No assertion was weakened. Each file now also asserts that the venue fetch was awaited, or already did.

- `test_job_worker_reconcile_audit.py`, all three tests: the mocked database answers a recent fill sync.
- `test_binancefills_e2e.py`, `test_the_reconcile_job_keeps_the_default_read_budget`: the same.
- `test_job_worker.py`, `test_untyped_exception_in_fetch_raw_trades_drains_buffer`: the same. The error it expects comes from the fetch.
- `test_paginate_277_06.py`, every reconcile test: raw storage on and a done sync row. The seeded fills start 20 hours ago instead of 2, so 50,001 of them end before the sync. The page-predicate test also asserts the upper bound. The founder alert is replaced and confirmed, because a non-clean report is no longer stored without it.

## PROOF-01

Each neuter was edited in place in `job_worker.py`, run, restored from a byte backup and compared. All five `cmp` were clean. Command: `python -m pytest -q -p no:cacheprovider tests/test_reconcile_episode_alert.py -k <test>`.

| # | Edit | Test | RED | GREEN |
|---|---|---|---|---|
| 1 | alert on every non-clean night | `five_nights` | `assert [0, 1, 1, 0, 1] == [0, 1, 0, 0, 1]`, `2 failed, 29 deselected in 5.69s` | `2 passed, 29 deselected in 5.55s` |
| 2 | store the report before the alert | `unconfirmed_alert` | `AssertionError: assert ([{'strategy_i...unt': 1, ...}] == []`, `1 failed, 30 deselected in 5.69s` | `1 passed, 30 deselected in 5.62s` |
| 3 | end the window at the run | `after_the_sync_is_not_missing` | `Left contains one more item: ('missing_in_db', 'after-the-sync')`, `1 failed, 30 deselected in 5.51s` | `1 passed, 30 deselected in 5.39s` |
| 4 | treat an old sync as fresh | `tracer` | `AssertionError: assert ('clean', 0) == ('discrepancies', 1)`, `1 failed, 30 deselected in 5.25s` | `1 passed, 30 deselected in 5.29s` |
| 5 | alert only when a portfolio holds the strategy | `in_no_portfolio` | `assert [0] == [1]`, `1 failed, 30 deselected in 5.23s` | `1 passed, 30 deselected in 5.30s` |

## Deviations from Plan

- The after-the-sync test is named `test_a_venue_fill_after_the_sync_is_not_missing_tonight_and_is_compared_tomorrow`, one test for both halves of that behavior.
- A type-only import of `ReconciliationReport` sits directly above `_reconcile_window`.

## Known limits

- When `sync_trades` cannot write its re-read bound it skips the fill read and can still end `done` without a bound row. That night counts as synced, and fills it missed are reported as a mismatch, so it is loud, not silent.
- Without a Sentry client a new non-clean episode fails the job. Accepted in the plan and named in the code.
- Until Phase 308 stores fills through a nightly `sync_trades` job, every reconcilable strategy reads stale. Each strategy that is non-clean today raises one alert on the first night after the deploy.

## Self-Check: PASSED

The created file exists and the five commits are on the branch.

## PROOF-01 for the review fixes

| Gate | Neuter | RED | GREEN |
|---|---|---|---|
| a cut venue read is retried | the raise became `pass` | 6 failed, 1 passed | 7 passed |

## Joined with Phase 308's nightly store (2026-12-23)

`_reconcile_window` and `_load_last_fill_sync` are gone. See the CONTEXT amendment. PROOF-01, each restored from a byte backup:

| Gate | Neuter | RED | GREEN |
|---|---|---|---|
| fills stored tonight are not stale, a refused read is | the old `sync_trades` signal | 24 failed | passed |
| only tonight's read counts | a recent stored fill counts | 1 failed | passed |
| a refused read stores nothing | it counts as whole | 14 failed | passed |
| a partial read ends the window | it counts as whole | 2 failed | passed |
| a failed read of the stored state fails the job | the check removed | 2 failed | passed |
| a Bybit refusal is stale | it raises | 1 failed | passed |
| the job logs no nightly ERROR | WARNING back to ERROR | 5 failed | passed |
| the stored side ends with the window | the bound removed | 2 failed | passed |
| a quiet day does not end a stale episode; a long pause starts none | code before the fix | 3 failed | passed |
| an old clean report vouches for nothing | the age limit removed | 1 failed | passed |

After the independent review (`1fe468334`), same method, 246 passed when green:

| Gate | Neuter | RED | GREEN |
|---|---|---|---|
| only a clean report vouches | any status does | 2 failed | passed |
| the limit is 80 days | 81 days / 79 days | 1 failed / 1 failed | passed |
| reports of the old job do not vouch | the date removed | 1 failed | passed |
| an empty account leaves the stale state | every stale state is held | 1 failed | passed |
| seen and unstored fills are remembered | the carried value removed | 1 failed | passed |
| a failed position read fails the job | the check removed | 2 failed | passed |
| its 429 is stamped | the stamp removed | 1 failed | passed |

The verifier repeated these and 12 more in its own copy: 20 of 20 red.
