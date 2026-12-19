---
phase: 272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account
plan: 05
subsystem: analytics-service
tags: [okx, floors, bills-archive, clamp-warning, audt-01, todo-03]
requires:
  - 272-03 (the okx_fills_reach_clamped flag and its carry)
provides:
  - "_okx_archive_floor_ms: the OKX bills archive floor as its own rule"
  - "the clamp WARNING in _fetch_raw_trades_okx"
  - "the _okx_archive_floor_day docstring naming every reader, guarded by an AST census"
affects:
  - plan 06 (may now move _okx_fills_begin_floor_ms without moving any bills reader)
tech-stack:
  added: []
  patterns: [AST reader census by (file, outermost function) with counts]
key-files:
  created:
    - analytics-service/tests/test_okx_archive_floor_readers.py
  modified:
    - analytics-service/services/exchange.py
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_nullanchor_bound.py
decisions:
  - "The bills floor holds its own copy of the arithmetic; no test asserts it equals the fills floor"
  - "The census unit is (file, outermost enclosing function) with a count; the module-level import is keyed '<module>'"
requirements: [TODO-03, AUDT-01]
status: complete
commits: 3
plan_head_before: 6872cb78313dc57b6eb47b23bcb6b7d7e47640a9
plan_head_after: 1360a8a606675a87ff86214a1c752074ca4b4df1
actuals:
  tokens: 14000
  tasks: 3
  commits: 3
metrics:
  completed: 2026-12-10
---

# Phase 272 Plan 05: clamp WARNING, bills-floor decoupling, AUDT-01 docstring and reader census Summary

The OKX bills archive floor is now its own function (`_okx_archive_floor_ms`), so plan 06 can move the fills floor without moving the write floor, coin floor, covered-from check, `okx_zero_lead` lead start or the archive job seam. The `_okx_archive_floor_day` docstring names all five readers and an AST census fails on an unnamed sixth. The OKX fills clamp now logs one WARNING with the seed, the floor and the flag name.

## Commits

| Task | SHA | Subject |
|------|-----|---------|
| 1 (tracer) | 67d14b48a | feat(272-05): the OKX bills archive floor has its own rule, so a moved fills floor cannot move a bills reader |
| 2 | 3f060ffd4 | docs(272-05): the _okx_archive_floor_day docstring names every reader, and a census fails on an unnamed one |
| 3 | 1360a8a60 | feat(272-05): the OKX fills clamp logs one WARNING when it raises the start to the floor |

