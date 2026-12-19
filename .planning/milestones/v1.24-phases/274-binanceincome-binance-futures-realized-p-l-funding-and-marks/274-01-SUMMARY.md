---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
plan: 01
subsystem: analytics-service
tags: [binance, income, pagination, walker, proof-01]
status: complete

requires: []
provides:
  - BINANCE_INCOME_REACH_DAYS (85), BINANCE_INCOME_WINDOW_DAYS (7), BINANCE_INCOME_LIMIT (1000), BINANCE_INCOME_WINDOW_REQUEST_CAP (200)
  - binance_income_walk_start_ms, walk_binance_income
  - BinanceIncomeCeilingExceeded (PaginationCeilingExceeded), BinanceIncomeDeadlineReached, BinanceIncomeReplyMalformed
  - tests/_binance_income.py BinanceIncomeVenue and income_row
affects: [274-03, 274-04, 274-05, 274-06]

actuals:
  tokens: 7800
  tasks: 2
  commits: 2
plan_head_before: fdc2d4764dc32dd1b00f789b9641d0ec6929d075
plan_head_after: f50d16f4930a4ac0f416433b69b2aee5082a6ab8

tech-stack:
  added: []
  patterns:
    - "bisecting window walk: complete only on a reply shorter than the limit, counted before filtering"
    - "stop exceptions carry the oldest whole-window prefix (completed_rows)"

key-files:
  created:
    - analytics-service/services/binance_income.py
    - analytics-service/tests/_binance_income.py
    - analytics-service/tests/test_binance_income_walk.py
  modified: []

key-decisions:
  - "Request cap is per (window, income type), 200 requests, about 50,000 rows of one type in one 7-day window; reversible, one constant"
  - "A deadline uses its own exception so the realized branch can stamp the deadline flag apart from truncation"
  - "A reply that is not a list of dicts raises BinanceIncomeReplyMalformed, never an empty window"

requirements-completed: [VDATA-01]
---

# Phase 274 Plan 01: Binance income window walker Summary

One shared `/fapi/v1/income` walker that sends both bounds on every request, bisects any full reply, never depends on the venue's undocumented result order, and raises by name (with the oldest whole-window prefix) instead of returning a short read.

The Binance result order of `/fapi/v1/income`, its behaviour for a `startTime` older than three months, and any per-request span limit are UNVERIFIED against the live venue (0 Binance keys; no credentials may be entered), and the walk depends on none of them.

## Commits

- `55f6ab51f` feat(274-01): Binance income window walker, reach start and window-honouring fake (Task 1, tracer)
- `f50d16f49` test(274-01): Binance income walker arms with PROOF-01 neuters (Task 2)

## Results

- `tests/test_binance_income_walk.py`: `23 passed` (20 test functions, the order and malformed arms parametrized). The tracer arm asserts 13 requests, first `startTime` 1787788800000, last `endTime` 1795176000000, both bounds and `limit` on every request, adjacent windows disjoint.
- mypy strict over CI's path list: `Success: no issues found in 152 source files`.
- Import hygiene: `grep -cE "^(from|import) services\.(exchange|funding_fetch|nav_twr)\b" analytics-service/services/binance_income.py` is 0.
- Tracer gate: Task 1's verify (pytest plus mypy) passed end to end before Task 2 started.

## Request-cap decision and row capacity

`BINANCE_INCOME_WINDOW_REQUEST_CAP = 200` requests per (window, income type), not per walk. Each request returns at most 1000 rows, so 200 requests cover roughly 50,000 rows of one income type in one 7-day window. A single 200-request budget for the whole walk would refuse an account with about 600 fills a day (13 windows x 2 types x about 12 requests, about 312). The OKX precedent is per (window, instType, endpoint). `DAILY_PNL_READ_DEADLINE_S` still bounds the whole walk in the derive.

## PROOF-01 transcripts

Common to all seven. Backup: `cp analytics-service/services/binance_income.py <scratch>/binance_income.py.bak` (scratch outside the repo). Command, from `analytics-service/`, with the pinned venv's python:

```
python -m pytest tests/test_binance_income_walk.py -q --no-cov -p no:cacheprovider
```

Restore: `cp <scratch>/binance_income.py.bak services/binance_income.py` then `cmp <scratch>/binance_income.py.bak services/binance_income.py` (prints nothing on success; the run printed `CMP_CLEAN` after it). Baseline before any neuter: `23 passed`. Failure lines below are the pytest `FAILED` lines, in file order, named arm first.

### N4 order (midpoint split replaced by a re-request from the largest time)

