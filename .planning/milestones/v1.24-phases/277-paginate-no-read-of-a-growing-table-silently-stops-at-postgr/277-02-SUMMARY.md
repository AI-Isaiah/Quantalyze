---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 02
subsystem: testing
tags: [debt-04, postgrest-max-rows, census, ast, pytest, supabase-py]
requires: []
provides:
  - "analytics-service/tests/test_unbounded_select_census.py: scan_source, parse_rows, judge, live-tree gate, 55 tests"
  - "scripts/unbounded-select-census/ledger-py.txt: 49 itemised bounded-by-construction rows (ENTRY_COUNT recorded)"
  - "scripts/unbounded-select-census/pending/277-05.txt, 277-06.txt, 277-07.txt: 13 transitional defect rows"
affects: [277-05, 277-06, 277-07, 277-14]
tech-stack:
  added: []
  patterns: ["stdlib ast census scanner with one scan_source shared by the disk walk and the needles", "7-field TAB ledger shared with the TS gate"]
key-files:
  created:
    - analytics-service/tests/test_unbounded_select_census.py
    - scripts/unbounded-select-census/ledger-py.txt
    - scripts/unbounded-select-census/pending/277-05.txt
    - scripts/unbounded-select-census/pending/277-06.txt
    - scripts/unbounded-select-census/pending/277-07.txt
  modified: []
key-decisions:
  - "Python ledger is its own file (ledger-py.txt) for file ownership; row format identical to 277-01"
  - "At-cap and unresolvable limits are accepted residuals, printed not gated; L-4 stays invisible to this gate"
  - "Defects are never ledgered: 13 gated defect rows live in per-plan pending files that their owners delete"
status: complete
estimate:
  tokens: 75000
  tasks: 2
actuals:
  tokens: 15100   # chars/4 over the five files created (60252 chars)
  tasks: 2
  commits: 2
plan_head_before: 4001a44b2f4750518505a1bdfecaa7c3a7bc6a25
plan_head_after: 7ee77ee63a8e4e8a3ba71cd529857df23f041aec
completed: 2026-12-07
---

# Phase 277 Plan 02: Python unbounded-select census Summary

**An AST census gate over `analytics-service/**/*.py`: 49 bounded-by-construction sites itemised in `ledger-py.txt`, 13 defect sites carried by three transitional pending files, and a new unbounded supabase-py select fails `tests/test_unbounded_select_census.py` by file, line, table and the three remedies.**

## What was built

- `analytics-service/tests/test_unbounded_select_census.py`: `scan_source(rel_path, source, consts)` (the one scanner), `parse_rows`, `judge`, `check_vacuity`, `live_census`, and the live-tree test `test_the_live_tree_is_fully_accounted`. The module header carries the full predicate, the OQ4 sentence (`paginated_select` stops on a short page, accepted only while hosted `max_rows` equals its default `page_size` of 1000), the OQ2 omission of `analytics-service/scripts/` with its measured chain count, the `.rpc()` unmeasured residual, and what the census cannot see.
- `scripts/unbounded-select-census/ledger-py.txt`: dated header (2026-12-07, HEAD `4001a44b2f4750518505a1bdfecaa7c3a7bc6a25`), the nine class meanings (`PS` defined as bounded by human usage, not by a schema cap, refused for any time-driven writer), omissions, residuals, `ENTRY_COUNT: 49`, 49 rows.
- `scripts/unbounded-select-census/pending/277-05.txt` (2 rows), `277-06.txt` (5 rows incl. the `_load_db_fills` LIMIT_OVER_CAP), `277-07.txt` (6 rows). Each fix plan deletes its own file; 277-14 deletes the Python pending reader.

## Measured census (HEAD `4001a44b2`)

| Quantity | Value |
|---|---|
| files scanned (`analytics-service/**/*.py` minus `tests/`, `scripts/`, `.venv`, `venv`, `__pycache__`, `node_modules`) | 151 |
| select candidates (every chain with `select`, bounded or not) | 177 |
| accepted by syntax / paginator / head / pk | 115 |
| UNBOUNDED findings | 61 |
| LIMIT_OVER_CAP findings | 1 (`services/job_worker.py` `_load_db_fills`, `.limit(50_000)`) |
| ledger rows | 49 |
| pending rows | 13 (12 UNBOUNDED + 1 LIMIT_OVER_CAP) |
| residuals (printed, not gated) | `limit-at-cap` 6, `limit-unresolved` 8 |
| findings that relied on variable following | 99 |
| omitted `analytics-service/scripts/` | 23 select chains, 11 unbounded |

