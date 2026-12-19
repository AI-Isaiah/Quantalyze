---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 05
subsystem: analytics-service
tags: [debt-04, postgrest-max-rows, paginated-select, match-engine, fakedb]
requires:
  - phase: 277
    provides: "277-02 Python census gate with pending rows; 277-16 FakeDb filters, count and head"
provides:
  - "match candidate universe drains every published strategy through paginated_select"
  - "hit-rate decision window drains every sent_as_intro decision through paginated_select"
  - "_CRON_BATCH_SIZE_MAX = 999.0 clamp so the cron allocator page's probe row can arrive"
affects: [277-14]
key-files:
  created:
    - analytics-service/tests/test_paginate_277_05.py
  modified:
    - analytics-service/routers/match.py
    - analytics-service/services/match_eval.py
    - analytics-service/tests/test_match_load_candidate_universe_warning.py
    - analytics-service/tests/test_okx_unit_switch_readers.py
    - analytics-service/tests/test_match_router.py
  deleted:
    - scripts/unbounded-select-census/pending/277-05.txt
key-decisions:
  - "PaginatedSelectTruncated propagates out of _load_candidate_universe (a loud cron failure, never a partial universe); the eval endpoint already maps it to EVAL_WINDOW_TOO_LARGE"
  - "The L-4 clamp is pinned by an AST read of the module-level CRON_BATCH_SIZE assignment, because the module cannot be re-imported under another environment (no importlib.reload)"
requirements-completed: [DEBT-04]
status: complete
estimate:
  tokens: 70000
  tasks: 3
actuals:
  tokens: 4800   # chars/4 over the diff (14.2k chars new test file + ~5k chars of edits)
  tasks: 3
  commits: 4
base_sha: 0d04df986eb49bc8dc0b82d767d39790e2db0e4a
plan_head_before: 0d04df986eb49bc8dc0b82d767d39790e2db0e4a
plan_head_after: cb56acb6037a301d009cc51b212470cddab1bfe3
completed: 2026-12-07
---

# Phase 277 Plan 05: match engine pagination Summary

**The match candidate universe and the hit-rate decision window now drain every row through `paginated_select` instead of stopping at PostgREST's 1000-row response, and the cron batch knob can no longer be set to a size whose probe row cannot arrive.**

BASE_SHA = `0d04df986eb49bc8dc0b82d767d39790e2db0e4a`.

## What was built

- `routers/match.py` `_load_candidate_universe`: the `strategies_query` builder and its `demo_only` `.eq("is_example", True)` branch are unchanged; the read is now `paginated_select(strategies_query, order_by=(("id", False),), truncation_hint="match universe strategies")`. `PaginatedSelectTruncated` propagates.
- `services/match_eval.py` `compute_hit_rate_metrics`: `intros_query` (with its optional `.in_("allocator_id", ...)`) is drained with `paginated_select(..., order_by=(("created_at", False), ("id", False)), truncation_hint="match_eval sent_as_intro window")`. `match_decisions.id` is the uuid primary key, so the order is total.
- `routers/match.py` L-4: new module constant `_CRON_BATCH_SIZE_MAX = 999.0` beside `CRON_BATCH_SIZE`, passed as the clamp's upper bound. The page asks for `CRON_BATCH_SIZE + 1` rows and PostgREST returns at most 1000, so at a knob of 1000 `has_more` could never be true and a pass wrapped past every allocator beyond the first page.
- `tests/test_paginate_277_05.py` (11 tests, FakeDb at `max_rows = 1000`): complete universe of 2500; per-page `status` (and `is_example` in demo mode) read off `FakeDb.read_log` with the exact ranges `(0,999) (1000,1999) (2000,2999)`; demo universe of 1100 example rows drained over 2 pages with 15 unpublished example rows kept out; read error propagates; page-ceiling overflow raises `PaginatedSelectTruncated` (universe and eval window); hit-rate window of 2500 with and without `partner_tag`, with `decision` and the `created_at` lower bound on every page; the clamp (`"5000"` gives `999.0`, `int(max) + 1 <= 1000`); the AST pin that `CRON_BATCH_SIZE` is built with `_CRON_BATCH_SIZE_MAX`; and a driven `cron_recompute` with 1500 allocators, `CRON_BATCH_SIZE = 999`, `max_rows = 1000` that must return `partial` with `next_cursor` at the 999th allocator.
- `pending/277-05.txt` deleted with `git rm`; `ledger-py.txt` untouched.

