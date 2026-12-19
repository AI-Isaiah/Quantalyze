---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 16
subsystem: testing
tags: [postgrest, fake, pytest, pagination, max_rows]

requires:
  - phase: 277
    provides: CONTEXT decision that Python fixes use paginated_select, and RESEARCH "Test doubles" naming the missing FakeDb filters
provides:
  - FakeDb serves is_, gt, lt, lte, neq, not_ (in_, is_, eq), like
  - select(count="exact", head=True) with an exact count taken before range, limit and max_rows
  - FakeRead.filters, FakeRead.count, FakeRead.head (defaulted, appended after range)
affects: [277-05, 277-06, 277-07]

actuals:
  tokens: 3300
  tasks: 2
  commits: 2
plan_head_before: 1a9b6e2bb153b5cf9c23c0ccaf8b3c05040c2616
plan_head_after: ab874d886483a6ed855dba4ccef4e5fd366fa038

tech-stack:
  added: []
  patterns:
    - "SQL three-valued truth for fake filters: a NULL column never passes a comparison, and a negation keeps only a definite False"

key-files:
  created: []
  modified:
    - analytics-service/tests/fake_postgrest.py
    - analytics-service/tests/test_fake_postgrest.py

key-decisions:
  - "One tagged filter list (op, column, value) with a single three-valued evaluator, instead of one list per operator plus a negated list"
  - "count methods other than exact raise ValueError, so a test never reads an estimate as a count"

requirements-completed: [DEBT-04]

coverage:
  - id: D1
    description: "FakeDb serves is_, gt, lt, lte, neq, not_, like and drains a filtered builder past max_rows = 1000 through the real paginated_select"
    requirement: "DEBT-04"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_fake_postgrest.py#test_filtered_builder_drains_past_the_1000_row_ceiling_through_paginated_select"
        status: pass
    human_judgment: false
  - id: D2
    description: "select(count=exact, head=True) returns an exact count before range, limit and max_rows, and head returns no rows"
    requirement: "DEBT-04"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_fake_postgrest.py#test_exact_count_is_the_filtered_total_before_range_limit_and_max_rows"
        status: pass
    human_judgment: false

duration: 75min
completed: 2026-12-07
status: complete
---

# Phase 277 Plan 16: FakeDb filters, count and head Summary

**The shared PostgREST fake now serves every filter and the exact-count/head form the Python fix plans send, and a filtered builder drains 2500 rows through the real `paginated_select` at `max_rows = 1000`.**

## Accomplishments

- `FakeQuery` gained `neq`, `gt`, `lt`, `lte`, `is_`, `like` and a `not_` property whose `in_`, `is_` and `eq` record negated filters. Filters apply in the same comprehension as `eq`, `in_` and `gte`, before the existing sort, range and `min(limit, max_rows)` steps.
- Filters evaluate with SQL three-valued truth (`_truth`): a NULL (or missing) column never passes `neq`, `gt`, `lt`, `lte` or `like`; `is_` is two-valued; a negation keeps only a definite False, so `not_.eq` and `not_.in_` drop NULL rows as SQL does, while `not_.is_(col, "null")` and `not_.is_(col, True)` behave as `IS NOT NULL` and `NOT (x IS TRUE)`.
- `select(*cols, count=, head=)` records the count method and head flag. `_Response.count` is the filtered total taken before range, limit and `max_rows` (None when no count was asked). `head=True` returns `data == []` and the full count. A `CountMethod` member and the string `"exact"` are interchangeable; `planned` and `estimated` raise `ValueError`.
- `FakeRead` gained defaulted `filters`, `count`, `head` fields appended after `range`, so `FakeRead("t", (), (), None)` and every existing equality still work.
- 16 new self-tests (29 in the file, 13 before), leading with the 2500-row drain.

## Task Commits

1. Task 1 (tracer): `1e720dd7b` test(277-16): FakeDb serves is_, gt, lt, lte, neq, not_, like and drains past max_rows through paginated_select
2. Task 2: `ab874d886` test(277-16): FakeDb models select(count=exact, head=True) with a count taken before range, limit and max_rows

## Verification

- `tests/test_fake_postgrest.py`: `29 passed` at HEAD (committed `fake_postgrest.py` is byte-equal to the backup `cmp` was run against).
- Every existing FakeDb consumer, run explicitly with the CI interpreter (Python 3.12): `291 passed, 44 warnings in 51.96s` over the 15 files that import `fake_postgrest` (`grep -rl fake_postgrest tests`).
- Full suite, `python -m pytest -n auto --dist loadgroup -q -p no:cacheprovider` from `analytics-service/`, Python 3.12.13: **`18 failed, 18580 passed, 104 skipped, 2 xfailed`**. This is RED by the plan's own `fails_when` and is reported as open, see below.

## PROOF-01 (neuter, RED, restore by cp from a byte backup, cmp, GREEN)

`$SCRATCH` is the session scratchpad directory. Backups were taken with `cp` before each neuter and restored with `cp`; no `git checkout`, `restore` or `stash` was used.

Task 1, neuter A: filters never applied.