Edit, in `_read_window_type`:
```
-        mid = (lo + hi) // 2
-        stack.append((mid + 1, hi))
-        stack.append((lo, mid))
+        newest = max(_parse_time_ms(r.get("time")) or 0 for r in reply)
+        out.extend(reply)
+        stack.append((newest, hi))
```
RED:
```
FAILED tests/test_binance_income_walk.py::test_order_does_not_change_the_rows[descending]
FAILED tests/test_binance_income_walk.py::test_order_does_not_change_the_rows[shuffled]
FAILED tests/test_binance_income_walk.py::test_a_full_one_millisecond_window_raises_the_ceiling_with_the_prefix
3 failed, 20 passed in 4.81s
```
(The ascending arm stays green, as it must: the neuter is only wrong when the venue drops the oldest end.) Restore, `cmp` clean, GREEN: `23 passed in 4.78s`.

### N5 ceiling (a full one-millisecond window returns its rows)

Edit:
```
-            raise BinanceIncomeCeilingExceeded("one_ms_window_full")
+            out.extend(reply)
+            continue
```
RED:
```
FAILED tests/test_binance_income_walk.py::test_a_full_one_millisecond_window_raises_the_ceiling_with_the_prefix
1 failed, 22 passed in 4.88s
```
Restore, `cmp` clean, GREEN: `23 passed in 4.84s`.

### N6 dedupe (rows joined without the dedupe pass)

Edit, in `walk_binance_income`:
```
-            key = _dedupe_key(row)
-            if key not in seen:
-                seen.add(key)
-                joined.append(row)
+            joined.append(row)
```
RED:
```
FAILED tests/test_binance_income_walk.py::test_a_repeated_row_is_kept_once
FAILED tests/test_binance_income_walk.py::test_identical_rows_without_a_tran_id_are_one_row_and_a_lone_one_is_kept
FAILED tests/test_binance_income_walk.py::test_a_row_with_an_unparseable_time_is_kept_after_the_timed_rows
3 failed, 20 passed in 4.90s
```
(The third arm fails because the venue fake serves an unparseable-time row in every window, so it depends on the same pass.) Restore, `cmp` clean, GREEN: `23 passed in 4.73s`.

### N7 clamp (any `since_ms` kept)

Edit, in `binance_income_walk_start_ms`:
```
-    start = reach if since_ms is None or since_ms < reach else since_ms
+    start = reach if since_ms is None else since_ms
```
RED:
```
FAILED tests/test_binance_income_walk.py::test_a_since_older_than_the_reach_is_clamped
1 failed, 22 passed in 4.96s
```
Restore, `cmp` clean, GREEN: `23 passed in 4.79s`.

### N14 deadline (the deadline check deleted)

Edit, in `_read_window_type`:
```
-        if monotonic() >= deadline:
-            raise BinanceIncomeDeadlineReached()
```
RED:
```
FAILED tests/test_binance_income_walk.py::test_the_deadline_stops_window_major_with_whole_windows_only
1 failed, 22 passed in 4.92s
```
Restore, `cmp` clean, GREEN: `23 passed in 4.73s`.

### N15 cap (the request-cap check deleted)

Edit, in `_read_window_type`:
```
-        if requests >= cap:
-            raise BinanceIncomeCeilingExceeded("window_request_cap")
```
RED:
```
FAILED tests/test_binance_income_walk.py::test_a_spent_request_cap_raises_the_ceiling_with_the_prefix
1 failed, 22 passed in 4.86s
```
Restore, `cmp` clean, GREEN: `23 passed in 4.75s`.

### N24 malformed reply (a non-list reply read as an empty list)

Edit, in `_read_window_type`:
```
-        if not isinstance(reply, list) or any(not isinstance(r, dict) for r in reply):
-            raise BinanceIncomeReplyMalformed()
+        if not isinstance(reply, list):
+            reply = []
+        if any(not isinstance(r, dict) for r in reply):
+            raise BinanceIncomeReplyMalformed()
```
RED:
```
FAILED tests/test_binance_income_walk.py::test_a_reply_that_is_not_a_list_of_dicts_raises[dict]
1 failed, 22 passed in 4.90s
```
Final restore, `cmp` clean (`CMP_CLEAN`), GREEN: `23 passed in 4.81s`. The module was never modified in git after the Task 1 commit (`git status` showed only the test file modified).

## Deviations from Plan

None - plan executed as written. Two notes, neither a deviation:
- The worktree has no `.venv`; the pinned venv of the sibling checkout was used by absolute path, as the dispatch instructed (the plan's precondition offered creating one).
- Task 2 found no defect in the module, so its commit carries only the test file.

## Known Stubs

None.

## Threat Flags

None. The module has no network surface of its own; it wraps a caller-supplied callable.

## CHANGELOG themes for the ship

- `### Added`: a Binance income window walker that refuses by name instead of truncating (reach constant, shared walk start, ceiling, deadline and malformed-reply exceptions).
- `### Tests`: the window-honouring `/fapi/v1/income` fake and the walker arms with seven neuter proofs.

## Self-Check: PASSED

Files found: `analytics-service/services/binance_income.py`, `analytics-service/tests/_binance_income.py`, `analytics-service/tests/test_binance_income_walk.py`. Commits `55f6ab51f` and `f50d16f49` are on `worktree-agent-274-01`.
