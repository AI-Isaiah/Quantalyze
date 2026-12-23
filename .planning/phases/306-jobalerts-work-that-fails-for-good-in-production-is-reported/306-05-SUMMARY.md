---
phase: 306-jobalerts-work-that-fails-for-good-in-production-is-reported
plan: 05
subsystem: alerting
tags: [sentry, cron-monitors, pg-cron, runbook]
requires: ["306-01", "306-04"]
provides:
  - "Sentry check-ins for the nightly sync (cron-sync) and the hourly staleness check (ops-staleness-check)"
  - "runbook section on ops alerts and cron monitors"
affects: []
tech-stack:
  added: []
  patterns: ["the check-in carries the monitor's settings, so the monitor is defined in code"]
key-files:
  created:
    - analytics-service/services/cron_checkins.py
    - analytics-service/tests/test_cron_checkins.py
  modified:
    - analytics-service/routers/cron.py
    - analytics-service/main_worker.py
    - analytics-service/tests/test_main_worker.py
    - analytics-service/tests/test_readmit_ceiling_alert.py
    - docs/runbooks/sentry-triage.md
decisions:
  - "A row whose time cannot be read is logged as a failed read (WARNING, class name only) and sends no check-in"
requirements-completed: []
completed: 2026-12-23
status: complete
actuals:
  tokens: 6260
  tasks: 2
  commits: 8
plan_head_before: fcbe1acde0f68a63203d695e352ed75f99359913
plan_head_after: f2cb5edda260d2577c5db99925e493f34fb8d383
---

# Phase 306 Plan 05: cron monitors Summary

Sentry now gets a check-in when the nightly sync starts and ends, and one for every new hourly staleness-check row, so it can notice when either schedule stops.

`commits: 8` is the measured range. Three are this plan's; the other five belong to plan 306-04, which ran on the same branch at the same time.

## What changed

- `services/cron_checkins.py` (new): both monitor configurations, `cron_sync_monitor()` and `check_in_ops_staleness()`.
- `routers/cron.py`: the run inside `_heartbeat_cron_sync` is wrapped in the monitor. The reply, the errors and the heartbeat row are unchanged, and the row write is outside the timed run.
- `main_worker.py`, 11 added lines: one import and one guarded call in `watchdog_loop`, after the readmit guard.
- The runbook has a section "Ops alerts and cron monitors": what the `compute_job` and `reconciliation` alerts mean, both monitors with their settings, and the alert rule they need.

## Commits

- `afc857d76` feat: a nightly sync run checks in at Sentry
- `8cb6a51a0` test: the hourly staleness check sends one check-in per new row (RED)
- `f2cb5edda` feat: the hourly staleness check is seen from outside (GREEN), with the runbook

## Verification

- Plan anchors: `OK: 1 plan file(s), no stale claims.`
- Task 1, RED: `7 failed, 1 passed in 6.71s`. The one that passed is the case without a Sentry client, which must hold before and after. GREEN, 5 files: `252 passed, 1 warning in 8.50s`
- Task 2, RED: `4 failed, 2 passed, 163 deselected, 3 errors in 6.42s`. This run selected the watchdog and check-in tests only; the reader's no-row and failed-read cases were not in it. GREEN, 10 files: `547 passed in 17.11s`
- mypy strict: `Success: no issues found in 3 source files`
- `cron_sync_monitor()` occurs once in `routers/cron.py`, `check_in_ops_staleness()` once in `main_worker.py`. `tests/test_cron_router.py` is not edited.
- The tests use the real SDK and the real `_redact_before_send`; only the transport is replaced. No event was sent to Sentry.

## PROOF-01

Each neuter was edited in place, run, restored from a byte backup and compared. All four `cmp` were clean.

| # | Edit | Test | RED | GREEN |
|---|---|---|---|---|
| 1 | `routers/cron.py`: the context manager became `if True:` | `test_cron_checkins.py`, tracer | `FAILED tests/test_cron_checkins.py::test_tracer_a_finished_cron_sync_run_sends_in_progress_and_then_ok`, `1 failed, 17 deselected in 5.36s` | `1 passed, 17 deselected in 5.17s` |
| 2 | `cron_checkins`: `_last_sent = started_at` removed | `test_cron_checkins.py` | `FAILED tests/test_cron_checkins.py::test_a_new_row_sends_one_ok_check_in_and_the_next_ticks_send_none`, `1 failed, 17 deselected in 5.41s` | `1 passed, 17 deselected in 5.36s` |
| 3 | `cron_checkins`: the one-hour limit became `if False:` | `test_cron_checkins.py` | `FAILED tests/test_cron_checkins.py::test_a_row_over_one_hour_old_or_no_readable_row_sends_none[over-one-hour]`, `1 failed, 4 passed, 13 deselected in 5.27s` | `5 passed, 13 deselected in 5.27s` |
| 4 | `main_worker`: the guard around the call removed | `test_main_worker.py` | `FAILED tests/test_main_worker.py::TestLoopFailureIsolation::test_watchdog_loop_checks_in_on_each_pass_and_survives_it_raising`, `1 failed, 133 deselected in 5.31s` | `1 passed, 133 deselected in 5.12s` |

## Deviations from Plan

- **One more stub.** The survival test in `test_main_worker.py` stubbed only `watchdog_tick`, not the readmit reader as the plan says. Both are stubbed now, so the test reaches no database.
- **One more test file in the Task 2 run.** `test_alert_path_handlers_log_at_error.py` was added to the plan's list.

## Known limits

- The check-in is remembered once it is handed to the SDK, not once Sentry has it. A lost one is not sent again. For `ops-staleness-check` a single loss raises no issue (two misses are needed). A lost `cron-sync` check-in can raise a false missed-run issue.

## For the coordinating session

- After the deploy, both monitors should exist after the next 00:10 and :40 UTC. The Sentry plan must allow two.
- They notify nobody until an alert rule exists: tag `monitor.slug` is set, production, same action as "Founder alert (304)".
- D-28: all five plans ship in one PR; no figure moves, so nothing is held.

## Known Stubs

None.

## Self-Check: PASSED

Both created files exist, and the three commits are on the branch.
