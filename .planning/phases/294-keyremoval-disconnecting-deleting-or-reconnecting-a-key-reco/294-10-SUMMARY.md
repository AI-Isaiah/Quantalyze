---
phase: 294-keyremoval
plan: 10
subsystem: api
tags: [python, analytics-worker, allocator-equity, lifecycle, watermark, pytest]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "plan 08: PR-1 migration applied on PROD (PROD-APPLY line in 294-08-SUMMARY.md)"
  - phase: 294-keyremoval
    provides: "plan 09: PROD column grants for deleted_at and reconnected_at (read by the orchestrator on 2026-12-21; its SUMMARY was being written in another worktree)"
provides:
  - "run_derive_allocator_equity_job re-reads the lifecycle columns before every equity_curve persist and recomposes once on a change"
  - "lifecycle_watermark in the version-2 equity_curve payload, curve and refusal alike, absent when no loaded key has a stamp"
  - "refusal_payload(..., lifecycle_watermark=None)"
affects: [294-11]

actuals:
  tokens: 6300
  tasks: 3
  commits: 3
plan_head_before: 3bf6546470d9436a6ae6cf21ec1e5b106227a422
plan_head_after: 8e5aefd6118d40c9673c6908f972e68fed124ba0
commits: 4

key-files:
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/services/allocator_equity_derive.py
    - analytics-service/tests/test_derive_allocator_equity_job.py

key-decisions:
  - "The eight refusal guards are pinned by one parametrized case per _persist_refusal call, reusing the existing refusal seeds plus two new ones (identity collision, ambiguous server), so removing any single guard reds a named case."
  - "A failed re-read is not treated as 'nothing changed': the exception propagates, nothing is saved, and the queue classifies the job."

requirements-completed: ["KEY-01"]

coverage:
  - id: D1
    description: "A lifecycle change committed during a compose is seen before the save and recomposed once; a second change ends FAILED transient; sync churn does not recompose"
    requirement: "KEY-01"
    verification:
      - kind: unit
        ref: "cd analytics-service && pytest tests/test_derive_allocator_equity_job.py -k lifecycle"
        status: pass
    human_judgment: false
  - id: D2
    description: "Both payload writers record lifecycle_watermark; the shared refusal fixture is unchanged"
    requirement: "KEY-01"
    verification:
      - kind: unit
        ref: "cd analytics-service && pytest tests/test_derive_allocator_equity_job.py tests/test_derive_refusal_rows.py -> 227 passed; git diff --quiet -- tests/fixtures/derive_refusal_rows.json"
        status: pass
    human_judgment: false

completed: 2026-12-21
---

# Phase 294 Plan 10: the worker re-reads the key set before every save Summary

**The allocator compose now re-reads each key's lifecycle columns before it saves a curve or a refusal, recomposes once when they changed, and stamps the payload with the newest disconnect, delete or reconnect it was built from.**

## Performance

- **Duration:** about 25 min
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files:** 3 modified. No STATE.md, ROADMAP.md, CHANGELOG.md, VERSION or package.json touched.

## Task Commits

1. **Task 1 (tracer): re-read before the curve save** - `d9e051dae` (feat)
2. **Task 2: re-read before every refusal persist** - `2912e5cba` (feat)
3. **Task 3: lifecycle_watermark in both writers** - `d406572a6` (feat)

## Task 1: tracer

RED against the unchanged worker:

```
E       AssertionError: B is not a live key
E       assert 'departed_history_included' in []
1 failed, 194 deselected in 16.33s
```

GREEN: `195 passed, 3 warnings` (whole file). mypy strict: `Success: no issues found in 154 source files`.

## Task 2: refusal exits and churn

RED on the Task 1 code (no guard before the refusal persists yet), `10 failed, 6 passed, 194 deselected`:

```
FAILED ...::test_lifecycle_change_before_a_refusal_saves_the_redo_not_the_refusal
FAILED ...::test_lifecycle_every_refusal_exit_re_reads_before_it_saves[returns_read_cap]
FAILED ...[server_ambiguous]  [identity_collision]  [input_corrupt]  [compose_incomplete]
FAILED ...[compose_refused]  [compose_empty]  [compose_empty_blocked]
FAILED ...::test_lifecycle_a_failed_re_read_fails_the_job_and_saves_nothing[refusal]
```

GREEN after the guards: `210 passed, 3 warnings`.

The delete, revoked-flip and second-change cases are already covered by Task 1's coroutine, so their RED is against the plan base worker (`3bf654647`), and churn needs a neuter. Each neuter was a `cp` backup, an edit, the RED, a `cp` back, `cmp` clean, then GREEN.

