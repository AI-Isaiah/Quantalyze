---
phase: 266-keyaheadcap-the-no-advance-weekly-cap-releases-when-a-strate
plan: 02
subsystem: analytics-service
tags: [python, job-worker, ledger-refresh, key-mode-derive, pytest, mypy]

requires:
  - phase: 266-keyaheadcap
    provides: plan 01's fan-out narrowing (the release condition this helper now relies on)
provides:
  - "_enqueue_linked_strategy_recompute without the no-advance arm"
  - "two tests pinning the narrowed behaviour in both directions"
affects: [ledger-refresh, strategy-freshness]

actuals:
  tokens: 9000
  tasks: 2
  commits: 1

plan_head_before: e35871bba9fa4e9739bcffd8ea30027a72459dce
plan_head_after: 6f5a5ec5144670cebe62d197151603bffdc96949

tech-stack:
  added: []
  patterns:
    - "RED on the unmodified helper first, then a byte-backup neuter per kept hold"

key-files:
  created: []
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_key_mode_linked_strategy_recompute.py

key-decisions:
  - "Founder ruling 2026-12-06, 'Narrow the cap (Recommended)': the helper drops the no-advance arm rather than mirroring the fan-out's key-ahead conjunct, because it reaches its window check only after last_end < per_key_end"
  - "The constants comment names the fan-out function and its generated snapshot path, never a migration stamp"

requirements-completed: []

duration: not recorded
completed: 2026-12-06
status: complete
---

# Phase 266 Plan 02: the key-derive epilogue no longer holds a key-ahead re-derive behind the no-advance cap

**`_enqueue_linked_strategy_recompute` now enqueues a strategy's `derive_broker_dailies` whenever the key derive wrote a day the strategy lacks, even when the view reads `series_behind` and a completed derive-plus-compute pair is 30 hours or 6 days old. The 20-hour cooldown, the marks-paused weekly window and the in-flight guard are untouched and each is proven able to fail.**

## Accomplishments

- Removed the no-advance arm from the helper: the `series_behind` / age >= 8 / completed-kinds read, the `_read_completed` closure, and the now unused `stale_reason` extraction. `_read_last_return_date` selects `last_return_date` only.
- Rewrote the `# G4-1 (b), Phase 155.2 plan 16` constants comment: it states the mirrored admission as narrowed by Phase 266 and why the helper needs no no-advance read, and names `supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql` instead of a migration file. The docstring clause and the inline comment above `today = ...` were adjusted as the plan lists. The five `_LINKED_RECOMPUTE_*` constants and their values are byte-identical.
- Tests: the Phase 214 weekly-window test is replaced by `test_a_key_derive_that_runs_ahead_is_not_held_by_a_completed_refresh_inside_the_week` (30, 144, 192 hours) and `test_a_key_derive_that_runs_ahead_is_still_held_by_the_20_hour_cooldown_and_by_paused_marks` (cases `cooldown-20h`, `marks-paused-weekly`). `_Db`, `_Read` and every other test are byte-identical.
- No log line was added (CONTEXT Deferred Ideas).

## Deleted test, and why

`test_an_in_week_series_that_is_not_yet_8_days_old_keeps_the_ordinary_window` was deleted (CLAUDE.md Rule 9). Its premise, that the no-advance arm needs a last return date 8 or more days old, disappeared with the arm, and re-adding the old arm leaves it green (age 5 < 8), so it could no longer fail on any change to the removed logic. Its one surviving property, a completed refresh inside the week not holding a key-ahead strategy, is pinned more strongly by the rewritten test.

## Commit

| Commit | Subject |
|---|---|
| 6f5a5ec51 | fix(266-02): the key-derive epilogue no longer holds a key-ahead re-derive behind the no-advance cap |

`commits: 1` is `git rev-list --count` over `plan_head_before..plan_head_after`. This SUMMARY lands in a second, documentation-only commit.

## Evidence (PROOF-01)

**Baselines on the untouched tree** (base `e35871bba`):

