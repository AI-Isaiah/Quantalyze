---
phase: 307-mt5resil-one-slow-mt5-answer-no-longer-freezes-the-worker-bu
plan: 01
status: complete
completed: 2026-12-23
key-files:
  modified:
    - analytics-service/services/mt5_client.py
    - analytics-service/services/mt5_concurrency.py
    - analytics-service/services/job_worker.py
    - analytics-service/services/allocator_positions.py
  created:
    - analytics-service/tests/test_mt5_gateway_silence.py
---

# Plan 307-01: jobs wait out a silent gateway

## What shipped

- `Mt5Client(connect_now=False)` and `connect()`: the job preflight builds a session without a connection. The first login connects, in a thread, inside the lease.
- `Mt5GatewayTimeoutError`: every rpyc timeout has its own type; code and message are unchanged.
- `mt5_read_through_silence`: after a timeout the job keeps the lease, waits for one answer and runs the same read once more. Used by the derive, the holdings poll and the balance read.
- `_defer_mt5_terminal_wait`: 20 minutes, no attempt spent, WARNING and `last_error`; no deferral ends later than 3 hours after creation, and past that a job fails at its first silence as before.
- The poll queues for the lease for at most 90 s.

`job_worker.py` functions touched: `_make_mt5_session`, `_fetch_mt5_account_balance`, `_defer_mt5_terminal_wait` (new), `run_sync_trades_job` (the balance call), `run_derive_broker_dailies_job` (the MT5 read block), `run_poll_allocator_positions_job` (the typed arm and the generic arm). `main_worker.py` is untouched.

## A healthy run is unchanged (SC-6)

The wire calls of one derive were recorded on `origin/main` 46abbb6b2 with the test double and pinned as `_HEALTHY_DERIVE_CALLS`; the phase's code produces the same list. A run with one silence stores the same daily rows as a healthy run.

## PROOF-01

Each neuter was applied to the shipped file, run, and restored from a byte copy (`cp` back, compared). After the last restore: `309 passed`.

```
RED   connect on the loop | ['test_building_the_session_opens_nothing_and_the_first_login_connects_in_the_lease'] ['1 failed, 12 deselected in 5.42s']
RED   no wait for an answer | ['test_a_silent_login_keeps_the_lease_and_the_second_read_stores_the_same_values'] ['1 failed, 12 deselected in 5.28s']
RED   restart/raise instead of defer | ['test_a_gateway_that_stays_silent_defers_the_derive_without_an_attempt'] ['1 failed, 12 deselected in 5.22s']
RED   no age limit | ['test_the_deferral_ends_and_the_job_then_fails_with_an_attempt_spent[old]', 'test_the_deferral_ends_and_the_job_then_fails_with_an_attempt_spent[unreadable]'] ['2 failed, 11 deselected in 5.44s']
RED   bound abandons login | ['test_a_read_bound_that_ends_during_login_does_not_free_the_lease'] ['1 failed, 12 deselected in 5.55s']
RED   timeout untyped | ['test_a_silent_login_keeps_the_lease_and_the_second_read_stores_the_same_values', 'test_a_gateway_that_stays_silent_defers_the_derive_without_an_attempt'] ['2 failed, 11 deselected in 5.14s']
RED   poll queues unbounded->transient | ['test_a_poll_that_cannot_use_the_terminal_waits_its_turn_without_an_attempt[terminal-in-use]'] ['1 failed, 12 deselected in 5.24s']
RED   extra call on a healthy run | ['test_a_run_without_a_timeout_makes_the_calls_it_made_before_this_phase'] ['1 failed, 12 deselected in 5.14s']
```

Review round 1, same method:

```
RED   unreached sync reads as synced | ['test_a_sync_that_never_reached_the_gateway_is_not_reported_as_synced', 'test_a_sync_that_cannot_use_the_terminal_is_deferred[terminal-in-use]', 'test_a_sync_that_cannot_use_the_terminal_is_deferred[silent-connect]'] ['3 failed, 16 deselected in 5.27s']
RED   sync busy not deferred | ['test_a_sync_that_cannot_use_the_terminal_is_deferred[terminal-in-use]', 'test_a_sync_that_cannot_use_the_terminal_is_deferred[silent-connect]'] ['2 failed, 17 deselected in 5.39s']
RED   silence after a slow login | ['test_a_read_that_goes_silent_after_a_slow_login_is_waited_for_too'] ['1 failed, 18 deselected in 5.47s']
RED   stale login sent | ['test_a_login_whose_lease_ended_during_initialize_is_never_sent'] ['1 failed, 18 deselected in 5.38s']
```

Review round 2 and verification, same method. The second line first stayed green with an extra `last_error()`, which the test double does not record; it is the re-run with a call it records.

```
RED   lease database silent reads as synced | ['test_a_sync_that_cannot_use_the_terminal_is_deferred[lease-unavailable]'] ['1 failed, 2 passed, 17 deselected in 6.05s']
RED   extra call on a healthy login | ['test_a_healthy_poll_and_balance_read_make_the_calls_they_made_before'] ['1 failed, 21 deselected in 5.27s']
RED   refused poll writes a sync error | ['test_a_refused_connect_fails_the_job_and_writes_nothing'] ['1 failed, 21 deselected in 5.34s']
RESTORED ['320 passed, 1 warning in 8.15s']
```

The 3-hour window, same method (full MT5 run before it: 3382 passed, 7 skipped):

```
RED   a too-old derive waits | ['test_a_job_past_its_window_fails_without_waiting_out_the_silence[5-False]'] ['1 failed, 1 passed, 28 deselected in 5.44s']
RED   a too-old sync waits | ['test_a_sync_and_a_poll_past_their_window_do_not_wait_either[sync_trades-5-False]'] ['1 failed, 3 passed, 26 deselected in 5.22s']
RED   a too-old poll waits | ['test_a_sync_and_a_poll_past_their_window_do_not_wait_either[poll_allocator_positions-5-False]'] ['1 failed, 3 passed, 26 deselected in 5.30s']
RED   a deferral may end past the window | ['test_the_deferral_ends_and_the_job_then_fails_with_an_attempt_spent[too-late]'] ['1 failed, 2 passed, 27 deselected in 5.30s']
RED   no window at all | ['test_the_deferral_ends_and_the_job_then_fails_with_an_attempt_spent[old]', 'test_the_deferral_ends_and_the_job_then_fails_with_an_attempt_spent[too-late]', 'test_the_deferral_ends_and_the_job_then_fails_with_an_attempt_spent[unreadable]'] ['3 failed, 27 deselected in 5.24s']
RESTORED ['328 passed, 1 warning in 8.03s']
```