| Neuter | RED | GREEN after restore |
|---|---|---|
| N1 (PROOF-01): delete the call before the `compose_incomplete` persist | `test_lifecycle_every_refusal_exit_re_reads_before_it_saves[compose_incomplete]` and `test_lifecycle_change_before_a_refusal_saves_the_redo_not_the_refusal`, 2 failed, 7 passed | 9 passed |
| N2: `sync_status` kept raw instead of the not-working boolean | `test_lifecycle_sync_churn_between_working_states_does_not_recompose`, 1 failed | 1 passed |
| N3: the re-read swallows its exception and returns None | `test_lifecycle_a_failed_re_read_fails_the_job_and_saves_nothing[curve]` and `[refusal]`, 2 failed | 2 passed |
| N4: the plan base worker | `test_lifecycle_delete_landing_mid_compose_is_recomposed`, `..._a_key_going_revoked_mid_compose_is_recomposed`, `..._second_change_during_the_redo_ends_transient`, 3 failed | 3 passed |

Call count: `grep -ac 'await _lifecycle_recheck()'` prints 9; `grep -ac 'await _persist_refusal('` prints 8 and `grep -ac 'await db_execute(_upsert_curve)'` prints 1.

## Task 3: watermark

RED before the writers changed, `2 failed, 2 passed` (the two no-stamp cases hold trivially until the key exists):

```
E       KeyError: 'lifecycle_watermark'
FAILED ...::test_lifecycle_the_curve_records_the_newest_stamp_it_was_built_from
FAILED ...::test_lifecycle_a_refusal_row_records_the_delete_stamp
```

GREEN: `227 passed` for the job file and `test_derive_refusal_rows.py`, fixture untouched.

Neuter (both writers write the key unconditionally): `test_lifecycle_a_book_with_no_stamp_writes_no_watermark[curve]` and `[refusal]`, 2 failed; restored, `cmp` clean, 4 passed.

mypy strict: `Success: no issues found in 154 source files`. `lifecycle_watermark` count in `allocator_equity_derive.py`: 4. `deleted_at` count in `job_worker.py`: 3.

**A3 reading:** `extractTrustworthyDerivedSeries` and `derivedPayloadRejection` in `src/lib/queries.ts` read named fields only (`version`, `is_trustworthy`, `curve`, `returns`). An extra top-level key is tolerated, so plan 11 needs no reader change for that.

## Wider runs

- Baseline before any edit, 23 allocator-equity test files: `1111 passed`.
- Full `analytics-service` suite: NOT completed locally. The first run stopped at its first failure (`1 failed, 489 passed`),
  a second was stopped on the coordinator's laptop-load rule. CI runs it on the PR.
- That failure was real: `test_the_job_passes_the_rules_end_days_to_the_compose[20_an_unreadable_disconnected_at_...]`,
  `ValueError: Invalid isoformat string: 'not-a-timestamp'`. The new watermark helper raised on a stamp the departed-history
  rule composes past. Fixed in `8e5aefd61`: an unreadable stamp is logged and left out of the watermark.
- After the fix, every test file naming the job or `allocator_equity_derive`: `2558 passed`. mypy strict: `Success: no issues found in 154 source files`.
- `ruff check` on the three touched files: 7 findings, all present on the plan base; none added.

## Deviations from Plan

- **Task 1 test assertion.** The plan said to assert the saved curve was composed without B as a live key. A disconnected key stays in the book as a departed leg, so `inputs.n_keys` and the levels do not change. The observable is the `departed_history_included` flag, asserted together with the four `api_keys` reads.
- **RED order in Task 2.** The delete, revoked and second-change cases cannot be RED on the Task 1 code, which already handles them. Their RED is against the plan base (N4).
- **More refusal coverage than asked.** The plan asked for one refusal-exit test; all eight exits have a case.

One bug found by the wider run and fixed (`8e5aefd61`, above), no package installs, no database access.

## Authentication Gates

None.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, access path or schema change. The payload gains one timestamp (T-294-29).

## Next Phase Readiness

Plan 11 can read `payload.lifecycle_watermark` (ISO-8601 with `+00:00`, microseconds kept when present). The residual window, a change committing between the last re-read and the save, is accepted and recorded in the code comment (CONTEXT [C1]).

## Self-Check: PASSED

- FOUND: the three modified files and this SUMMARY
- FOUND commits: `d9e051dae`, `2912e5cba`, `d406572a6`
