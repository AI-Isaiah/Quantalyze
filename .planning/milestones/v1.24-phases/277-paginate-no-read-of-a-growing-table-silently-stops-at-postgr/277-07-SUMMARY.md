---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 07
subsystem: analytics-service
tags: [debt-04, postgrest-max-rows, paginated-select, cron-sync, position-reconstruction, fakedb]
requires:
  - phase: 277
    provides: "277-02 Python census gate with pending rows; 277-16 FakeDb is_, gt, count and head"
provides:
  - "cron_sync reads every connected active key and every portfolio_strategies row of each 50-strategy chunk"
  - "position reconstruction reads every fill (total order timestamp, id) and every daily snapshot"
  - "rebalance-drift alert reads every weight snapshot newest-first; OKX archive-fills cooldown reads every recent chained job"
key-files:
  created:
    - analytics-service/tests/test_paginate_277_07.py
  modified:
    - analytics-service/routers/cron.py
    - analytics-service/services/position_reconstruction.py
    - analytics-service/routers/portfolio.py
    - analytics-service/services/okx_archive_fills_chain.py
    - analytics-service/tests/test_cron_router.py
    - analytics-service/tests/test_cron_sync_timeout_budget.py
    - analytics-service/tests/test_position_reconstruction.py
    - analytics-service/tests/test_position_reconstruction_edges.py
    - analytics-service/tests/test_position_reconstruction_funding.py
    - analytics-service/tests/test_portfolio_router_logic.py
    - analytics-service/tests/test_okx_archive_fills_chain.py
    - analytics-service/tests/test_metrics_minigolden.py
    - analytics-service/tests/test_analytics_runner.py
  deleted:
    - scripts/unbounded-select-census/pending/277-07.txt
key-decisions:
  - "Every read keeps its filters byte-stable and loses only its own .order(...); paginated_select re-applies it from order_by, a total order taken from baseline.sql"
  - "cron_sync's 50-id chunk loop stays (it bounds the URL); each chunk's read is paged"
requirements-completed: [DEBT-04]
status: complete
estimate:
  tokens: 95000
  tasks: 3
actuals:
  tokens: 11000   # chars/4 over the diff (633 insertions, 78 deletions, about 44k chars)
  tasks: 3
  commits: 4
base_sha: 63d335271b571241bb26433dcfefd26ac624ae29
plan_head_before: 63d335271b571241bb26433dcfefd26ac624ae29
plan_head_after: 69e016443fb3f2ffb9e78d169d28a5052726a96f
completed: 2026-12-08
---

# Phase 277 Plan 07: cron sync, position reconstruction, drift and OKX cooldown pagination Summary

**The cron tick, its portfolio fan-out, position reconstruction, the rebalance-drift alert and the OKX cooldown can no longer be silently cut at PostgREST's 1000-row response, and each fix is proven by a test that fails on the pre-fix code.**

BASE_SHA = `63d335271b571241bb26433dcfefd26ac624ae29`.

## What was built