No commit names `services/okx_archive_job.py` or `services/broker_dailies.py` (A-N2's neuter was restored and `git status` was clean afterwards).

## What changed

- `services/exchange.py`: `_okx_archive_floor_ms` directly after `_okx_fills_begin_floor_ms` (which is byte-identical), with a `#:` block saying it equals the fills floor today and does not follow it. In `_fetch_raw_trades_okx`'s clamp branch, one `logger.warning` (`quantalyze.analytics`) with `%d` seed, `%d` floor and `okx_fills_reach_clamped`; no venue text, symbol or strategy id (T-272-12).
- `services/job_worker.py`: `_okx_archive_floor_day` reads `exchange_module._okx_archive_floor_ms`; docstring rewritten (263 WR-01 origin line kept), lists okx_zero_lead, the OKX write floor and coin floor, the covered-from check, and the archive job seam, and says patching the job_worker name does not reach `okx_archive_job`'s binding. The stale "Only okx_zero_lead reads it" sentence is gone.
- `tests/test_okx_archive_floor_readers.py` (new): hand-typed pin at five dates (both `_okx_archive_floor_ms` and `_okx_archive_floor_day`), the decoupling arm (sentinel fills floor plus an AST look at the body), the docstring arm, the census arm.
- `tests/test_nullanchor_bound.py`: `test_the_clamp_logs_one_warning`, and `test_no_warning_when_the_start_is_in_reach` (parametrized over an in-reach seed and None).

Census measured (AST, `services/`, `routers/`, `scripts/`): `services/job_worker.py::run_derive_broker_dailies_job` 3, `services/okx_archive_job.py::_live_reference` 1, `services/okx_archive_job.py::<module>` 1 (the import). Nothing in routers or scripts.

## PROOF-01 transcripts

Backups were byte copies in the session scratchpad (`272-p05/`), restored with `cp`, confirmed with `cmp` (no output, exit 0, printed `CMP-OK` below), then re-run GREEN.

### B-R1 and A-R1 (pre-fix services, new test file)

Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_okx_archive_floor_readers.py -q -p no:cacheprovider`

```
E       AttributeError: module 'services.exchange' has no attribute '_okx_archive_floor_ms'   (x5, the hand-typed pin)
E       AssertionError: the bills archive day followed the fills floor
E       AssertionError: the docstring of _okx_archive_floor_day no longer names: ['write floor', 'coin floor', 'covered-from', 'run_derive_broker_dailies_job', 'okx_archive_job', 'flow_window_first_day', '_okx_archive_floor_ms', 'does not follow']
FAILED tests/test_okx_archive_floor_readers.py::test_the_bills_floor_does_not_follow_the_fills_floor
FAILED tests/test_okx_archive_floor_readers.py::test_okx_archive_floor_day_docstring_names_every_reader
7 failed, 1 passed in 5.53s
```

The one passing arm is the census: the pre-fix tree already matched the measured census (3 + 1 + the import), as intended.

### A-N1 (services/job_worker.py)

Neuter edit: `sed -i '' '/^    - the covered-from check in the same function;$/d' services/job_worker.py`

Command: the same pytest command.

```
E       AssertionError: the docstring of _okx_archive_floor_day no longer names: ['covered-from']
FAILED tests/test_okx_archive_floor_readers.py::test_okx_archive_floor_day_docstring_names_every_reader
1 failed, 7 passed in 5.59s
CMP-OK
8 passed in 5.55s
```

### A-N2 (services/okx_archive_job.py)

Neuter edit: inserted a bare `_okx_archive_floor_day` expression as the first statement of `_utc_today()`.

Command: the same pytest command.

```
E       AssertionError: a reader of _okx_archive_floor_day appeared that the docstring and this census do not name: [('services/okx_archive_job.py', '_utc_today')]. Name it in the docstring of services.job_worker._okx_archive_floor_day, then here.
FAILED tests/test_okx_archive_floor_readers.py::test_every_reader_of_okx_archive_floor_day_is_named
1 failed, 7 passed in 5.48s
CMP-OK
8 passed in 5.49s
```

### B-N1 (services/exchange.py)

Neuter edit: the body of `_okx_archive_floor_ms` replaced with `return _okx_fills_begin_floor_ms(now_ms)`.

Command: the same pytest command.

```
E       AssertionError: the bills archive day followed the fills floor
FAILED tests/test_okx_archive_floor_readers.py::test_the_bills_floor_does_not_follow_the_fills_floor
1 failed, 7 passed in 5.58s
CMP-OK
8 passed in 5.67s
```

The hand-typed pin stays green under this neuter, correctly: the two floors are equal today, which is why the decoupling arm exists.

### C-R1 (pre-fix exchange.py, new log arms)

Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_nullanchor_bound.py -q -p no:cacheprovider -k warning`

```
E       AssertionError: expected exactly one clamp WARNING, got []
FAILED tests/test_nullanchor_bound.py::TestOkxBeginStaysInsideTheDocumentedReach::test_the_clamp_logs_one_warning
1 failed, 2 passed, 92 deselected in 5.27s
```

### C-N1 (services/exchange.py)

Neuter edit: the clamp's `logger.warning(` lowered to `logger.info(`.

```
E       AssertionError: expected exactly one clamp WARNING, got []
FAILED tests/test_nullanchor_bound.py::TestOkxBeginStaysInsideTheDocumentedReach::test_the_clamp_logs_one_warning
1 failed, 2 passed, 92 deselected in 5.36s
CMP-OK
3 passed, 92 deselected in 5.02s
```

### C-N2 (extra; services/exchange.py)

Added because the negative arm cannot be red on pre-fix code (nothing logs there). Neuter edit: the clamp's `if since_ms < begin_floor_ms:` replaced with `if since_ms is not None:` so the WARNING fires for every seed.

```
FAILED tests/test_nullanchor_bound.py::TestOkxBeginStaysInsideTheDocumentedReach::test_no_warning_when_the_start_is_in_reach[1783252800000]
1 failed, 2 passed, 92 deselected in 5.15s
CMP-OK
3 passed, 92 deselected in 4.96s
```

## Verification

- `cd analytics-service && .venv/bin/python -m pytest tests/test_nullanchor_bound.py tests/test_okx_archive_floor_readers.py tests/test_okx_archive_fills_chain.py tests/test_okx_archive_fills_job.py tests/test_okx_sparse_first_mark.py tests/test_okx_transfer_flows_derive.py tests/test_okx_transfer_flows_switched.py tests/test_okx_unit_switch_readers.py tests/test_okx_archive_apply.py tests/test_job_worker.py tests/test_binance_sync_flags.py -q -p no:cacheprovider`: `778 passed, 1 skipped, 7 warnings in 11.52s`. The skip is `tests/test_job_worker.py` needing `LANE_DB_URL` (no local lane), unrelated.
- CI's strict mypy (`.venv/bin/python -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 151 source files`.
- The same command with the two test files appended: `tests/test_okx_archive_floor_readers.py` is clean; `tests/test_nullanchor_bound.py` reports two errors at lines 87 and 133 (`BINANCE_SYNC_FILLS_READ_DEADLINE_S` not explicitly exported; `Returning Any ... BaseException`). Both sit above every edit this plan made and CI's mypy does not check tests, so they are pre-existing and not fixed here (scope boundary).

## Deviations from Plan

1. **Negative log arm cannot fail pre-fix.** The plan says both log arms fail on pre-fix code; `test_no_warning_when_the_start_is_in_reach` passes there by nature (nothing logs). Its ability to fail is proven by the extra neuter C-N2 instead. No code deviation.
2. **Pre-existing mypy errors in `tests/test_nullanchor_bound.py`** (see Verification); the CI command is clean. Left as is.
3. No other deviations. `_okx_fills_begin_floor_ms` and its comment block are byte-identical; `test_the_floor_is_three_calendar_months_plus_one_day` is unedited.

## CHANGELOG themes for the orchestrator's ship entry

- `### Changed`: the OKX fills clamp now logs a WARNING (seed, floor, `okx_fills_reach_clamped`) when it raises the start to the floor.
- `### Changed`: the bills-archive floor is its own rule (`_okx_archive_floor_ms`) and no longer follows the fills floor; no value changes today.
- `### Changed`: the `_okx_archive_floor_day` docstring names every reader (AUDT-01), guarded by an AST census.
- `### Tests`: `tests/test_okx_archive_floor_readers.py` (new), two clamp WARNING arms.

## Known Stubs

None.

## Threat Flags

None. T-272-12 (WARNING content: two integers and the flag name only) and T-272-13 (decoupling arm, hand-typed pin, B-N1) are mitigated as planned.

## Self-Check: PASSED

- `analytics-service/tests/test_okx_archive_floor_readers.py` exists; `def _okx_archive_floor_ms` count in `services/exchange.py` is 1; `exchange_module._okx_archive_floor_ms` count in `services/job_worker.py` is 1.
- Commits 67d14b48a, 3f060ffd4 and 1360a8a60 are ancestors of HEAD.
