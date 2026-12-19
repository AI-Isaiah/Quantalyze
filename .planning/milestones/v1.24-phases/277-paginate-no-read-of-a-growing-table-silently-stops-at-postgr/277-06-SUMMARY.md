---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 06
subsystem: analytics-service
tags: [debt-04, postgrest-max-rows, paginated-select, job-worker, equity-reconstruction, fakedb]
requires:
  - phase: 277
    provides: "277-02 Python census gate with pending rows; 277-16 FakeDb filters, count and head"
provides:
  - "reconcile job reads every DB fill of its window (hard_cap_pages=50) and fails loud past 50,000"
  - "reconcile alert fan-out reaches every portfolio: paged portfolio list, 200-id chunked and paged existing-alert read"
  - "intro snapshot alert count sent with head=True"
  - "allocator equity reconstruction reads every cached close of its window"
key-files:
  created:
    - analytics-service/tests/test_paginate_277_06.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/services/equity_reconstruction.py
    - analytics-service/tests/test_price_rule.py
  deleted:
    - scripts/unbounded-select-census/pending/277-06.txt
key-decisions:
  - "PaginatedSelectTruncated propagates out of run_reconcile_strategy_job through its existing failure path (no new handler): the worker classifies and retries, no report row is written from a cut set"
  - "_load_existing_alerts slices the complete portfolio list into 200-id chunks and calls paginated_select per chunk; chunked_in_query is not used because it executes the builder itself and cannot drain a chunk"
requirements-completed: [DEBT-04]
status: complete
estimate:
  tokens: 80000
  tasks: 3
actuals:
  tokens: 9000   # chars/4 over the diff (about 22k chars new test file + about 14k chars of edits)
  tasks: 3
  commits: 3
base_sha: 23a747993a0b73dd499d15eb3143c3e18bb07288
plan_head_before: 23a747993a0b73dd499d15eb3143c3e18bb07288
plan_head_after: da8b9cfd66e1a5306588c87933e96f446eaa5737
completed: 2026-12-07
---

# Phase 277 Plan 06: job worker and equity reconstruction pagination Summary

**The reconcile job, its alert fan-out, the intro snapshot count and the cached-price read can no longer be silently cut at PostgREST's 1000-row response, and each fix is proven by a test that fails on the pre-fix code.**

BASE_SHA = `23a747993a0b73dd499d15eb3143c3e18bb07288`.

## What was built

- `services/job_worker.py` `_load_db_fills` (L-3): the `.limit(50_000)` read is now `paginated_select(..., order_by=(("timestamp", False), ("id", False)), page_size=1000, hard_cap_pages=50, truncation_hint=f"reconcile db fills strategy_id=...")`. The 50,000-row memory ceiling is `hard_cap_pages=50`; reaching it raises `PaginatedSelectTruncated`, which propagates out of the job (no report row is upserted). Before, the server cut the read at 1000, the job believed it had more, and every fill past the 1000th showed up as a `missing_in_db` discrepancy.
- `_load_portfolio_ids`: paged, ordered by `portfolio_id` (total once `strategy_id` is fixed: composite primary key).
- `_load_existing_alerts`: the complete portfolio list is sliced in chunks of 200 ids; each chunk is drained by `paginated_select` ordered by `id`, with `alert_type = sync_failure` and `acknowledged_at IS NULL` on every page.
- `_count_alerts`: `head=True` added; nothing else changed (the count was already exact, the defect was the up-to-1000 rows transferred to compute it).
- `services/equity_reconstruction.py` `_read_cached_prices`: `_sel` returns `paginated_select(..., order_by=(("asof", False),), ...)`; the read-failure arm (warning, empty dict) is unchanged.
- `tests/test_paginate_277_06.py` (11 tests, FakeDb at `max_rows = 1000`, real `run_reconcile_strategy_job` / `run_compute_intro_snapshot_job` / `_read_cached_prices` with real `db_execute`; a test-local `_Db` subclass adds recorded `upsert`/`insert`/`update` and an `in_` log, because `FakeRead` does not carry `in_` filters).
- `pending/277-06.txt` deleted with `git rm`; `ledger-py.txt` unchanged against BASE.

## Commits

| Task | Commit | Message |
|---|---|---|
| 1 (tracer) | `073ff192a` | fix(277-06): the reconcile job reads every DB fill in its window and fails loud past its 50,000-row ceiling |
| 2 | `d5e56586d` | fix(277-06): the reconcile alert fan-out is paged and chunked, and the intro snapshot counts with head=True |
| 3 | `da8b9cfd6` | fix(277-06): cached prices are paged and the pending file is deleted |

## Verification

