---
phase: 307-mt5resil-one-slow-mt5-answer-no-longer-freezes-the-worker-bu
plan: 02
status: complete
completed: 2026-12-23
key-files:
  modified:
    - analytics-service/services/mt5_relogin.py
    - analytics-service/services/mt5_session_episodes.py
    - analytics-service/services/mt5_validation_liveness.py
    - analytics-service/services/mt5_xlease.py
---

# Plan 307-02: the session check caps a pile-up and names the build

## What shipped

- Two session readings in a row without an answer recycle the terminal, under the existing once-per-run gate and cap. The bridge must answer one round trip first.
- A connect timeout in the heal is a counted reading that says "connect timed out".
- `log_mt5_terminal_build` on both terminals; a change is an ERROR.
- `xlease_miss_level`: one bounded miss is a WARNING, the second in a row at a site an ERROR. An unbounded acquire that gave up is an ERROR at once.

## What the pinned exclusion was about

`test_ESCALATION_never_fires_where_the_recycle_cannot_reach` (Phase 164.6.5) lists code 0. It drives an ANSWERED 0: `initialize()` false, then an unreadable `last_error()`. WR-08 of that phase measured a bridge flickering between -10005 and 0 recycling the terminal every other tick. The test is unchanged and green. A call that got no answer in 30 s arrives with the same code and was swept up with it; it now has its own type.

## PROOF-01

```
RED   recycle on the first | ['test_307_the_SECOND_unanswered_reading_in_a_row_recycles_and_the_first_does_not', 'test_307_a_measured_answer_between_two_unanswered_readings_starts_over'] ['2 failed, 293 deselected in 5.24s']
RED   never recycle on timeouts | ['test_307_the_SECOND_unanswered_reading_in_a_row_recycles_and_the_first_does_not', 'test_307_the_recycle_cap_holds_for_unanswered_readings'] ['2 failed, 293 deselected in 5.33s']
RED   recycle into a silent bridge | ['test_307_no_recycle_and_no_spent_attempt_while_the_bridge_is_silent'] ['1 failed, 294 deselected in 5.16s']
RED   build change not an error | ['test_307_the_build_is_logged_on_each_check_and_a_change_is_an_ERROR'] ['1 failed, 294 deselected in 5.21s']
RED   every miss an error | ['test_307_one_bounded_miss_warns_and_the_second_in_a_row_errors'] ['1 failed, 79 deselected in 5.26s']
RED   second miss still a warning | ['test_sf_m3_budget_exhaustion_logs_one_error_with_the_last_class_site_and_counts[False-RuntimeError]', 'test_sf_m3_budget_exhaustion_logs_one_error_with_the_last_class_site_and_counts[True-TimeoutError]', 'test_307_one_bounded_miss_warns_and_the_second_in_a_row_errors'] ['3 failed, 77 deselected in 5.82s']
RED   answered zero counted too | ['test_307_an_ANSWERED_zero_never_recycles_however_often'] ['1 failed, 295 deselected in 5.98s']
RED   connect reported as budget | ['test_307_an_unanswered_connect_is_named_a_connect_and_never_the_budget'] ['1 failed, 295 deselected in 5.25s']
```

Two neuters first stayed green. `test_307_an_ANSWERED_zero_never_recycles_however_often` was added and the connect test now asserts the recorded reading; both lines above are the re-run.

Review round 1, same method:

```
RED   HIGH: a dropped bridge loses the reading | ['test_307_a_bridge_that_DROPS_during_the_wait_still_records_every_reading'] ['1 failed, 297 deselected in 5.46s']
RED   silent connect never an ERROR | ['test_307_an_unanswered_connect_is_named_a_connect_and_never_the_budget'] ['1 failed, 297 deselected in 5.18s']
RED   recycles a recovered terminal | ['test_307_a_terminal_that_answers_after_the_silence_is_not_recycled'] ['1 failed, 297 deselected in 5.33s']
```

Verification, same method:

```
RED   validation build not logged | ['test_307_the_validation_terminal_logs_its_build_on_each_check'] ['1 failed, 68 deselected in 5.21s']
```
