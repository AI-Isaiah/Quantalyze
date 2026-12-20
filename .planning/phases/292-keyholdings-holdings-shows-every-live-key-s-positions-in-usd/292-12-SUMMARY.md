---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
plan: 12
subsystem: analytics-service worker
tags: [okx, retry-disposition, classify_exception, FX-04]
requires: [292-01]
provides: ["classify_exception arm: OkxPositionReadRefused with OKX_UNKNOWN_INSTRUMENT_REASON is permanent"]
affects: [analytics-service/services/job_worker.py]
key-files:
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_job_worker.py
decisions:
  - "Unknown-instrument reason is permanent (a retry reloads the same instrument list); mark and value reasons stay unknown (retried), the Bybit rule"
requirements: [FX-04]
status: complete
commits: 1
plan_head_before: 7bce495a559dd4ee3dd14930c879955b42f8ece9
plan_head_after: e64e5ece7dc44d9a2da502d50320c5be800b745f
actuals:
  tokens: 1500
  tasks: 2
  commits: 1
---

# Phase 292 Plan 12: OKX read refusals follow the Bybit retry rule Summary

`classify_exception` now returns `("permanent", <static reason>)` for `OkxPositionReadRefused(OKX_UNKNOWN_INSTRUMENT_REASON)`, while the unusable-mark and unreadable-value reasons still fall through to `unknown` and are retried, matching the Bybit position-read arm.

## Tasks

| Task | Name | Commit |
|---|---|---|
| 1 (tracer) | OKX unknown-instrument refusal classified permanent, both directions pinned by `test_okx_read_refusals_follow_the_bybit_rule` | e64e5ece7 |
| 2 | PROOF-01 N12-A and N12-B, worker suite and mypy strict (no file change) | none (verification only) |

Hunks in `job_worker.py` are two: the `from services.positions import (...)` list, and one `if` arm directly under the Bybit position arm, plus a three-line extension of the Phase 231 comment. Far from `run_derive_broker_dailies_job`.

## Baselines (Step 0, on the phase branch with 292-01 merged in)

- `node scripts/verify-plan-anchors.mjs <this plan>`: `OK: 1 plan file(s), no stale claims.` exit 0.
- `tests/test_job_worker.py` before any change: `141 passed, 1 skipped, 8 warnings in 47.14s`.
- mypy strict (plan command): `Success: no issues found in 153 source files`.

## Final verification

- `pytest tests/test_job_worker.py tests/test_allocator_positions.py tests/test_okx_inverse_positions.py -q`: `293 passed, 1 skipped, 8 warnings in 148.35s (0:02:28)`.
- mypy strict (plan command): `Success: no issues found in 153 source files`.
- Acceptance greps (comments excluded): `OkxPositionReadRefused` 2, `OKX_UNKNOWN_INSTRUMENT_REASON` 2, test def count 1.

## PROOF-01 records

Backup: `cp analytics-service/services/job_worker.py /private/tmp/claude-501/s/552213121432/scratchpad/292-p12/job_worker.py.bak` (outside the repo, taken from the committed Task 1 state).

Test RED on pre-fix code (before the arm existed), command `cd analytics-service && .venv/bin/python -m pytest tests/test_job_worker.py -k test_okx_read_refusals -q`:
```
E       AssertionError: ('unknown', 'okx position read refused: a derivative position has no usable instrument record')
E       assert 'unknown' == 'permanent'
FAILED tests/test_job_worker.py::TestClassifyException::test_okx_read_refusals_follow_the_bybit_rule
1 failed, 142 deselected, 1 warning in 39.63s
```
GREEN after the arm: `pytest tests/test_job_worker.py -k ClassifyException -q` gave `37 passed, 106 deselected, 1 warning in 38.29s`.

**N12-A** (delete the OKX arm entirely). Same pytest command:
```
E       AssertionError: ('unknown', 'okx position read refused: a derivative position has no usable instrument record')
E       assert 'unknown' == 'permanent'
FAILED tests/test_job_worker.py::TestClassifyException::test_okx_read_refusals_follow_the_bybit_rule
1 failed, 142 deselected, 1 warning in 50.73s
```
Restore: `cp <backup> services/job_worker.py && cmp <backup> services/job_worker.py` printed `CMP_CLEAN`.

**N12-B** (widen the arm to `isinstance(exc, OkxPositionReadRefused):`, reason test dropped). Same pytest command:
```
E           AssertionError: ('okx position read refused: an inverse position has no usable mark price', 'permanent')
E           assert 'permanent' == 'unknown'
FAILED tests/test_job_worker.py::TestClassifyException::test_okx_read_refusals_follow_the_bybit_rule
1 failed, 142 deselected, 1 warning in 45.36s
```
Restore: `cp` then `cmp`, printed `CMP_CLEAN`.

GREEN after both restores: `1 passed, 142 deselected, 1 warning in 58.00s`. `git diff --stat` was empty after the restore (file byte-equal to the Task 1 commit).

## Deviations from Plan

None - plan executed exactly as written. 292-01 exported the four names under the planned names, so no name substitution was needed.

## Known Stubs

None.

## Threat Flags

None. The permanent message is 292-01's static reason text, capped at 500 characters (T-292-32). No package installed (T-292-SC).

## Self-Check: PASSED

- `analytics-service/services/job_worker.py` and `analytics-service/tests/test_job_worker.py` present and modified.
- Commit e64e5ece7 is an ancestor of HEAD.
