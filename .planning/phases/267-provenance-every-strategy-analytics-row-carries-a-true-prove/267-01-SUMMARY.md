---
phase: 267-provenance-every-strategy-analytics-row-carries-a-true-prove
plan: 01
subsystem: analytics-service
tags: [provenance, series_completeness, csv-upload, fail-closed, proof-01]
requires:
  - phase: 142.2
    provides: the derive-stamped series_completeness verdict that survives a recompute by omission
provides:
  - "user_supplied is stamped only on the positive CSV-upload identity (source csv, no api_key_id, zero strategy_keys members read at run time)"
  - "a failed or malformed strategy_keys read logs one ERROR (strategy id and class only), stamps nothing, and the run completes"
affects: [267-02, publish gate admission of keyless rows]
status: complete
commits: 3
plan_head_before: 5c42ff0d3ddf851b71ef5e4e4dc3fd1486c7c615
plan_head_after: 1680f5f6bcfd9bde649b72556314f1adcc128c8f
actuals:
  tokens: 7000
  tasks: 3
  commits: 3
tech-stack:
  added: []
  patterns: ["positive provenance identity with a short-circuited run-time membership read", "by-name table router for a supabase mock"]
key-files:
  created: []
  modified:
    - analytics-service/services/analytics_runner.py
    - analytics-service/tests/test_analytics_runner.py
key-decisions:
  - "Second query (strategy_keys, limit 1) through db_read_with_retry, not a PostgREST embed; read only when source is csv and the row is keyless"
  - "Stamp only when the read's data is a list and empty; rows() is not used because it turns malformed elements into an empty list (fail-open)"
  - "A read failure never raises: it logs ERROR with strategy id and exception class only, no exc_info, no str(exc)"
requirements-completed: [DEBT-05, DEBT-07]
---

# Phase 267 Plan 01: the user_supplied stamp rests on a positive identity Summary

`run_csv_strategy_analytics` now stamps `series_completeness = 'user_supplied'` only when the strategies row says `source = 'csv'`, carries no `api_key_id`, and a run-time `strategy_keys` read returns an empty list; a deleted-key broker row, a csv row with composite members and a cascade-cleared former composite all keep their derive-stamped verdict by omission.

Phase-base sha: `5c42ff0d3ddf851b71ef5e4e4dc3fd1486c7c615`. Anchor check (`node scripts/verify-plan-anchors.mjs`) exited 0 before Task 1.

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `da8ace387` | `source` on the strategies probe, `_is_csv_upload` (source and keyless legs), deleted-key arm, re-aimed positive control and keyed arms |
| 2 | `5f39cfaff` | membership leg (`db_read_with_retry` over `strategy_keys`), `_csv_supabase_mock_with_members`, DEBT-07 membership and cascade arms |
| 3 | `1680f5f6b` | fail-loud read branches, short-circuit pin, rewritten stamp comment, `_csv_supabase_mock` docstring |

## Results

- Verify set (9 test files from the plan): `302 passed, 3 warnings`.
- `tests/test_analytics_runner.py` alone: `120 passed`.
- Strict mypy (CI invocation, from `analytics-service/`, shared venv at `<main checkout>/analytics-service/.venv`): mypy 2.4.0, `Success: no issues found in 151 source files`.
- No existing runner fixture carries `source` (`grep -c '"source"'` is 0 in `test_csv_analytics_runner.py`, `test_wealth_returns_census.py` and `test_failed_status_logged.py`), so the short-circuit leaves them unchanged.

## PROOF-01 records

Scratchpad byte copies: `runner_base.py` (phase base, from `git show 5c42ff0d3:analytics-service/services/analytics_runner.py`), `runner_t1.py`, `runner_t2.py`, `runner_t3.py` (the working file after each task). Every restore was `cp <copy> <working file>` then `cmp`, which printed `restored` each time.

### RED on pre-fix code (new behaviour)

Task 1, unmodified function (the working file was the base at that point), `pytest tests/test_analytics_runner.py -k "deleted_key_broker_row or keyless_run_stamps or keyed_run_omits"`:

```
FAILED tests/test_analytics_runner.py::test_csv_deleted_key_broker_row_omits_series_completeness
1 failed, 3 passed, 109 deselected
E  AssertionError: a keyed strategy whose key was deleted keeps its derive-stamped verdict by omission (DEBT-05) — but 1/2 strategy_analytics payload(s) carried the series_completeness key: [...]
```