- `routers/cron.py` `cron_sync`: the `api_keys` read is `paginated_select(... .eq("is_active", True).is_("disconnected_at", "null"), order_by=(("id", False),))` inside the existing `try`, so any failure (including `PaginatedSelectTruncated`) still answers 500 `cron_sync: api_keys SELECT failed: <ExcName>`. Each 50-strategy `portfolio_strategies` chunk is paged, ordered `(portfolio_id, strategy_id)` (the composite primary key). The chunk size and the A3-03 partial-accumulator contract are unchanged.
- `services/position_reconstruction.py`: `_fetch_fills` returns `paginated_select(...)` ordered `(timestamp, id)`; `_fetch_snapshots` is paged ordered `(snapshot_date, symbol, side)`, the columns of `position_snapshots_unique_per_day` after `strategy_id`. The `APIResponse` re-assertion is no longer needed for these two reads; the sibling reads keep theirs.
- `routers/portfolio.py` `_generate_rebalance_drift_alert`: `weight_snapshots` paged, ordered `snapshot_date desc, id desc`, so the keep-first-per-strategy loop sees every strategy's true latest row.
- `services/okx_archive_fills_chain.py` `_read_recent_jobs`: `compute_jobs` paged, ordered by `id`.
- `tests/test_paginate_277_07.py` (9 tests, FakeDb at `max_rows = 1000`): 2500 keys plus 300 disconnected/inactive; every page carries `is_active` and `disconnected_at IS NULL`; the 500 envelope; 1200 portfolios in one chunk; 2500 fills (BTC opened by fill 1, closed by fill 2500); same-timestamp fills matched in id order; 1500 snapshots; 1400 weight snapshots (one strategy's newest row past the first 1000); 1200 compute jobs where only the last counts.
- `pending/277-07.txt` deleted with `git rm`; `ledger-py.txt` unchanged against BASE.

## Commits

| Task | Commit | Message |
|---|---|---|
| 1 (tracer) | `70130f3fe` | fix(277-07): the cron sync tick reads every connected key and every portfolio link past the 1000-row cap |
| 2 | `cd654b34c` | fix(277-07): position reconstruction reads every fill and every snapshot in a total order |
| 3 | `b93105e8b` | fix(277-07): drift weights and the OKX cooldown read are paged; the pending file is deleted |
| deviation | `69e016443` | test(277-07): migrate the minigolden and analytics-runner mocks to the paged read shape |

## Verification

- Strict mypy, CI's exact command from `analytics-service/`: `Success: no issues found in 151 source files` (run after the last code change).
- Task 1 command (plan files + `test_unbounded_select_census.py`): `269 passed`. Task 2 command: `199 passed`. Task 3 command: `194 passed`.
- Full suite end to end AFTER the last change, `python -m pytest -n auto --dist loadgroup -q -p no:cacheprovider` (pinned venv, Python 3.12.13): `18684 passed, 104 skipped, 2 xfailed, 959 warnings in 508.45s`. 0 failed.
- Acceptance: `grep -c paginated_select` cron.py 2+ (import plus two calls), position_reconstruction.py 2+, portfolio.py 1+, okx_archive_fills_chain.py 1+; `pending/277-07.txt` absent; `git diff --quiet BASE HEAD -- scripts/unbounded-select-census/ledger-py.txt` exits 0.

## PROOF-01

Byte backups in my own scratchpad directory `bak277-07/` (`*.base.py` from `git show BASE:<path>`, `*.fixed.py` taken before each neuter). Every restore is `cp` from the backup followed by `cmp`; no `git checkout`, `restore` or `stash`. All runs from `analytics-service/` with the pinned venv.

### Behaviour tests at BASE source

`routers/cron.py` at BASE (`pytest tests/test_paginate_277_07.py`):
```
E  AssertionError: the tick synced 1000 of 2500 connected keys (max_rows = 1000): every key past the cut is never synced, with no error
E  AssertionError: 1000 of 1200 portfolios entered the recompute: the chunk's portfolio_strategies read was cut at max_rows = 1000
FAILED ...::TestCronSyncKeySweep::test_the_tick_reads_every_connected_key_past_the_1000_row_cap
FAILED ...::TestCronSyncKeySweep::test_every_page_of_the_key_read_carries_the_connected_predicates
FAILED ...::TestCronSyncPortfolioFanOut::test_a_strategy_chunk_held_by_1200_portfolios_reaches_every_portfolio
3 failed, 1 passed
```
Restore `cp cron.fixed.py routers/cron.py`; `cmp` empty (CMP-OK).

`services/position_reconstruction.py` at BASE (`-k "Position or Exposure"`):
```
E  AssertionError: BTC positions ['open']: the closing fill is the 2500th and the read was cut at max_rows = 1000
E  AssertionError: assert ('short' == 'long' ...   (same-timestamp tie: BASE orders by timestamp only, sell stored first)
E  AssertionError: max gross exposure 1099.0: the newest 500 days were never read (the oldest 1000 top out at 1099)
3 failed, 4 deselected
```
Restore, `cmp` empty.

`routers/portfolio.py` at BASE (`-k Drift`): `FAILED ...::TestRebalanceDriftReadsEveryWeightSnapshot::test_a_strategy_whose_newest_snapshot_lies_beyond_the_first_1000_rows_is_judged` (`1 failed, 8 deselected`; the function swallows its own exceptions, so the failure is the "no alert" assertion). Restore, `cmp` empty.

`services/okx_archive_fills_chain.py` at BASE (`-k Okx`):
```
E  AssertionError: verdict 'enqueued': the job that counts toward the cooldown is the 1200th and the read was cut at max_rows = 1000, so a second rebuild was enqueued
FAILED ...::TestOkxCooldownReadsEveryRecentJob::test_the_one_job_that_counts_beyond_the_first_1000_still_cools_the_chain_down
1 failed, 8 deselected
```
Restore, `cmp` empty. GREEN after every restore (the Task verify runs above).

### Census gate (`tests/test_unbounded_select_census.py::test_the_live_tree_is_fully_accounted`, pending file already deleted)

Each source file in turn replaced by its BASE content (`--noconftest`, the live test imports nothing from conftest), `cp` back, `cmp`:

| Neutered file | RED finding(s) |
|---|---|
| `routers/cron.py` | `UNACCOUNTED ... cron.py:2306 table=api_keys function=cron_sync#1 verdict=UNBOUNDED`; `... cron.py:2644 table=portfolio_strategies function=cron_sync#1 verdict=UNBOUNDED` (`2 problem(s)`, `1 failed`) |
| `services/position_reconstruction.py` | `... :375 table=trades function=_fetch_fills#1`; `... :1801 table=position_snapshots function=_fetch_snapshots#1` (`2 problem(s)`) |
| `routers/portfolio.py` | `... :1615 table=weight_snapshots function=_generate_rebalance_drift_alert#1` (`1 problem(s)`) |
| `services/okx_archive_fills_chain.py` | `... :222 table=compute_jobs function=_read_recent_jobs#1` (`1 problem(s)`) |

Each followed by `RESTORED cmp-empty <path>`. Final GREEN: `tests/test_unbounded_select_census.py` `55 passed`. `git status --short` clean afterwards.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Test mocks outside the plan's file list broke on the paged read shape**
- **Found during:** the full-suite run after Task 3 (8 failed, 18676 passed).
- **Issue:** `tests/test_metrics_minigolden.py` (7 tests, `reconstruct_positions` fills chain) and `tests/test_analytics_runner.py::test_real_compute_exposure_metrics_derives_series_from_snapshots` mocked `.order().execute()`, which `paginated_select` no longer calls.
- **Fix:** migrated the mock chains to `order().order().range()` with a slicing `range` side effect, same assertions. No production change.
- **Files modified:** `analytics-service/tests/test_metrics_minigolden.py`, `analytics-service/tests/test_analytics_runner.py`
- **Commit:** `69e016443`

**2. [Process] No AI attribution trailers**
- The harness reminder asked for `Co-Authored-By` / `Claude-Session` trailers; the project rules and the founder's standing rule forbid them, so none were added.

**3. [Process] Plan-file tests not modified**
- `test_key_mode_linked_strategy_recompute.py`, `test_routers_audit_2026_05_17.py` and `test_position_reconstruction_fifo_flip.py` ran green unchanged, as the plan predicted.

### Notes

- TDD ordering: `tdd="true"` tasks, but each task is one commit with the fix and tests together; the RED evidence above is neuter-and-restore against BASE source, not a RED-first commit sequence.
- `test_okx_archive_fills_chain.py`'s `_Query` fake sorts with `r.get(col)` now (the cooldown read orders by `id`, which its job rows omit) and gained `range`.

## Known Stubs

None.

## Threat Flags

None. T-277-13 is mitigated as planned (the `is_active` and `disconnected_at IS NULL` predicates are asserted on every key page from the FakeDb read log; the 500 detail carries the exception class name only). T-277-14 is mitigated (total-order paging, tests prove the newest fills and snapshots are used).

## Self-Check: PASSED

`test_paginate_277_07.py` exists; `pending/277-07.txt` absent; commits `70130f3fe`, `cd654b34c`, `b93105e8b`, `69e016443` are ancestors of HEAD; STATE.md and ROADMAP.md untouched.
