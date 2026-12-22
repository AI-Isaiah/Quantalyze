---
phase: 304-sentryalerts-every-founder-alert-reaches-the-founder-through
plan: 06
subsystem: analytics-service / ops alerting
tags: [sentry, ops-alert, mt5-scrub, retry]
status: complete
requires: [304-05]
provides:
  - "a scrub-row outage page that is retried until Sentry has taken it"
affects: []
key-files:
  created: []
  modified:
    - analytics-service/services/mt5_validation_liveness.py
    - analytics-service/tests/test_mt5_validation_liveness.py
    - analytics-service/services/mt5_outage_alert.py
    - analytics-service/services/ops_alert_open.py
    - analytics-service/routers/cron.py
    - analytics-service/tests/conftest.py
    - analytics-service/tests/test_mt5_relaunch_debt_alert.py
    - analytics-service/tests/test_readmit_ceiling_alert.py
    - analytics-service/tests/test_ops_staleness_parity.py
key-decisions:
  - "A cold reader takes its cursor from the row before it waits for the page, so a later scrubbed row cannot drop an undelivered row."
  - "The reader loop branches on the request's event: the send's return value now means the reader may move past the row, not that a recovery was sent."
metrics:
  duration: about 17 min, including waits on the heavy-command lock
  completed: 2026-12-22
actuals:
  tokens: 3022
  tasks: 2
  commits: 5
commits: 5
plan_head_before: a12905448bf8e26362c2ad7253098f5055340b62
plan_head_after: 50bd7c5f0549e38803fa04898b56d651c1e0cb65
---

# Phase 304 Plan 06: the scrub-row outage page is retried until delivered

A scrub row whose outage page Sentry did not take is now paged again on the next monitor tick,
and the rows behind it wait. The Python alert path's comments describe Sentry only.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 | 54bf31245 | feat(304-06): page a scrub row again until Sentry has taken its outage page |
| 2 | 50bd7c5f0 | docs(304-06): describe the one alert channel in the Python comments |

`commits: 5` is `git rev-list --count plan_head_before..plan_head_after`. Three of the five are
plan 304-04's, committed into the same branch in between.

## Verification

- Task 1: `test_mt5_validation_liveness.py` and `test_mt5_session_monitor.py`: `147 passed in 16.78s`.
- After Task 2: the five files of Task 2 plus `test_mt5_session_monitor.py`:
  `321 passed, 1 warning in 24.34s`.
- `mypy --strict` on `services/mt5_validation_liveness.py`:
  `Success: no issues found in 1 source file`.
- The wording grep prints nothing (exit 1).
- Task 2 changes comments and docstrings only: for all eight touched files the syntax tree with
  docstrings blanked is the same before and after.
- `ruff check` on the eight files: 4 findings (F811 in `test_mt5_relaunch_debt_alert.py`, three
  F401 in `test_mt5_validation_liveness.py`), all in code this plan did not change.
- The other test files that reach the reader, `test_alert_path_handlers_log_at_error.py` and
  `test_mt5_concurrency.py`: `55 passed in 22.72s`.
- RED before implementation: `4 failed, 64 passed in 14.80s` (the four new tests).

## PROOF-01 neuters

All in `services/mt5_validation_liveness.py`. Each: `cp` out, edit, run, `cp` back, `cmp`
(all identical). Command, from `analytics-service/`:
`lockf -k /tmp/quantalyze-heavy.lock ../../quantalyze/analytics-service/.venv/bin/python -m pytest tests/test_mt5_validation_liveness.py -q -p no:cacheprovider`

**1. Do not clear the paged row** (`_SCRUB_STATE.last_paged_identity = None` became `pass`).

```
RED   E       AssertionError: assert ['failed:7c92...led:d2791864'] == ['failed:7c92...led:7c92cf1e']
      FAILED tests/test_mt5_validation_liveness.py::test_a_scrub_page_that_reached_no_channel_is_sent_again_on_the_next_tick_and_once_delivered_not_repeated
      FAILED tests/test_mt5_validation_liveness.py::test_rows_behind_an_undelivered_page_wait_and_drain_in_order_once_it_is_delivered
      FAILED tests/test_mt5_validation_liveness.py::test_a_tick_cancelled_while_waiting_on_an_outage_page_pages_the_row_again
      FAILED tests/test_mt5_validation_liveness.py::test_a_cold_reader_does_not_lose_an_undelivered_row_to_a_later_scrub
      4 failed, 64 passed in 14.28s
GREEN 68 passed in 13.77s
```