Task 2 on Task 1's tree (no membership read yet):

```
FAILED tests/test_analytics_runner.py::test_csv_keyless_run_stamps_user_supplied
  E  AssertionError: the stamp rests on a run-time strategy_keys membership read (DEBT-07); without it the short-circuit pin for non-identity rows would be vacuous
FAILED tests/test_analytics_runner.py::test_csv_composite_members_present_omits_series_completeness
  E  AssertionError: a csv-source strategy that has strategy_keys members is a composite and must keep composite_stitched (DEBT-07 membership leg) — but 1/2 strategy_analytics payload(s) carried the series_completeness key
2 failed, 5 passed, 108 deselected
```

Task 2 on the phase base (`cp runner_base.py` over the working file, run by node id, `cp runner_t1.py` back, `cmp`):

```
FAILED ...::test_csv_composite_members_present_omits_series_completeness   (E AssertionError: ... DEBT-07 membership leg) — but 1/2 ... carried the series_completeness key)
FAILED ...::test_csv_composite_cascade_marker_cleared_omits_series_completeness   (E AssertionError: ... (DEBT-07 source leg) — but 1/2 ... carried the series_completeness key)
FAILED ...::test_csv_keyless_run_stamps_user_supplied   (E AssertionError: the stamp rests on a run-time strategy_keys membership read (DEBT-07); ...)
3 failed, 1 passed
```

The positive control's stamp assertions passed on the base before its table-name assertion failed. The one passing arm is the control below.