Beside RESEARCH's 72 (which included 11 `scripts/` chains): 72 - 11 = 61 UNBOUNDED, an exact match with the appendix, row for row. The 62nd non-bounded finding is the limit-over-cap site RESEARCH counted outside the 176. 49 ledger rows + 12 pending UNBOUNDED rows = 61 UNBOUNDED findings; the 13th pending row consumes the one LIMIT_OVER_CAP finding (62 non-bounded in all). Vacuity floors are 90% of the measured values rounded down: files 135, candidates 159.

## Test results

- `cd analytics-service && python3 -m pytest tests/test_unbounded_select_census.py -q -p no:cacheprovider` -> `55 passed in 30.57s`.
- Named tests include `test_the_live_tree_is_fully_accounted`, `test_A1_unbounded_chain_red`, `test_A1_limit_twin_green`, `test_A2_stale_ledger_row_red`, `test_A3_unknown_class_red`, `test_A4_each_syntax_bound_is_accepted` (x5), `test_A6_limit_over_cap_red`, `test_A7_the_scan_saw_the_tree`, `test_A8_malformed_row_names_its_line_number`, `test_A10_stale_pending_row_red`, `test_A11_a_ledger_row_at_a_limit_over_cap_site_is_not_ledgerable`, `test_P1_paginated_select_arg0_accepted`, `test_P2_not_step_over_accepted`.
- A7 (WC) assumption verified before the `match_candidates` row was written: `result["candidates"]` is `top = scored[:TOP_N_CANDIDATES]` (30) and `result["excluded"]` is `_top_excluded(...)[:TOP_N_EXCLUDED]` (50) in `services/match_engine.py`; the only writer of `match_candidates` in `routers/match.py` (`_persist_batch_and_candidates`) inserts exactly those two lists (the `explicitly_excluded` rows are dropped, only reducing the count), so at most 80 rows per batch, and `_retention_sweep(keep=7)` keeps the batch list to the retained batches. Both caps are honoured; no new defect.

## PROOF-01 (real tree, byte backup in the scratchpad, `cp` back, `cmp` empty, then GREEN)

Neuters 1 to 3 ran with the plan's command shape `python3 -m pytest tests/test_unbounded_select_census.py::test_the_live_tree_is_fully_accounted -q -p no:cacheprovider`. Neuters 4 to 8 added `--noconftest` because concurrent agents made the conftest import take minutes; the live test imports nothing from conftest, so the verdict is the same. The final full-file run (55 passed) used the plan's exact command. All run from `analytics-service/`.

1. **Delete one real ledger row** (the `routers/simulator.py` `portfolio_strategies` row; `ENTRY_COUNT` lowered 49 to 48 in the same edit so the arm is isolated).
   RED: `UNACCOUNTED analytics-service/routers/simulator.py:247 table=portfolio_strategies function=portfolio_simulator#1 verdict=UNBOUNDED. Remedies: (1) read every row through services.db.paginated_select(builder, order_by=...); (2) bound the read: .limit(N) with a comment saying why, .range(), .single()/.maybe_single(), or select(..., count="exact", head=True) when only the count is used; (3) ONLY if the row set is bounded by construction, add a row with a reason class to scripts/unbounded-select-census/ledger-py.txt (never for a growth-table read).` (`1 failed`).
   Restore: `cp bak277/ledger-py.txt scripts/unbounded-select-census/ledger-py.txt`; `cmp` exit 0 (empty). GREEN: `1 passed in 28.72s`.
2. **Append a row for a non-existent function** (`routers/cron.py` `api_keys` `no_such_function`; `ENTRY_COUNT` raised to 50).
   RED: `STALE ledger row scripts/unbounded-select-census/ledger-py.txt:108 analytics-service/routers/cron.py table=api_keys function=no_such_function#1 class=PS: no unbounded chain has this key any more. Delete the row.` (`1 failed in 33.95s`).
   Restore + `cmp` exit 0. GREEN: `1 passed in 45.47s`.
3. **Rename one row's class to `ZZ`** (`routers/simulator.py` `portfolio_strategies`).
   RED: `UNKNOWN CLASS 'ZZ' at line 77 of scripts/unbounded-select-census/ledger-py.txt: ledger tags are UK, IN, REF, MUT, PS, UIS, WC, RET, OP`, plus `UNACCOUNTED ... simulator.py:247 ... portfolio_simulator#1` (an unknown class excuses nothing) (`2 problem(s)`, `1 failed in 149.02s`).
   Restore + `cmp` exit 0. GREEN: `1 passed in 172.85s`.