- helper file: `29 passed, 8 warnings in 6.99s`
- whole suite: `18397 passed, 104 skipped, 2 xfailed, 955 warnings in 220.78s (0:03:40)`
- mypy (the exact CI step: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 150 source files`

**RED on the unmodified helper** (tests rewritten, helper not yet touched; `-k runs_ahead_is`). The 30- and 144-hour cases failed by AssertionError on the enqueue count; the 192-hour case and the two held cases passed:

```
FAILED tests/test_key_mode_linked_strategy_recompute.py::test_a_key_derive_that_runs_ahead_is_not_held_by_a_completed_refresh_inside_the_week[30-mt5]
FAILED tests/test_key_mode_linked_strategy_recompute.py::test_a_key_derive_that_runs_ahead_is_not_held_by_a_completed_refresh_inside_the_week[144-mt5]
2 failed, 3 passed, 27 deselected in 6.03s
E       AssertionError: completed refresh 30h old held a key-ahead strategy: []
E       AssertionError: completed refresh 144h old held a key-ahead strategy: []
```

**Neuters**, each alone, from a byte backup in the session scratchpad, restored with `cp`, `cmp` silent, then GREEN:

| Neuter | Exact edit | RED ids | After restore |
|---|---|---|---|
| N1, the arm restored | working file overwritten with the base-sha copy of `job_worker.py` | `..._not_held_by_a_completed_refresh_inside_the_week[30-mt5]` and `[144-mt5]` (2 failed, 30 passed) | `cmp` silent, `32 passed` |
| N2, marks-paused arm off | `weekly = (` becomes `weekly = False and (` | `test_a_strategy_whose_marks_are_paused_three_days_gets_the_weekly_window[mt5]` and `..._still_held_by_the_20_hour_cooldown_and_by_paused_marks[marks-paused-weekly-mt5]` (2 failed, 30 passed) | `cmp` silent, `32 passed` |
| N3, 20-hour window shortened | `_LINKED_RECOMPUTE_COOLDOWN` becomes `timedelta(hours=2)` | `test_a_recent_attempt_holds_the_re_entry_back_and_an_old_one_does_not[mt5]` and `..._still_held_by_the_20_hour_cooldown_and_by_paused_marks[cooldown-20h-mt5]` (2 failed, 30 passed) | `cmp` silent, `32 passed` |

Every neuter reddened exactly the ids the plan predicted.

**Final results:**

- helper file: `32 passed, 8 warnings`
- whole suite: `18400 passed, 104 skipped, 2 xfailed, 955 warnings in 199.18s (0:03:19)` (baseline 18397 plus the net three cases; no failure, skip count unchanged)
- mypy, the CI command: `Success: no issues found in 150 source files`

**Region fence:** the diff of `job_worker.py` against the base shows hunks only in the constants comment block and inside `_enqueue_linked_strategy_recompute` (docstring clause, select list, `stale_reason` line, the inline comment, the deleted arm). The commit touches exactly the two plan files; no ledger file (`CHANGELOG.md`, `VERSION`, `package.json`) and no plan 01 file changed.

Acceptance greps: `_read_completed` 0, `"last_return_date, stale_reason"` 0, the old migration stamp 0, `Phase 266` 2, snapshot path 1, five constants 5, the two window values 1 and 1, the two new tests 2, the two old tests 0.

## Deviations from Plan

None to the code or the tests. Two method notes, neither changing a result:

- The plan's verify note says the file nets "+2 cases per venue"; it nets +3 (two one-case tests removed, five cases added: three ages plus two held cases). The whole-suite count moved by exactly +3.
- The Edit and Write tools refuse the phase worktree's absolute paths, so the edits went through exact-replacement scripts (asserting a single occurrence for each replaced text) run from Bash. The scripts live in the session scratchpad, not in the repo.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path, file access or schema change; the helper still enqueues only after the key wrote a newer day, keeps the 20-hour cooldown, the marks-paused window and the in-flight guard, and the per-call timeout is unchanged (T-266-09, T-266-10).

## Self-Check: PASSED

- Files exist: both modified files, and the commit touches only them.
- Commit 6f5a5ec51 is an ancestor of HEAD on `gsd/phase-266-keyaheadcap`.
- STATE.md and ROADMAP.md untouched; the harness worktree untouched.