- Strict mypy, CI's exact command from `analytics-service/`: `Success: no issues found in 151 source files` (after each task).
- Task 1 command: `99 passed in 70.77s` (plan files + `test_binancefills_e2e.py`).
- Task 2 command files plus reconcile audit: `208 passed, 1 skipped`.
- Task 3 command files plus `test_price_rule.py`, `test_job_worker.py`: `242 passed, 1 skipped, 7 warnings in 20.59s`.
- Full suite, `python -m pytest -n auto --dist loadgroup -q -p no:cacheprovider` (Python 3.12.13 pinned venv), run after the three source changes: `1 failed, 18674 passed, 104 skipped, 2 xfailed, 959 warnings in 371.96s`. The one failure was `tests/test_price_rule.py::test_price_rule_coingecko_cache_not_stale`, a mock outside this plan's file list (see Deviations). It was fixed and re-run in isolation with its neighbours (`242 passed` above); the full suite was NOT re-run end to end after that one-file mock fix.
- Acceptance greps at HEAD: `grep -c "limit(50_000)" job_worker.py` = 0; `grep -c "hard_cap_pages=50"` = 2; `grep -c "head=True"` = 2 (one is the code, one the comment); `grep -c paginated_select job_worker.py` = 7 (>= 6); `grep -c paginated_select equity_reconstruction.py` = 2; `pending/277-06.txt` absent; `git diff --quiet BASE HEAD -- scripts/unbounded-select-census/ledger-py.txt` exits 0.

## PROOF-01

Byte backups in my own directory (`$B` = scratchpad `bak277-06/`: `job_worker.base.py` and `equity_reconstruction.base.py` taken at BASE before any edit; `job_worker.t1fixed.py`, `job_worker.t2fixed.py`, `job_worker.final.py`, `equity_reconstruction.final.py` taken before each neuter). Every restore is `cp` from a backup followed by `cmp`; no `git checkout`, `restore` or `stash`. `$V` is the orchestrator's pinned venv python, all runs from `analytics-service/`.

### Task 1 behaviour tests: `job_worker.py` at BASE

Edit: `cp $B/job_worker.base.py services/job_worker.py`. Command: `$V -m pytest tests/test_paginate_277_06.py -q -p no:cacheprovider`.

RED:
```
E       AssertionError: the diff saw 1000 DB fills of 2500 (max_rows = 1000): every fill past the cut would be reported as missing in the DB
E       AssertionError: [{'kind': 'missing_in_db', 'exchange_fill_id': 'fill-001000', ...
E       assert 1500 == 0   (discrepancy_count of the real diff over matching fill sets)
E       assert 1000 == 50000
E       Failed: DID NOT RAISE PaginatedSelectTruncated
FAILED ...::test_the_reconcile_diff_receives_every_db_fill_past_the_1000_row_cap
FAILED ...::test_the_reconcile_of_matching_fills_reports_no_phantom_discrepancy_past_the_cap
FAILED ...::test_every_fills_page_carries_the_strategy_fill_and_window_predicates
FAILED ...::test_a_fill_set_at_the_50000_row_ceiling_is_read_whole
FAILED ...::test_a_fill_set_past_the_50000_row_ceiling_fails_loud_instead_of_diffing_a_cut_set
5 failed in 34.08s
```
Restore: `cp $B/job_worker.t1fixed.py services/job_worker.py`, `cmp` printed `CMP-OK` (empty diff). GREEN: `5 passed in 60.71s`.

### Task 2 behaviour tests: `job_worker.py` with only Task 1 fixed

Edit: `cp $B/job_worker.t1fixed.py services/job_worker.py` (BASE plus the Task 1 fix; the three Task 2 sites are at BASE).

RED:
```
E       AssertionError: 550 portfolios alerted of 1049; the portfolio list was cut at max_rows = 1000, so the rest were never alerted
E       AssertionError: a count-only read must not transfer alert rows
FAILED ...::test_a_reconcile_alert_reaches_every_portfolio_holding_the_strategy_past_the_cap
FAILED ...::test_the_existing_alert_read_runs_in_chunks_of_200_ids_each_with_the_tenant_predicates
FAILED ...::test_a_chunk_of_existing_alerts_is_itself_paged
FAILED ...::test_the_intro_snapshot_counts_alerts_with_head_and_moves_no_rows
4 failed, 5 passed in 19.80s
```
(the chunk test fails with `assert [450] == [200, 200, 50]`, the paging test with `assert [None] == [(0, 999), (1000, 1999)]`, the head test with `assert False is True` on `FakeRead.head`.) Restore: `cp $B/job_worker.t2fixed.py services/job_worker.py`, `cmp` `CMP-OK`. GREEN: `9 passed in 16.88s`.

### Task 3 behaviour test: `equity_reconstruction.py` at BASE