Task 3 on the phase base (`cp runner_base.py` over `runner_t2.py`'s state, five node ids, `cp runner_t2.py` back, `cmp`):

```
FAILED ...::test_csv_members_read_fails_logs_error_and_omits_series_completeness   (E AssertionError: a failed membership read must stamp nothing (fail-closed) — but 1/2 ... carried the series_completeness key)
FAILED ...::test_csv_members_read_non_list_payload_omits_series_completeness      (E AssertionError: a non-list membership payload must stamp nothing (fail-closed) — but 1/2 ...)
FAILED ...::test_csv_no_members_read_outside_the_csv_identity[wizard-keyless]     (E AssertionError: a row outside the CSV-upload identity stamps nothing — but 1/2 ...)
3 failed, 2 passed, 115 deselected
```

### Controls (GREEN on the phase base, recorded as controls, never as RED-on-base)

- Task 1, unmodified file: `test_csv_keyless_run_stamps_user_supplied`'s stamp assertions, `test_csv_keyed_run_omits_series_completeness_from_every_payload[wizard]` and `[csv]` (3 passed in the run above).
- Task 2's base run: `test_csv_former_composite_keyless_omits_series_completeness` (the base omits the verdict when the marker is set; 1 passed).
- Task 3's base run: `test_csv_no_members_read_outside_the_csv_identity[wizard-keyed]` and `[csv-keyed]` (2 passed). N7 proves both can fail: with the guard dropped, all three cases went RED.

### Neuters N1 to N8 (each on a byte copy, restored with `cp` and `cmp`, then GREEN)

| N | Edit | Command (from `analytics-service/`) | RED line | Restore and GREEN |
|---|---|---|---|---|
| N1 | decision line back to `_stamp_user_supplied = not _is_broker_sourced and not _was_composite` (Task 1 tree) | `pytest "tests/test_analytics_runner.py::test_csv_deleted_key_broker_row_omits_series_completeness"` | `FAILED ...::test_csv_deleted_key_broker_row_omits_series_completeness` / `1 failed` | `cp runner_t1.py` + `cmp` = `restored`; full file `113 passed` |
| N2 | dropped `and not _is_broker_sourced` from `_is_csv_upload` | `pytest "...::test_csv_keyed_run_omits_series_completeness_from_every_payload[csv]"` | `FAILED ...[csv]` / `1 failed` | `cp runner_t1.py` + `cmp` = `restored`; `113 passed` |
| N3 | dropped `and _strategy_row.get("source") == "csv"` from `_is_csv_upload` | `pytest "...::test_csv_composite_cascade_marker_cleared_omits_series_completeness"` | `FAILED ...::test_csv_composite_cascade_marker_cleared_omits_series_completeness` / `1 failed` | `cp runner_t2.py` + `cmp` = `restored`; `228 passed` |
| N4 | `_stamp_user_supplied = not _members` became `= True` (read result ignored) | `pytest "...::test_csv_composite_members_present_omits_series_completeness"` | `FAILED ...::test_csv_composite_members_present_omits_series_completeness` / `1 failed` | `cp runner_t2.py` + `cmp` = `restored`; `228 passed` |
| N5 | `_stamp_user_supplied = True` inside the `except` branch | `pytest "...::test_csv_members_read_fails_logs_error_and_omits_series_completeness"` | `E AssertionError: a failed membership read must stamp nothing (fail-closed) — but 1/2 ...` / `1 failed` | `cp runner_t3.py` + `cmp` = `restored`; `120 passed` |
| N6 | `getattr(_members_res, "data", None)` became `getattr(..., None) or []` | `pytest "...::test_csv_members_read_non_list_payload_omits_series_completeness"` | `E AssertionError: a non-list membership payload must stamp nothing (fail-closed) — but 1/2 ...` / `1 failed` | `cp runner_t3.py` + `cmp` = `restored`; `120 passed` |
| N7 | `if _is_csv_upload:` became `if True:` around the read | `pytest -k no_members_read_outside` | `FAILED ...[wizard-keyless]`, `[wizard-keyed]`, `[csv-keyed]` / `3 failed` (`E AssertionError: a row outside the CSV-upload identity stamps nothing — but 1/2 ...`) | `cp runner_t3.py` + `cmp` = `restored`; `120 passed` |
| N8 | added `str(exc)` to the failure log's arguments | `pytest "...::test_csv_members_read_fails_logs_error_and_omits_series_completeness"` | `E AssertionError: the exception text (and any traceback) must not reach the log` / `1 failed` | `cp runner_t3.py` + `cmp` = `restored`; `120 passed` |

## Deviations from Plan

- **Failure arms not moved onto the member-aware helper.** The plan says every stamp-block arm moves to `_csv_supabase_mock_with_members`. The four terminal failure arms (insufficient history, truncation, config error, unrecoverable) carry no `source`, never reach the stamp and never read `strategy_keys`, so moving them would change nothing they can observe. Left as written (surgical-change rule); the Task 1-3 arms all use the helper.
- **N4 form.** "Ignore the read's result" was neutered as `stamp = True` on the list branch (the non-list and exception branches stay closed), which isolates the membership check exactly.
- **Ledger file.** The `gsd-plan-head-before-267-01` ledger could not be written under the shared git dir from this worktree-isolated agent (write refused), so `plan_head_before` is the phase-base sha recorded before the first edit, and `commits: 3` is `git rev-list --count 5c42ff0d3..HEAD` measured before the SUMMARY commit.

Otherwise the plan was executed as written. No auth gates, no stubs, no new threat surface beyond the plan's threat model (T-267-01 to T-267-04 mitigated and proven by the arms above).

## Self-Check: PASSED

- `analytics-service/services/analytics_runner.py`: FOUND (`_is_csv_upload`, `table("strategy_keys")`, `db_read_with_retry` present; the old stamp line and "It self-heals" absent; `_clear_stale_by_basis = _was_composite` and `_was_composite = bool(existing_flags.get("composite"))` still 1 each).
- `analytics-service/tests/test_analytics_runner.py`: FOUND (`def _csv_supabase_mock_with_members` once).
- Commits `da8ace387`, `5f39cfaff`, `1680f5f6b`: FOUND on `gsd/phase-267`.

## Superseded by review round 1 (2026-12-10)

Fix commit `2b29cacac` (WR-01, WR-02) changed part of this plan's design. The rows above are kept as the record of what this plan did.
- The `strategy_keys` membership read moved to the top of `run_csv_strategy_analytics`, before `_mark_computing`. A failed or non-list read now raises `CsvMembershipReadUnavailable` (transient) instead of logging and completing. The "never raises" key decision above no longer holds.
- The N5, N6 and N8 arms were renamed `..._raises_transient_before_any_write`. Their RED and GREEN proof for the moved read, and the new query-argument pins, is recorded verbatim in `267-REVIEW.md` under "Fix round 1".
