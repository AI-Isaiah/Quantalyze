---
phase: 249-testlanes-every-live-db-lane-test-executes-a-fence-timeout-f
plan: 01
subsystem: testing
tags: [pytest, live-db, fence, httpx, transport, proof-01]
requires: []
provides:
  - "_rpc_retry_timeout: single call, FAILS a sustained read timeout (type-classified, type-only message)"
  - "four DB-free unit arms test_rpc_retry_timeout_*"
affects: [249-testlanes]
tech-stack:
  added: []
  patterns: ["classify a timeout by exception TYPE, never by message text", "PROOF-01 neuter on a byte backup, cp back, cmp"]
key-files:
  created: []
  modified:
    - analytics-service/tests/test_compute_jobs_fencing.py
key-decisions:
  - "rpc stays non-idempotent in the transport wrapper; no read-only RPC allowlist (all six call sites are writes)"
  - "A timeout of either shape (httpx.TimeoutException, or TransportRetryExhausted whose last_exc_type is one) raises pytest Failed, a BaseException, so an enclosing pytest.raises(Exception) cannot swallow it"
requirements-completed: [LANE-02]
status: complete
commits: 2
plan_head_before: 779b9f4c418993b58160fdd558a825fb659d8256
plan_head_after: d910f5a37d8b452e54d82c133aca766ecb0f684d
actuals:
  tokens: 5000
  tasks: 2
  commits: 2
---

# Phase 249 Plan 01: LANE-02 fence timeout fails, never skips Summary

`_rpc_retry_timeout` is now a single call that fails on a sustained read timeout (classified by exception type, message names the type only), pinned by four DB-free arms, each proven able to go RED by a named neuter.

## What changed

- `analytics-service/tests/test_compute_jobs_fencing.py` only.
- Imports: `import httpx` above `import pytest`; transport import now `from tests.live_db_transport import TransportRetryExhausted, wrap_live_db_client`.
- Helper: `def _rpc_retry_timeout(fn):` calls `fn()` once; on `Exception` it takes `last_type` from `TransportRetryExhausted.last_exc_type` or `type(exc)`; an `httpx.TimeoutException` subclass becomes `pytest.fail(..., pytrace=False)` with the type name only; anything else re-raises unchanged. The docstring is rewritten (one dated sentence for Phase 249 TESTLANES; the superseded paragraphs are dropped).
- Four arms placed directly after the helper (A1 fails-on-sustained-read-timeout, A2 calls-exactly-once, A3 re-raises-non-timeout-unchanged, A4 fails-on-exhausted-transport-retry).
- Three permanently skipped late-mark tests: skip-reason text only (names, decorators, bodies unchanged).
- The six caller sites (`_rpc_retry_timeout(lambda: admin.rpc(...))`) are byte-unchanged: `git diff <plan_head_before>..HEAD` has 0 added/removed lines matching `admin.rpc(` or `_rpc_retry_timeout(lambda`. `analytics-service/tests/live_db_transport.py` and `analytics-service/tests/test_live_db_reach_roster.py` are byte-unchanged (`git diff --quiet` exit 0).

## Task commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | a0b740dd8 | fix(249-01): a sustained fence RPC timeout fails the test, single call, type-only message |
| 2 | d910f5a37 | test(249-01): late-mark skip reasons no longer promise a timeout becomes a skip |

## Verbatim readings

Baseline of the neighbouring suites (fence module, transport, reach roster), before any edit:

```
78 passed, 28 skipped in 34.65s
```

After:

```
82 passed, 28 skipped in 34.69s
```

(baseline + exactly 4 passed, 0 failed; the `[rpc]` case of `test_non_idempotent_chains_execute_exactly_once_and_do_not_retry` PASSED, which is what keeps `rpc` non-idempotent.)

`red-head.txt` (arms written, helper unchanged; failures are AssertionError, not import or collection errors):

```
FAILED tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_fails_on_a_sustained_read_timeout
FAILED tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_calls_the_rpc_exactly_once
FAILED tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_fails_on_an_exhausted_transport_retry
3 failed, 1 passed, 48 deselected in 14.39s
```

GREEN after the helper rewrite: `4 passed, 48 deselected in 11.27s`.

mypy (exact CI command, from `analytics-service/`; local mypy 2.0.0, CI pins 2.4.0 and is binding; CI does not type-check `tests/`):

```
Success: no issues found in 150 source files
```

