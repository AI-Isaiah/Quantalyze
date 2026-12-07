---
phase: 245-alertpage-an-mt5-outage-pages-once-recovers-once-and-closes
plan: 01
subsystem: analytics-service MT5 outage alerting
tags: [mt5, ops-alert, outage-tracker, relaunch-debt, in-flight-guard, level-triggered]
status: complete

requires:
  - phase: 164.6.8
    provides: mt5_outage_alert tracker, ops_alert_open durable open-page record, relaunch-debt page (plan 07)
provides:
  - "_RECOVERED_IN_FLIGHT guard: no second RECOVERED (and no false 'restarted' text) while a recovered notice's outcome is held"
  - "note_relaunch_debt_state: level-triggered relaunch-debt settle, called at the top of every heal tick"
  - "fake-clock pins for held-wait duplicate, in-flight leak, debt paid outside the heal check, held debt settle, relapse rows"
affects: [245-02, 245-03]

actuals:
  tokens: 5500
  tasks: 3
  commits: 3
plan_head_before: 7f9a8960f7e40280d673b6ba5e6b76303ac76b4c
plan_head_after: 063464cd59313015a585d9b0a9232c531259fc81

tech-stack:
  added: []
  patterns:
    - "in-flight set released at three sites (finally, task done-callback, not-scheduled finally)"
    - "level-triggered settle gated on the process-local paged flag, so an idle tick adds no durable read"

key-files:
  created: []
  modified:
    - analytics-service/services/mt5_outage_alert.py
    - analytics-service/services/mt5_relogin.py
    - analytics-service/tests/test_mt5_outage_alert.py
    - analytics-service/tests/test_mt5_relaunch_debt_alert.py

key-decisions:
  - "The in-flight mark is added synchronously right after page returns, before the task is created or the inline close is awaited (a task body does not start until the next loop turn)."
  - "Release is by a done-callback as well as the finally: a task cancelled before its first step never runs its finally (RESEARCH Pitfall 1)."
  - "The level-triggered settle runs after the heal's starting INFO line and the after-outcome settle stays byte-identical, so a debt paid by the tick settles in the tick."

requirements-completed: [ALRT-01]

duration: 35min
completed: 2026-11-28
---

# Phase 245 Plan 01: Episode exactly-once (in-flight guard, level-triggered debt settle, relapse pin) Summary

An MT5 outage episode now produces one open, one recovered and one close in the two cases that broke it at HEAD: a second healthy reading during a held recovered wait no longer sends a duplicate RECOVERED that falsely says the service restarted, and a relaunch-debt page whose debt is paid outside the heal tick's own check now gets its one recovered notice at the next heal tick. The relapse case is pinned over the real open-page functions.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | f7b05130f | fix(245-01): no duplicate RECOVERED while a recovered notice's outcome is held |
| 2 | cca2d0c1e | fix(245-01): a debt paid outside the heal check settles the debt page at the next tick |
| 3 | 063464cd5 | test(245-01): relapse inside the hour opens and closes one row per episode |

## What changed

- `services/mt5_outage_alert.py`: NEW `_RECOVERED_IN_FLIGHT` set and `_release_in_flight` helper; `_durable_recovery_request` returns None for an in-flight source (without marking it checked); `_send_recovered` marks the source after `page` returns, registers a done-callback on the held task and discards in its not-scheduled `finally`; `_finish_recovered` discards in its `finally`; `_reset_outage_state_for_tests` clears the set; NEW `note_relaunch_debt_state(*, debt_owed)` (IN-06 never-raises shape, handlers born at ERROR, class name only).
- `services/mt5_relogin.py`: imports `note_relaunch_debt_state`; `_page_for_outage_alert`'s `**kwargs` widened to `object`; ONE awaited call right after the `starting` INFO line. The after-outcome settle block is byte-identical.
- Tests: `_held_page_calls` helper plus 4 new tests in `test_mt5_outage_alert.py` (and one `_TRACKER_ENTRY_POINTS` entry); 2 new tests in `test_mt5_relaunch_debt_alert.py`.

## RED-first lines (each recorded before the implementation)

- Task 1, at HEAD: `test_a_second_healthy_reading_during_the_held_wait_sends_no_second_recovered` -> `AssertionError: paged 2 times, expected 1` (the second page carried "after the analytics service restarted while a page was open", RESEARCH Repro B). `test_a_held_recovery_cancelled_before_it_starts_leaves_no_source_in_flight` -> `AttributeError: module 'services.mt5_outage_alert' has no attribute '_RECOVERED_IN_FLIGHT'`.
- Task 2, at HEAD: `test_a_debt_paid_outside_the_heal_check_sends_one_recovered_at_the_next_tick` -> `AssertionError: recovered pages: 0, expected 1` (RESEARCH Repro A). `test_a_held_debt_settle_is_not_duplicated_by_the_same_ticks_healthy_reading` -> `AssertionError: paged 0 times, expected 1` (no settle yet; its precondition assertion that the healthy jobs reading reached the tracker held). `test_the_level_triggered_settle_...` -> `AttributeError: module 'services.mt5_outage_alert' has no attribute 'note_relaunch_debt_state'`. With `note_relaunch_debt_state` in `_TRACKER_ENTRY_POINTS`, both test modules failed at collection with the same AttributeError, so the three tests were run once with that one line removed from a byte backup (restored by `cp` afterwards) to read the first two lines above.
- Task 3: `test_a_relapse_inside_the_hour_opens_and_closes_one_row_per_episode` was GREEN on first run (RESEARCH measured the relapse page count GREEN at HEAD, and the plan 01 changes do not alter it). It was not run against the pre-plan code, so "GREEN at HEAD" is not claimed here; the pin is on rows and its gates are proven by N6 and N6b below.

