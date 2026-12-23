---
phase: 306-jobalerts-work-that-fails-for-good-in-production-is-reported
plan: 01
subsystem: alerting
tags: [sentry, ops-alert, compute-jobs, mt5]
requires: []
provides:
  - "ops_alert.page(every_event=True): one Sentry event per call on a grouped issue"
  - "ops-alert sources compute_job and reconciliation (the second is used by plan 306-04)"
  - "page_final_job_failure: one alert per compute job that fails for good"
affects: [306-04]
tech-stack:
  added: []
  patterns: ["a floor log line on a logger Sentry ignores, when the capture is already the event"]
key-files:
  created:
    - analytics-service/services/job_failure_alert.py
    - analytics-service/tests/test_job_failure_alert.py
  modified:
    - analytics-service/services/ops_alert.py
    - analytics-service/main_worker.py
    - analytics-service/tests/test_ops_alert.py
    - analytics-service/tests/test_main_worker.py
    - analytics-service/tests/test_alert_path_handlers_log_at_error.py
decisions:
  - "Uuids are removed before hashing foreign text, or one fault on two strategies would open two issues"
  - "An unreadable MT5 page or venue logs a WARNING, not an ERROR, because the failure itself is paged right after"
requirements-completed: []
completed: 2026-12-23
status: complete
actuals:
  tokens: 8355
  tasks: 3
  commits: 8
plan_head_before: 31f414490901a912fba736aa9334b5bdb8c417d1
plan_head_after: 278018ee7a8b1527689779d99c8f8edbfb057424
---

# Phase 306 Plan 01: final job failure alert Summary

A compute job the queue finalizes as failed now raises one Sentry event on the existing ops-alert channel, grouped by job kind and error class, with no error text in it.

`commits: 8` is the measured range. Five are this plan's; the other three belong to plan 306-02, which ran on the same branch at the same time.

## What changed

- `services/ops_alert.py`: sources `compute_job` and `reconciliation`; keyword `every_event`. With it, a call neither reads nor writes the hourly window, and a confirmed event inside the rule interval counts as delivered. Its floor line goes to a child logger that Sentry ignores, so Railway keeps the ERROR line and Sentry holds one event.
- `services/job_failure_alert.py` (new): `error_class` (five fixed names, our own leading words, or `other_<8 hex>`) and `page_final_job_failure`, which never raises and does not wait for delivery.
- `main_worker.py`, 12 added lines: the helper is called in the FAILED branch when the mark landed, and in the catch-all when the fallback mark landed.
- Silent cases: an attempt that runs again; a permanent `validate failed: ` of `process_key_long`; a transient failure of an MT5 login kind on an MT5 key while the jobs-terminal outage page is open (one WARNING line).

## Commits

- `9e894f9fa` feat: a compute job that fails for good raises one ops alert
- `0870afaed` test: the error class (RED)
- `e084f263b` feat: the error class (GREEN)
- `5113b93f5` test: MT5 outage and refused key (RED)
- `278018ee7` feat: MT5 outage and refused key (GREEN)

## Verification

- Plan anchors: `OK: 1 plan file(s), no stale claims.`
- First Task 3 suite (10 files): `514 passed, 1 warning in 17.69s`
- Second Task 3 suite (6 files): `168 passed, 28 skipped`. All 28 skips are in `test_compute_jobs_fencing.py`: 25 need the live test database, 3 are existing "P1 TODO flaky ReadTimeout" skips.
- mypy strict on the three source files: `Success: no issues found in 3 source files`
- RED before GREEN: Task 1's four `every_event` tests `4 failed`; Task 2 `12 failed, 6 passed`, then `18 passed`; Task 3 `6 failed, 35 passed`, then green in the suite above.
- Task 1's tracer and placement tests were not run against the old source. Neuters 1 and 2 are the proof that they can fail.

## PROOF-01

Each neuter was edited in place, run, restored from a byte backup and compared. All five `cmp` were clean. Command for each: `python -m pytest <file> -q -p no:cacheprovider -k <test>`.

| # | Edit | File, test | RED | GREEN |
|---|---|---|---|---|
| 1 | `main_worker`: `if not late_failed_mark:` before the helper became `if True:` | `test_main_worker.py`, `the_helper_runs_only_after_a_landed_failed_mark` | `FAILED ...[swallowed-55006]`, `assert 1 == 0`, `1 failed, 5 passed, 127 deselected in 5.59s` | `6 passed, 127 deselected in 5.09s` |
| 2 | `job_failure_alert`: the finality check became `if False:` | `test_job_failure_alert.py`, `an_attempt_that_runs_again_sends_nothing` | `Left contains one more item: {'message': 'ops alert [outage] source=compute_job ...`, `1 failed, 40 deselected in 5.33s` | `1 passed, 40 deselected in 5.21s` |
| 3 | `error_class`: the hash became `text[:40]` | `test_job_failure_alert.py`, `foreign_text_leaves_only_as_other` | `AssertionError: assert None`, `1 failed, 40 deselected in 5.12s` | `1 passed, 40 deselected in 5.10s` |
| 4 | `job_failure_alert`: an unreadable open page answered covered | `test_job_failure_alert.py`, `an_unreadable_open_page_is_not_an_outage` | `Expected page to have been awaited once. Awaited 0 times.`, `1 failed, 40 deselected in 5.16s` | `1 passed, 40 deselected in 5.16s` |
| 5 | `ops_alert`: `if not every_event:` at the window became `if True:` | `test_ops_alert.py`, `every_event_sends_each_page_of_one_cause` | `assert ['job-1'] == ['job-1', 'job-2']`, `1 failed, 52 deselected in 5.40s` | `1 passed, 52 deselected in 5.35s` |

## Deviations from Plan

- **Uuids removed before hashing (planned).** The plan asked for this to be recorded: D-03(c) first removed digits only, which leaves a uuid's letters in the text. The amended D-03 now says the same.
- **A second allow entry in the handler pin.** The plan named one, for the suppression line. The arm that answers "not covered" when the page or venue cannot be read needs one too: it logs at WARNING, because an ERROR line would be a second Sentry event for the same failure (R-1).

## Known limits

- A composite strategy without its own `api_key_id` has no venue to read, so its failures are sent during an MT5 outage too. That is D-06's direction: silence is never the fallback.
- A job finalized by the fallback mark gives two Sentry events: this alert and the existing ERROR line with the traceback, which D-05 keeps.
- An undelivered alert is logged at ERROR and not sent again (D-08).

## Self-Check: PASSED

Both created files exist, and the five commits are on the branch.

## PROOF-01 for the review fixes

| Gate | Neuter | RED | GREEN |
|---|---|---|---|
| signed urls and long hex ids give one class | removal of both from the text dropped | 2 failed | 2 passed |
| a refused resync is sent | the `onboard` condition dropped | 2 failed, 4 passed | 6 passed |
| example symbol and venue error page give one class (`9d22b454f`) | code before the fix | 2 failed | passed |

## PROOF-01 for the audit-row event (`11779c04f`)

| Gate | Neuter | RED | GREEN |
|---|---|---|---|
| no request data in the event | the empty context removed | 1 failed | passed |
| at most one an hour | the limit removed | 1 failed | passed |
| nothing for an attempt without a user | the check removed | 1 failed | passed |
| one event, not two | the channel's own log line left on | 1 failed | passed |
| the event exists | the call removed | 1 failed | passed |

427 tests in the nine touched files pass, mypy strict is clean on the eight changed modules.