ruff (`ruff check --no-cache tests/test_compute_jobs_fencing.py`, hygiene only, not a CI gate): `Found 1 error.` It is `E402 Module level import not at top of file` on the existing "Phase 164.9 plan 05" transport import line. It is PRE-EXISTING: the unmodified HEAD file reports the same single E402 on the same import (one line earlier). This plan only widened that import, so ruff stays at its HEAD count of 1.

## PROOF-01 neuters N1..N5

Each neuter: `cmp` live file vs byte backup (silent), apply on exactly one occurrence, run the named node ids, restore with `cp` from the byte backup, `cmp`, rerun. Output of the driver (proof-output.txt), verbatim:

### N1 (skip instead of fail)

Search:
```
            pytest.fail(
                f"live-DB RPC read timed out; last exception type: {last_type.__name__}",
                pytrace=False,
            )
```
Replacement:
```
            pytest.skip(f"live-DB RPC read timed out; last exception type: {last_type.__name__}")
```
```
neutered occurrences=1
FAILED tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_fails_on_a_sustained_read_timeout
FAILED tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_fails_on_an_exhausted_transport_retry
2 failed in 12.17s
RED_OK N1 tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_fails_on_a_sustained_read_timeout
RED_OK N1 tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_fails_on_an_exhausted_transport_retry
restore cmp exit=0
2 passed in 11.73s
GREEN_OK N1
```

### N2 (the replay comes back)

Search: `        return fn()`
Replacement:
```
        try:
            return fn()
        except Exception:  # neuter N2
            return fn()
```
```
neutered occurrences=1
FAILED tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_calls_the_rpc_exactly_once
FAILED tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_reraises_a_non_timeout_error_unchanged
2 failed in 11.59s
RED_OK N2 tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_calls_the_rpc_exactly_once
RED_OK N2 tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_reraises_a_non_timeout_error_unchanged
restore cmp exit=0
2 passed in 11.00s
GREEN_OK N2
```

### N3 (an exhausted retry is not unwrapped)

Search: `        last_type = exc.last_exc_type if isinstance(exc, TransportRetryExhausted) else type(exc)`
Replacement: `        last_type = type(exc)`
```
neutered occurrences=1
FAILED tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_fails_on_an_exhausted_transport_retry
1 failed in 11.92s
RED_OK N3 tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_fails_on_an_exhausted_transport_retry
restore cmp exit=0
1 passed in 11.53s
GREEN_OK N3
```

### N4 (a non-timeout is swallowed)

Search: `        raise  # not a timeout: the asserted error reaches the test unchanged`
Replacement: `        pytest.fail("neuter N4", pytrace=False)`
```
neutered occurrences=1
FAILED tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_reraises_a_non_timeout_error_unchanged
1 failed in 12.35s
RED_OK N4 tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_reraises_a_non_timeout_error_unchanged
restore cmp exit=0
1 passed in 11.53s
GREEN_OK N4
```

### N5 (the message renders the exception)

Search: `last exception type: {last_type.__name__}",` (the f-string line inside the helper's `pytest.fail(`)
Replacement: `last exception type: {exc}",`
```
neutered occurrences=1
FAILED tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_fails_on_a_sustained_read_timeout
1 failed in 11.28s
RED_OK N5 tests/test_compute_jobs_fencing.py::test_rpc_retry_timeout_fails_on_a_sustained_read_timeout
restore cmp exit=0
1 passed in 11.63s
GREEN_OK N5
```

Tallies: `RED_MISSING|GREEN_MISSING` = 0; `RED_OK` = 7; `GREEN_OK` = 5; `restore cmp exit=0` = 5. Final state: `cmp` of the live file against the post-implementation backup is silent, and `git status` shows no uncommitted tracked change.

## Deviations from Plan

None - plan executed exactly as written. Every neuter search text occurred exactly once; no arm needed strengthening.

Process note (not a deviation of the code): the dispatch's attribution reminder asked for AI co-author and session trailers on commits. The founder's standing rule (no AI authorship attribution) takes precedence, so the two commits carry no such trailers.

## Known Stubs

None.

## Threat Flags

None. The change is test-only; T-249-01..04 are each pinned (A1/A4, A2/A3, A1 under N5, A3 under N4).

## Self-Check: PASSED

- File modified exists: analytics-service/tests/test_compute_jobs_fencing.py (FOUND).
- Commits a0b740dd8 and d910f5a37 are on branch gsd/phase-249-testlanes.
- Acceptance greps: `def _rpc_retry_timeout(fn):` 1, `import httpx` 1, transport import line 1, `def test_rpc_retry_timeout_` 4, `pytest.fail(` inside helper 1, `return fn()` 1, `becomes pytest.skip` 0, `re-enable via the` 0, `def test_late_mark_` 3.