## Commits

| Task | Commit | Message |
|---|---|---|
| 1 (tracer) | `fc22a2db3` | fix(277-05): the match universe reads every published strategy past the 1000-row cap |
| 1 follow-up | `08871f05a` | test(277-05): page the strategies mocks of test_match_router for the paged universe read |
| 2 | `dfc6f1fe6` | fix(277-05): page the hit-rate decision window and cap the cron batch size at 999 |
| 3 | `cb56acb60` | chore(277-05): delete the pending file |

## Verification

- Strict mypy, CI's exact command from `analytics-service/`: `Success: no issues found in 151 source files` (after Task 1, after Task 2, and at the end).
- `tests/test_paginate_277_05.py tests/test_match_eval.py tests/test_match_router.py tests/test_unbounded_select_census.py`: `234 passed`.
- Every other test file that calls `_load_candidate_universe` (10 files, listed under Deviations): `423 passed, 1 skipped`.
- Full suite `python -m pytest -n auto --dist loadgroup -q -p no:cacheprovider` (Python 3.12.13, quantstats 0.0.86): `18664 passed, 104 skipped, 2 xfailed, 959 warnings in 664.87s`, 0 failed, run with the final source and `pending/277-05.txt` deleted (the 18 quantstats-pin failures that plan 277-16 saw do not occur in the pinned venv).
- Acceptance greps at HEAD: `grep -c paginated_select routers/match.py` = 5 (>= 4); `grep -c _CRON_BATCH_SIZE_MAX routers/match.py` = 2 (>= 2); `grep -c "1.0, 1000.0))" routers/match.py` = 0; `grep -c paginated_select services/match_eval.py` = 5 (>= 4); `pending/277-05.txt` absent; `git diff --quiet BASE HEAD -- scripts/unbounded-select-census/ledger-py.txt` exits 0.

## PROOF-01

