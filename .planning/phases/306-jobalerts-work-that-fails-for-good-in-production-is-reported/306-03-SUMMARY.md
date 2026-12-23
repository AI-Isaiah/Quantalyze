---
phase: 306-jobalerts-work-that-fails-for-good-in-production-is-reported
plan: 03
subsystem: logging
tags: [logging, railway, uvicorn, structlog, redaction]
requires: []
provides:
  - "configure_stdlib_logging: stdlib and uvicorn lines are one-line JSON on stdout"
  - "structlog lines carry message and one of debug, info, warn, error"
affects: []
tech-stack:
  added: []
  patterns: ["one JSON formatter on the root logger; uvicorn's loggers propagate to it"]
key-files:
  created:
    - analytics-service/tests/test_json_log_lines.py
  modified:
    - analytics-service/services/logging_config.py
    - analytics-service/main.py
    - analytics-service/main_worker.py
    - analytics-service/tests/test_logging_config.py
decisions:
  - "main_worker.py imports configure_stdlib_logging on its own line, so its diff stays at the plan's limit of 8 changed lines"
requirements-completed: []
completed: 2026-12-23
status: complete
actuals:
  tokens: 3960
  tasks: 2
  commits: 4
plan_head_before: 4f356548095a770afa27acb320e4191ce83ef880
plan_head_after: 49267f26dd5f0edd24e3b6d03edbe85aa691bb8b
---

# Phase 306 Plan 03: real log severity Summary

Every line from `main.py` and `main_worker.py`, uvicorn's included, is one line of JSON on stdout with a level Railway reads, and the redaction still holds in a fresh interpreter.

## What changed

- `services/logging_config.py`: a JSON line formatter and `configure_stdlib_logging(level)` (D-15). It empties the handlers of `uvicorn` and `uvicorn.access` and lets them propagate (D-16), and sets `httpx` to WARNING (D-17). A traceback stays inside `message` and is the scrubbed one.
- One structlog processor after the redaction copies `event` to `message` and maps `level` (D-18). `event` stays.
- `main.py` and `main_worker.main()` call the function in place of `basicConfig`.
- `tests/test_json_log_lines.py` runs both entrypoints in a fresh interpreter, with uvicorn's own logging config applied first for the API (D-19).

## Commits

- `0407c541d` test: every line both entrypoints write is one JSON line
- `e786121d7` feat: stdlib and uvicorn lines are one-line JSON on stdout
- `e658df724` test: structlog lines use Railway's names, a traceback is one redacted line
- `49267f26d` feat: structlog lines carry message and Railway's level names

## Test readings

- Task 1 tests before the code: `4 failed in 9.03s`. After, with the two redaction files: `31 passed in 12.06s`.
- Task 2 tests before the code: `2 failed, 12 passed in 8.22s` (the `message` case and the level case). The traceback, newline and denylist cases already passed on Task 1's code; neuter 1 is the proof for the traceback case.
- Task 2 full command (11 files): `232 passed, 1 warning in 14.05s`.
- mypy strict: `Success: no issues found in 3 source files`.
- `TestEntrypointOrdering` is green and unedited.

## Neuters (PROOF-01)

Each from a byte backup of `services/logging_config.py`. The run is `tests/test_json_log_lines.py tests/test_logging_config.py`. Every restore printed `cmp-clean`.

1. Formatter uses the unscrubbed traceback
   - RED: `FAILED tests/test_json_log_lines.py::test_a_logged_exception_is_one_json_line_and_its_credential_is_gone` (also the message/argument case, which checks the whole output), `2 failed, 12 passed in 8.57s`
   - GREEN: `14 passed in 8.16s`
2. Handlers of `uvicorn.access` kept
   - RED: `FAILED tests/test_json_log_lines.py::test_tracer_every_stdlib_line_the_api_writes_is_one_json_object` (and three more that parse the same stdout), `4 failed, 10 passed in 8.24s`
   - GREEN: `14 passed in 8.20s`
3. `setLogRecordFactory` skipped
   - RED: `FAILED tests/test_json_log_lines.py::test_a_credential_in_the_message_and_in_an_argument_is_absent` (and the `main_worker.main` case), `2 failed, 12 passed in 8.24s`
   - GREEN: `14 passed in 8.34s`
4. httpx level dropped
   - RED: `FAILED tests/test_json_log_lines.py::test_httpx_info_is_not_written_httpx_warning_is` (and the `main_worker.main` case), `2 failed, 12 passed in 8.26s`
   - GREEN: `14 passed in 8.18s`
5. Level map dropped from the processor
   - RED: `FAILED tests/test_logging_config.py::TestConfigureLogging::test_structlog_levels_are_debug_info_warn_error`, `1 failed, 13 passed in 8.35s`
   - GREEN: `14 passed in 8.25s`

## Deviations from Plan

- `main_worker.py`: the plan says to extend the existing import and also allows at most 8 changed lines. Extending it gives 9, so the new name has its own import line and the diff is 8.
- `commits: 4` counts this plan's own commits. Plan 306-04 commits to the same branch at the same time, so a range count would include its work.

## Known limits, unchanged by this plan

- The structlog redaction works on field names. A credential written inside the `event` text itself was not scrubbed before and is not now; `message` copies that text.
- A log call whose template does not fit its arguments is still reported by Python's own logging as plain text on stderr.

## Not done here

- After the deploy: one read of the Railway log for the info tag on uvicorn and worker lines, and no httpx request line (phase agent).

## Self-Check: PASSED

## PROOF-01 for the review fixes

| Gate | Neuter | RED | GREEN |
|---|---|---|---|
| a Python warning is one JSON line (`9d22b454f`) | code before the fix | 1 failed | passed |