## PROOF-01 (neuter -> RED naming the arm -> `cp` restore from byte backup -> `cmp` -> GREEN), verbatim

Backups under the session scratchpad `245/01/`; no git checkout, restore or stash was used.

**N1** (removed the `_RECOVERED_IN_FLIGHT` condition from `_durable_recovery_request`'s first lock block):
```
E       AssertionError: paged 2 times, expected 1
1 failed in 4.60s
cmp=0
```

**N2** (restored, then removed only the second done-callback in `_send_recovered`):
```
E       AssertionError: in-flight entry leaked: the re-send can never happen
1 failed in 4.59s
cmp=0
```
GREEN after N1/N2 restore: `98 passed in 7.33s` (the two new tests plus the whole `tests/test_mt5_outage_alert.py` of that moment).

**N3** (deleted the new awaited call in `heal_mt5_terminal_session`):
```
E       AssertionError: recovered pages: 0, expected 1
1 failed in 9.99s
cmp=0
```

**N4** (made `note_relaunch_debt_state` call `note_relaunch_debt_settled()` unconditionally):
```
E       AssertionError: an idle tick read the durable record
1 failed in 7.50s
cmp=0
```

**N5** (removed Task 1's `_RECOVERED_IN_FLIGHT` condition, proving the held-debt test can fail):
```
E       AssertionError: paged 2 times, expected 1
1 failed in 7.13s
cmp=0
```
GREEN after N3/N4/N5 restore: `410 passed, 1 warning in 15.13s` (the four named node ids plus `test_mt5_relaunch_debt_alert.py`, `test_mt5_outage_alert.py`, `test_mt5_relogin.py`).

**N6** (in `_finish_recovered`, replaced the `close_open_page` call with `closed = False`):
```
E           AssertionError: [('outage', 'ipc_fault'), ('recovered', 'recovered_from_ipc_fault'), ('outage', 'dark'), ('recovered', 'recovered_from_dark'), ('recovered', 'recovered_from_dark'), ('recovered', 'recovered_from_dark')]
1 failed in 5.11s
cmp=0
```
The page-list arm fires first here (the unclosed record is re-sent by every later healthy reading), so a second neuter proved the row-count arm:

**N6b** (disabled the `record_open_page` call in `_send_request`):
```
E           AssertionError: opened 0 rows, expected 2
1 failed in 5.09s
cmp=0
```
GREEN after N6/N6b restore: `1 passed in 4.68s`.

## Verification

- Suite count line (Task 3 gate: relapse test, `test_ops_alert.py`, `test_mt5_outage_alert.py`, `test_ops_alert_open.py`, `test_mt5_validation_liveness.py`, `test_mt5_session_monitor.py`, `test_mt5_relaunch_debt_alert.py`, `test_mt5_relogin.py`, `test_mt5_session_episodes.py`): `744 passed, 1 warning in 14.95s`.
- mypy strict (command from the plan, run after each task): `Success: no issues found in 148 source files`.
- `git diff --stat 394954f44 --` over `ops_alert.py`, `ops_alert_open.py`, `mt5_validation_liveness.py`, `mt5_session_monitor.py`, `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `supabase`: empty (no file outside this plan's scope changed). The plan's `git diff --quiet ...; echo` form was refused by the sandbox's worktree guard as too complex, so the equivalent `--stat` form was used.
- Acceptance greps: `note_relaunch_debt_state` non-comment lines in `mt5_relogin.py` = 2; `**kwargs: str` = 0; the after-outcome settle line = 1; non-comment `_RECOVERED_IN_FLIGHT` lines in `mt5_outage_alert.py` = 10 (>= 6).
- `node scripts/verify-plan-anchors.mjs` on the plan: `OK: 1 plan file(s), no stale claims.`

## TODOS entries this plan closes

`164.6.8-R4-SFH-F1-DUPLICATE-RECOVERY` and `164.6.8-F4-WR03-DEBT-PAGE-NEVER-ENDS`. Not deleted here (prohibition); plan 03's last task deletes them from `TODOS.md` and the ship's CHANGELOG names them.

## Documented limits (comments and docstrings carry them)

- The neighbouring race: one `_RECOVERED_IN_FLIGHT` entry per source, so a second held task for the same source (a full new run that pages and recovers inside the held wait) shares it. Not reachable at tick cadence (RESEARCH R4-SFH-F1); documented in the set's comment, not fixed.
- Level-triggered sampling: a debt paid and owed again between two heal ticks is never observed unowed and reads as one episode.

## Deviations from Plan

None - plan executed as written. Two notes, neither a deviation from intent:
- RED for Task 2's first two tests was read with the `_TRACKER_ENTRY_POINTS` line temporarily removed from a byte backup (collection otherwise errors on the missing symbol); restored by `cp`.
- N6b was added beyond the plan's single N6 so the row-count arm of the relapse test is itself proven to bite.

## Known Stubs

None.

## Threat Flags

None. The one new log call site (`note_relaunch_debt_state`) logs the exception class name only.

## Self-Check: PASSED

- FOUND: analytics-service/services/mt5_outage_alert.py, analytics-service/services/mt5_relogin.py, analytics-service/tests/test_mt5_outage_alert.py, analytics-service/tests/test_mt5_relaunch_debt_alert.py
- FOUND commits: f7b05130f, cca2d0c1e, 063464cd5 (`git rev-list --count 7f9a8960f..HEAD` = 3 before this SUMMARY)