```
cp tests/fake_postgrest.py $SCRATCH/fake_t1.bak
sed -i '' 's/            and self._passes(r)/            and True/' tests/fake_postgrest.py
pytest tests/test_fake_postgrest.py  ->  7 failed, 15 passed
  FAILED test_filtered_builder_drains_past_the_1000_row_ceiling_through_paginated_select
  FAILED test_is_null_keeps_none_rows_and_is_true_keeps_true_rows
  FAILED test_gt_lt_lte_neq_filter_like_postgrest_and_a_null_never_passes
  FAILED test_filters_combine_with_eq_in_and_gte
  FAILED test_not_in_not_is_and_not_eq_negate_and_drop_null_rows_where_sql_does
  FAILED test_like_matches_a_percent_wildcard_anchored_at_both_ends
  FAILED test_an_unsupported_is_operand_fails_loud
```

Task 1, neuter B: a negation keeps a NULL (unknown) row (`is not False` changed to `is True`).

```
cp $SCRATCH/fake_t1.bak tests/fake_postgrest.py ; cmp ...  ->  restored-cmp-ok
sed -i '' 's/if _truth(row, op\[4:\], col, arg) is not False:/if _truth(row, op[4:], col, arg) is True:/' tests/fake_postgrest.py
pytest tests/test_fake_postgrest.py  ->  1 failed, 21 passed
  FAILED test_not_in_not_is_and_not_eq_negate_and_drop_null_rows_where_sql_does
cp $SCRATCH/fake_t1.bak tests/fake_postgrest.py ; cmp ...  ->  restored-cmp-ok
pytest tests/test_fake_postgrest.py  ->  22 passed
```

Task 2: the count taken after the ceiling (`len(data)` changed to `min(len(data), 1000)`).

```
cp tests/fake_postgrest.py $SCRATCH/fake_t2.bak
sed -i '' 's/count = len(data) if self._count is not None else None/count = min(len(data), 1000) if self._count is not None else None/' tests/fake_postgrest.py
pytest tests/test_fake_postgrest.py  ->  2 failed, 27 passed
  FAILED test_exact_count_is_the_filtered_total_before_range_limit_and_max_rows
  FAILED test_head_returns_no_rows_and_the_full_count
cp $SCRATCH/fake_t2.bak tests/fake_postgrest.py ; cmp ...  ->  restored-cmp-ok
```

GREEN after the restore: `cmp tests/fake_postgrest.py $SCRATCH/fake_t2.bak` reported identical, and the 15-file consumer run (which includes `test_fake_postgrest.py`) reported `291 passed`.

## Deviations from Plan

### Open: the full Python suite is red, for reasons outside this plan

The plan's Task 2 verify demands zero failed in the full-suite summary line; it is not met. The 18 failures (17 in `tests/test_metrics.py`, 1 in `tests/test_qstats_gate.py`) come from the executor environment, not this plan:

- `analytics-service/requirements.txt` pins `quantstats==0.0.86`; the only Python 3.12 environment on this machine (the main checkout's `analytics-service/.venv`) has quantstats 0.0.81. The failures read `TypeError: cvar() got an unexpected keyword argument 'method'`, `quantstats pin moved to 0.0.81; the RANK-05 and Q166 inline mirrors cite 0.0.86 source ...` and `rolling alpha drifted from live quantstats 0.0.86`.
- None of the failing files, nor `tests/conftest.py`, import `fake_postgrest` (`grep -c` reported 0 for each); the diff touches only `fake_postgrest.py` and `test_fake_postgrest.py`.
- An earlier run on system Python 3.14 showed 19 failures: the same 18 plus `tests/test_main_worker.py::TestHeartbeatClaimRenewal::test_heartbeat_renew_error_never_escapes`, which passes when its class is run alone (`5 passed`) and did not recur on 3.12, so it is an xdist load flake.
- Not fixed: out of this plan's files. The CI `python` job installs the pinned quantstats and should not show these; a refreshed local environment would confirm it.

### TDD ordering

Both tasks carry `tdd="true"`, but the implementation was written before the self-tests and each task is one commit, so git history holds no RED-first commit. The neuter, RED, restore, GREEN record above is after-the-fact evidence that the tests can fail; this plan does not claim a RED/GREEN gate sequence.

### Filter storage shape

The plan suggested per-operator lists (`_neq`, `_gt`, ...) beside a negated list. One tagged list of `(op, column, value)` plus a single `_truth` evaluator was used instead: it gives the three-valued NULL handling in one place and is exactly what `FakeRead.filters` records. The public surface the plan names (`is_`, `gt`, `lt`, `lte`, `neq`, `like`, `not_.in_/is_/eq`, `select(count=, head=)`) is unchanged.

### Package install

`pytest-xdist` (listed in `analytics-service/requirements-dev.txt`) was installed into a throwaway venv in the scratchpad to run the first full-suite attempt on Python 3.14, because the system interpreter lacked it. Nothing in the repository changed; the venv is not tracked.

## Known Stubs

None.

## Threat Flags

None. Test-only files; T-277-04 is mitigated as planned (the fake keeps filter, sort, range, then `min(limit, max_rows)`, with the count taken before the ceiling, and the drain self-test proves it).

## Notes for plans 277-05, 277-06 and 277-07

- `read_log[i].filters` holds `(op, column, value)` tuples in call order; a negation is `not.in`, `not.is` or `not.eq`, and `not.in` values are stored as a tuple.
- `FakeQuery.is_(col, "null")` is the `cron_sync` key-read form; `is_(col, True)` and `is_(col, False)` also work. Any other operand raises.
- CI's mypy scope (`services/ routers/ models/ main.py ...`) excludes `tests/`; no lint tool for `tests/` was found in `ci.yml` or `pyproject.toml`.

## Self-Check: PASSED

Both modified files exist, and commits `1e720dd7b` and `ab874d886` are ancestors of HEAD.