Edit: `cp $B/equity_reconstruction.base.py services/equity_reconstruction.py`. Same command.

RED:
```
E       AssertionError: 1000 closes of 2500 (max_rows = 1000)
FAILED tests/test_paginate_277_06.py::test_every_cached_close_of_the_window_is_read_past_the_1000_row_cap
1 failed, 10 passed
```
Restore: `cp $B/equity_reconstruction.final.py services/equity_reconstruction.py`, `cmp` `CMP-OK`. GREEN: `68 passed in 18.56s` over the Task 3 command files.

### Census gate, `pending/277-06.txt` deleted

Neuter 1: `cp $B/job_worker.base.py services/job_worker.py`. Command: `$V -m pytest tests/test_unbounded_select_census.py::test_the_live_tree_is_fully_accounted -q -p no:cacheprovider`.
RED (`1 failed in 38.30s`), four findings, one per job_worker site:
```
UNACCOUNTED analytics-service/services/job_worker.py:18407 table=trades function=_load_db_fills#1 verdict=LIMIT_OVER_CAP rows=50000: the read asks for 50000 rows but PostgREST returns at most 1000, ...
UNACCOUNTED analytics-service/services/job_worker.py:18555 table=portfolio_strategies function=_load_portfolio_ids#1 verdict=UNBOUNDED. Remedies: ...
UNACCOUNTED analytics-service/services/job_worker.py:18586 table=portfolio_alerts function=_load_existing_alerts#1 verdict=UNBOUNDED. Remedies: ...
UNACCOUNTED analytics-service/services/job_worker.py:18891 table=portfolio_alerts function=_count_alerts#1 verdict=UNBOUNDED. Remedies: ...
```
Restore: `cp $B/job_worker.final.py services/job_worker.py`, `cmp` `CMP-OK`. GREEN: `1 passed in 35.74s`.

Neuter 2: `cp $B/equity_reconstruction.base.py services/equity_reconstruction.py`. Same command.
RED (`1 failed in 47.30s`): `UNACCOUNTED analytics-service/services/equity_reconstruction.py:295 table=token_price_history function=_sel#1 verdict=UNBOUNDED. Remedies: ...`
Restore: `cp $B/equity_reconstruction.final.py services/equity_reconstruction.py`, `cmp` `CMP-OK`. GREEN: `1 passed in 30.90s`.

(The two gate runs were taken at the tree state of the Task 3 commit minus one later comment-only reword in `job_worker.py`, which removed the literal `.limit(50_000)` text from a comment so the acceptance grep reads 0; the census and the 242-test run were repeated after it.)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `tests/test_price_rule.py` recording table lacked `order` and `range`**
- **Found during:** Task 3 full-suite run
- **Issue:** `_RecordingTable` (not in the plan's `files_modified`) had no `order` or `range`, so the paged `_read_cached_prices` raised `AttributeError`, swallowed by the read-failure arm into `{}`; `test_price_rule_coingecko_cache_not_stale` then saw `{}` instead of `{'2026-06-02': 0.0009}`.
- **Fix:** added `order` (no-op) and `range` (slices the stored rows) to the mock; the assertion is untouched.
- **Files modified:** `analytics-service/tests/test_price_rule.py`
- **Commit:** `da8b9cfd6`

**2. [Test double] `FakeRead` carries no `in_` filter**
- The chunk-size test needs the `in_` list of each builder. The test file's `_Db`/`_WriteQuery` subclass records it in an `in_log` instead of changing the shared `fake_postgrest.py` (owned by 277-16).

Existing mocks in `test_job_worker_reconcile_audit.py`, `test_bybit_reconcile.py`, `test_job_worker.py` and `test_equity_reconstruction.py` did not need migration: the first and third replace `db_execute` or stop before the loaders, `test_bybit_reconcile.py` exercises `scripts/bybit_reconcile.py`, and `test_equity_reconstruction.py`'s own fake already serves `range` and `order`. They are therefore unmodified despite being listed.

## Open

- Full suite was not re-run end to end after the one-file `test_price_rule.py` mock fix (see Verification).
- `PaginatedSelectTruncated` from the reconcile job is not mapped to a named job outcome; it takes the worker's existing generic failure classification, as the plan specified ("existing failure path").

## Known Stubs

None.

## Threat Flags

None. T-277-11 and T-277-12 are mitigated as planned (`hard_cap_pages=50` plus 2500- and 50,001-fill tests; 200-id slices with per-page `alert_type` and `acknowledged_at` predicates asserted).

## Self-Check: PASSED

Created `analytics-service/tests/test_paginate_277_06.py` exists; commits `073ff192a`, `d5e56586d`, `da8b9cfd6` are ancestors of HEAD; `pending/277-06.txt` absent.