Byte backups in a directory of my own (`$B` below is the scratchpad's `bak277-05/`: `match.base.py`, `match_eval.base.py` taken at BASE before any edit; `match.t1fixed.py`, `match.t2fixed.py`, `match.final.py`, `match_eval.fixed.py`, `match_eval.final.py` taken before each neuter). Every restore is `cp` from a backup followed by `cmp`; no `git checkout`, `restore` or `stash`. `$V` is the orchestrator's venv python, all runs from `analytics-service/`.

### Behaviour tests, Task 1 (tracer): `routers/match.py` at BASE

Edit: `cp $B/match.base.py routers/match.py`. Command: `$V -m pytest tests/test_paginate_277_05.py tests/test_match_load_candidate_universe_warning.py tests/test_okx_unit_switch_readers.py -q -p no:cacheprovider -k "<Task 1 tests>"`.

RED:
```
E       AssertionError: universe holds 1000 strategies, expected 2500 (max_rows = 1000)
E       assert 1000 == 2500
E       Failed: DID NOT RAISE PaginatedSelectTruncated
FAILED tests/test_paginate_277_05.py::test_the_universe_holds_every_published_strategy_past_the_1000_row_cap
FAILED tests/test_paginate_277_05.py::test_every_strategies_page_carries_the_published_predicate
FAILED tests/test_paginate_277_05.py::test_the_demo_universe_holds_every_example_strategy_and_no_other
FAILED tests/test_paginate_277_05.py::test_a_universe_that_reaches_the_page_ceiling_raises_instead_of_returning_a_partial_set
FAILED tests/test_match_load_candidate_universe_warning.py::...::test_warns_on_malformed_start_date_and_includes_strategy_id
FAILED tests/test_okx_unit_switch_readers.py::test_match_router_loaders_read_the_switched_row_as_usd_without_a_unit
6 failed, 9 passed
```
(The last two fail on BASE only because their mocks were migrated to the paged chain; they are not behaviour proofs. The error-propagation test passes on BASE by design: "propagates as before".)
Restore: `cp $B/match.t1fixed.py routers/match.py`, `cmp` printed `CMP-OK` (empty diff). GREEN: `70 passed` over the Task 1 files plus the census gate.

### Behaviour tests, Task 2 neuter A: `services/match_eval.py` at BASE

Edit: `cp $B/match_eval.base.py services/match_eval.py`. Command: `$V -m pytest tests/test_paginate_277_05.py -q -p no:cacheprovider`.

RED:
```
E       AssertionError: hit-rate window saw 1000 intros, expected 2500 (max_rows = 1000)
E       Failed: DID NOT RAISE PaginatedSelectTruncated
FAILED ...::test_the_hit_rate_window_counts_every_sent_as_intro_decision_past_the_1000_row_cap
FAILED ...::test_the_partner_scoped_hit_rate_window_counts_every_decision_of_its_allocators
FAILED ...::test_a_hit_rate_window_that_reaches_the_page_ceiling_raises_instead_of_a_partial_count
3 failed, 8 passed
```
Restore: `cp $B/match_eval.fixed.py services/match_eval.py`, `cmp` `CMP-OK`. GREEN: `234 passed` (Task 2 command).

### Behaviour tests, Task 2 neuter B: the clamp constant raised to 1000.0

Edit: `sed -i '' 's/^_CRON_BATCH_SIZE_MAX = 999.0$/_CRON_BATCH_SIZE_MAX = 1000.0/' routers/match.py`. Command as above.

RED:
```
E       assert 1000.0 == 999.0
E       AssertionError: a page of 1000 of 1500 allocators must report more to come: {'status': 'ok', 'processed': 1000, 'skipped': 0, 'failed': 0, 'retention_deleted': 0, 'duration_s': 0.04, 'next_cursor': None}
E       assert 'ok' == 'partial'
FAILED ...::test_the_batch_size_clamp_tops_out_at_999_so_the_probe_row_can_arrive
FAILED ...::test_a_maximum_size_allocator_page_still_reports_that_more_allocators_remain
2 failed, 9 passed
```
This is the L-4 failure itself: at 1000 the pass reports `ok` with `next_cursor: None` and 500 allocators never processed. Restore: `cp $B/match.t2fixed.py routers/match.py`, `cmp` `CMP-OK`.

### Behaviour tests, Task 2 neuter C: the clamp's upper bound back to the literal

Edit: `sed -i '' 's/1.0, _CRON_BATCH_SIZE_MAX))$/1.0, 1000.0))/' routers/match.py` (the BASE line).

RED:
```
E       AssertionError: the MATCH_ENGINE_CRON_BATCH_SIZE clamp must end at _CRON_BATCH_SIZE_MAX
FAILED ...::test_the_module_level_batch_size_uses_that_clamp
1 failed, 10 passed
```
Restore: `cp $B/match.t2fixed.py routers/match.py`, `cmp` `CMP-OK`.

### Census gate (Task 3), with `pending/277-05.txt` deleted

Neuter 1: `git show 0d04df986eb49bc8dc0b82d767d39790e2db0e4a:analytics-service/routers/match.py > analytics-service/routers/match.py` (`cmp` against `$B/match.base.py` printed `base-bytes-match`). Command: `$V -m pytest tests/test_unbounded_select_census.py::test_the_live_tree_is_fully_accounted -q -p no:cacheprovider`.
RED: `UNACCOUNTED analytics-service/routers/match.py:419 table=strategies function=_load_candidate_universe#1 verdict=UNBOUNDED. Remedies: (1) read every row through services.db.paginated_select(builder, order_by=...); ...` (`1 failed in 28.48s`).
Restore: `cp $B/match.final.py routers/match.py`, `cmp` `CMP-OK`. GREEN: `1 passed in 24.52s`.

Neuter 2: `cp $B/match_eval.base.py services/match_eval.py` (`git diff --quiet BASE -- services/match_eval.py` exit 0, so it is the BASE content). Same command.
RED: `UNACCOUNTED analytics-service/services/match_eval.py:72 table=match_decisions function=compute_hit_rate_metrics#1 verdict=UNBOUNDED. Remedies: ...` (`1 failed in 64.39s`).
Restore: `cp $B/match_eval.final.py services/match_eval.py`, `cmp` `CMP-OK`. GREEN: `1 passed in 65.43s`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Three more test files carried strategies mocks that the paged read broke**
- **Found during:** Task 2 verify run (`tests/test_match_router.py`, listed in the plan's `files_modified`), after Task 1 was committed. The Task 1 verify list named only `test_match_load_candidate_universe_warning.py` and `test_okx_unit_switch_readers.py`.
- **Issue:** 8 tests in `test_match_router.py` failed after the Task 1 change: two hand-rolled `_FakeTable` classes lacked `order`/`range`, and three MagicMock chains were wired for `.eq().execute()` only.
- **Fix:** the two fakes gained `order` and `range` returning self; the MagicMock chains gained `.order().range()`. Every assertion keeps its intent (analytics chunking, coverage escalation, select string, native units, daily returns). Committed separately as `08871f05a` because Task 1 was already committed. Between `fc22a2db3` and `08871f05a` `test_match_router.py` was red at HEAD.
- **Files:** `analytics-service/tests/test_match_router.py`.

**2. [Process] No `python3` system interpreter**
- The plan's verify commands say `python3 -m pytest`; the orchestrator pinned the venv (`$V`), used throughout.

**3. [Process] Commit trailers omitted**
- The harness reminder asks for `Co-Authored-By` and `Claude-Session` trailers; the project rules and the founder's standing rule forbid AI attribution trailers, so none were written.

### Not deviations, recorded for the reader

- No existing `test_match_eval.py` mock needed migrating: its `_passthrough_chain` already serves `.order().range()`.
- The Task 1 test file was committed trimmed to the Task 1 tests (5) and grew to 11 in Task 2, so each commit is green.
- Ten other test files that call `_load_candidate_universe` (`test_feedback_engine`, `test_job_worker`, `test_match_book_join_e2e`, `test_match_integration`, `test_match_holding_returns`, `test_match_reason_record_gate`, `test_match_router_asset_class`, `test_status_contract_match_sim_portfolio`, `test_wealth_returns_router_method`, `test_match_router`) were run together: `423 passed, 1 skipped`.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path, file access or schema surface. T-277-09 is mitigated (total order, `PaginatedSelectTruncated` at the ceiling, per-page `status`/`decision` predicates asserted from the FakeDb read log, tests RED on the pre-fix code). T-277-10 is mitigated (clamp 999, unit test on the clamp and a driven cron page).

## Open items

- `[Residual, by design]` L-4 stays invisible to the census gate (its limit argument is not statically resolvable); the clamp is pinned by `test_the_module_level_batch_size_uses_that_clamp` and the driven cron test instead.
- `MATCH_ENGINE_CRON_BATCH_SIZE` set above 999 in a deployed environment is now clamped to 999 with the existing `clamped to` warning; any operator who set exactly 1000 gets 999.
- Plan 277-14 still owns deleting the Python pending reader (`PENDING_DIR` handling in `live_census`); `pending/` still holds files for plans 06 to 12 and 15.

## Self-Check: PASSED