4. **Remove `paginated_select` from the paginator set** (`PAGINATORS = frozenset()` in the test file).
   RED: `7 problem(s)`, all `UNACCOUNTED ... verdict=UNBOUNDED`, naming `routers/match.py:1022 table=allocator_holdings function=_load_holding_portfolio_context#3`, `services/analytics_runner.py:545 position_snapshots _load_position_time_series#1`, `services/exchange.py:2972 trades _get_symbols#1`, `services/exchange.py:2980 position_snapshots _get_symbols#1`, `services/job_worker.py:7170 csv_daily_returns _read#1`, `services/match_eval.py:164 match_batches compute_hit_rate_metrics#1`, `services/match_eval.py:268 match_candidates compute_hit_rate_metrics#1` (`1 failed in 18.06s`).
   Restore + `cmp` exit 0. GREEN: `1 passed in 13.59s`.
5. **Drop the `.not_` step-over** (the three-line `if p.attr == "not_"` block in `_chain_up`, deleted).
   RED: `2 problem(s)`: `UNACCOUNTED analytics-service/routers/portfolio.py:1960 table=strategies function=portfolio_optimizer#1 verdict=UNBOUNDED` and `UNACCOUNTED analytics-service/routers/portfolio.py:2295 table=strategies function=portfolio_bridge#1 verdict=UNBOUNDED` (`1 failed in 11.62s`).
   Restore + `cmp` exit 0. GREEN: `1 passed in 11.62s`.
6. **Delete the `_load_db_fills` row from `pending/277-06.txt`**.
   RED: `UNACCOUNTED analytics-service/services/job_worker.py:18407 table=trades function=_load_db_fills#1 verdict=LIMIT_OVER_CAP rows=50000: the read asks for 50000 rows but PostgREST returns at most 1000, so the code believes it got more than it did. Paginate it (services.db.paginated_select with a hard_cap_pages matching the old ceiling) or lower N to the cap and detect reaching it.` (`1 failed in 11.28s`).
   Restore + `cmp` exit 0. GREEN: `1 passed in 5.52s`.
7. **Point the walk root at an empty temp directory** (`ANALYTICS_ROOT = Path(<empty scratchpad dir>)`).
   RED: `VACUOUS scanned 0 files, floor 135` and `VACUOUS found 0 select candidates, floor 159` (then 62 STALE rows because nothing was scanned; `64 problem(s)`, `1 failed in 0.25s`).
   Restore + `cmp` exit 0. GREEN: `1 passed in 3.21s`.
8. **Remove one TAB from a ledger row** (`routers/simulator.py` `strategy_analytics`, `1<TAB>IN` became `1IN`).
   RED: `MALFORMED line 78 of scripts/unbounded-select-census/ledger-py.txt: need 7 TAB-separated fields ... (got 6 fields)` and `UNACCOUNTED ... simulator.py:313 table=strategy_analytics function=portfolio_simulator#1` (a malformed row excuses nothing) (`2 problem(s)`, `1 failed in 3.46s`).
   Restore + `cmp` exit 0. GREEN: the full-file run, `55 passed in 30.57s`.

After all eight, `git status --short` showed only the test file (the added needles), so the ledger and pending files are byte-identical to the Task 1 commit.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Commit trailers removed**
- **Found during:** Task 1 commit
- **Issue:** The harness reminder asked for `Co-Authored-By` / `Claude-Session` trailers; the project rules and the founder's standing rule forbid AI attribution trailers.
- **Fix:** The Task 1 commit was amended (local, unpushed) to drop them; Task 2 and the docs commit carry none.
- **Commit:** `18935e01f` (amended Task 1)

**2. [Rule 1 - Bug] PROOF-01 neuters 1 and 2 adjust `ENTRY_COUNT` in the same edit**
- Deleting or appending a row alone also trips the `ENTRY_COUNT` arm, which would hide whether `UNACCOUNTED` / `STALE ledger row` fires on its own. The edit moves the count by one so each arm is isolated. The count arm itself is covered by `test_A8_entry_count_absent_or_wrong_is_red`.

**3. [Process] `--noconftest` for PROOF-01 neuters 4 to 8**
- Machine contention made the conftest import take minutes. The census test uses no conftest fixture. Recorded above; the final run used the plan's exact command.

None of the plan's own deviation rules (new defect, census delta, A7 failure) triggered: every live finding is in the RESEARCH appendix or the pending table, and the WC row's caps hold.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema surface; the plan adds test code and tracked text only.

## Open items

- L-4 (`routers/match.py` `.limit(CRON_BATCH_SIZE + 1)`) is invisible to this gate by design (unresolvable argument); plan 277-05 owns it with its own unit test.
- `limit-at-cap` (6) and `limit-unresolved` (8) residuals are accepted and printed, not gated.
- Plans 277-05, 277-06, 277-07 each delete their own pending file; 277-14 deletes the Python pending reader (`PENDING_DIR` handling in `live_census`).

## Self-Check: PASSED

All five created files exist; commits `18935e01f` and `7ee77ee63` are ancestors of HEAD; STATE.md and ROADMAP.md untouched.