**2. Advance the cursor in spite of an undelivered page**
(`if not await _send_scrub_page(request): break` became `await _send_scrub_page(request)`).

```
RED   E       AssertionError: assert ['failed:7c92...led:9d3e622d'] == ['failed:7c92...led:7c92cf1e']
      FAILED tests/test_mt5_validation_liveness.py::test_a_scrub_page_that_reached_no_channel_is_sent_again_on_the_next_tick_and_once_delivered_not_repeated
      FAILED tests/test_mt5_validation_liveness.py::test_rows_behind_an_undelivered_page_wait_and_drain_in_order_once_it_is_delivered
      FAILED tests/test_mt5_validation_liveness.py::test_a_cold_reader_does_not_lose_an_undelivered_row_to_a_later_scrub
      3 failed, 65 passed in 14.49s
GREEN 68 passed in 13.67s
```

**3. A plain check after the await instead of the `finally`.** Only the cancellation test goes red.

```
RED   E       AssertionError: assert ['refused:7c92cf1e'] == ['refused:7c9...sed:7c92cf1e']
      FAILED tests/test_mt5_validation_liveness.py::test_a_tick_cancelled_while_waiting_on_an_outage_page_pages_the_row_again
      1 failed, 67 passed in 13.71s
GREEN 68 passed in 13.60s
```

(The assertion line was captured on a second run of the same edit with `-k`.)

**4. Remove the cold-cursor placement** (the two lines setting `state.cursor_completed_at`).

```
RED   E         At index 1 diff: ('recovered', 'recovered_from_failed:7c92cf1e') != ('outage', 'failed:7c92cf1e')
      FAILED tests/test_mt5_validation_liveness.py::test_a_cold_reader_does_not_lose_an_undelivered_row_to_a_later_scrub
      1 failed, 67 passed in 13.64s
GREEN 68 passed in 13.72s
```

## Deviations from Plan

**1. [Rule 1] "Stop without advancing the cursor" is not enough on a cold reader.** A process that
has examined no row has no cursor. Its next cold read drops every row before the newest
`scrubbed` one. With the change exactly as the plan words it, one failed send followed by one
later `scrubbed` row dropped the undelivered row and sent a recovered notice for a page nobody
received (`1 failed, 67 passed`). The reader now takes its cursor from the row before it waits.
Added a fourth test and neuter. Commit 54bf31245.

**2. Stale "decided at once" comments.** Since plan 304-05 credits a page on confirmation, a new
recovered notice is not decided when `page` returns. Besides the two named constant comments,
the `_PROBE_TRACKER_OPEN_PAGE_CALLS` comment and one docstring in
`tests/test_mt5_validation_liveness.py` said otherwise and were reworded. That goes beyond the
mail wording Task 2 was limited to, and that test file is not in Task 2's file list. The budget
of two calls is unchanged and is now the upper case.

**3. One docstring outside Task 2's list.** A wider search for `email` found
`tests/test_ops_staleness_parity.py` naming the removed mail; it was reworded in a follow-up
commit, with the readmit test's docstring tightened.

**4. Branch.** Commits are on `phase-304-sentryalerts`, as the caller directed.

## Not changed, recorded

- The three `mt5_server_clock` pages in `services/job_worker.py` also ignore their outcome. Per
  the plan (not re-measured here), the window is released when a page is not delivered and the
  next derive reads the clock and pages again. The `reading_insert_failed` page fires only on a
  job's final attempt.
- `tests/test_raw_5xx_census.py` still says "(Sentry, email)" inside a justification string. It
  is a data value, not a comment or docstring, so it was left.
- The durable open-page record is still written while a row page is undelivered. A restart in
  that state followed by a `scrubbed` row sends a recovered notice for an outage nobody received.

## Known limits and not proven

- A row with no `completed_at` text cannot be placed, so a cold reader can still lose it.
- A cold tick cancelled during the wait and then followed by a scrub is covered by where the
  cursor is set, but no test pins that combination.
- Several slow answers in one batch can exceed `READ_TICK_BOUND_S`; that tick counts as a failed
  read until the next good one.
- No real Sentry event was sent. Full Python and vitest suites and repo-wide mypy were not run.

## Known Stubs

None.

## Self-Check: PASSED

- FOUND: analytics-service/services/mt5_validation_liveness.py, analytics-service/tests/test_mt5_validation_liveness.py
- FOUND: 54bf31245, 50bd7c5f0 (ancestors of HEAD)
