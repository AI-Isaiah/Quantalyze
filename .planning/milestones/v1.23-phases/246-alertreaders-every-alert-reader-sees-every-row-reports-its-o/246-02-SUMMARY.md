---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 02
subsystem: analytics-service MT5 validation terminal scrub-row reader
tags: [ops-alert, scrub-reader, reader-failed, alrt-04-pin, never-raises]
status: complete

requires:
  - phase: 245
    provides: the ALRT-04 pin and its Phase 246 allowlist entries, the IN-06 never-raises shape
provides:
  - "note_scrub_reader_failure / _note_scrub_reader_success: a process-local failed-read counter that pages mt5_terminal_scrub / reader_failed at three in a row and sends one recovered_from_reader_failed on the first good read"
  - "every scrub-reader handler (outer, fallback, restart recovery, the monitor's reader-bound arm) logs at ERROR"
  - "the ALRT-04 pin with no Phase 246 scrub-reader exception"
affects: [246-05]

actuals:
  tokens: 5700
  tasks: 3
  commits: 2
plan_head_before: 52d0c6667ea4fcfef64eaa2b88e43f7961c90aea
plan_head_after: d365d69d9ac5d3b92b2ac1f54e98952325338513

tech-stack:
  added: []
  patterns:
    - "failure feed placed in a one-statement helper (_counted_scrub_read), not in the never-raises guard's handler, because the shared predicate allows that handler exactly one nested try"
    - "clock seam (_utcnow) so a test pins the episode's `since`"

key-files:
  created: []
  modified:
    - analytics-service/services/mt5_validation_liveness.py
    - analytics-service/services/mt5_session_monitor.py
    - analytics-service/tests/test_mt5_validation_liveness.py
    - analytics-service/tests/test_mt5_session_monitor.py
    - analytics-service/tests/test_alert_path_handlers_log_at_error.py

key-decisions:
  - "The success and failure feeds live in a new helper, _counted_scrub_read, that read_unscrubbed_validation_terminal calls first; the guard's handler keeps its one nested try."
  - "reader_failed is process-local and never written to ops_alert_open (one row per source keeps the first cause, so it would collide with a row page's record)."
  - "reader_paged is set after the page await, so a page that raised is attempted again on the next failure instead of being recorded as sent."

requirements-completed: [ALRT-06]

duration: 50min
completed: 2026-12-01
---

# Phase 246 Plan 02: the scrub-row reader reports its own failure Summary

Three consecutive failed scrub-row reads page `mt5_terminal_scrub` / `reader_failed` once, the first good read after that sends one `recovered_from_reader_failed`, a reader the monitor cancels at `READ_TICK_BOUND_S` counts as a failed read, and no scrub-reader handler logs at WARNING any more. The ALRT-04 pin lost its four Phase 246 allowlist entries and `_PHASE_246_SCRUB_READER`.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | 1c30f91be | fix(246-02): the scrub-row reader counts its failed reads and pages reader_failed at the threshold |
| 2 | d365d69d9 | test(246-02): the ALRT-04 pin carries no scrub-reader exception any more |
| 3 | (this SUMMARY) | PROOF only; no tracked change besides this file |

## RED first

Task 1 (HEAD behaviour, before any service edit; five of the six new or renamed tests red, the never-in-the-durable-record pin red on its page count):

```
E       assert False   (test_a_read_that_raises_is_logged_at_ERROR_and_nothing_raises: no ERROR "scrub-row reader" record at HEAD)
E       AttributeError: <module 'services.mt5_validation_liveness' ...> has no attribute '_utcnow'   (test_three_consecutive_failed_reads_page_reader_failed_once)
E       AssertionError: assert [] == [('reader_failed', 'outage'), ('recovered_from_reader_failed', 'recovered')]   (test_the_first_good_read_after_reader_failed_sends_one_recovered)
E       ValueError: not enough values to unpack (expected 1, got 0)   (test_a_reader_that_overruns_every_tick_pages_reader_failed_at_the_threshold)
```

`test_two_failed_reads_then_a_good_read_page_nothing_and_reset` is green at HEAD by design (nothing pages at HEAD at all); its teeth are N1/N2's neighbours, a counter that does not reset would make it page, and it guards that direction.

## R4 lines of Task 2 step 1 (verbatim, the pin's own output after Task 1)

```
E       AssertionError: services/mt5_validation_liveness.py:
E         stale allowlist entry mt5_validation_liveness._scrub_restart_recovery:Exception@ops_alert_open.read_open_page: remove it
E         stale allowlist entry mt5_validation_liveness.read_unscrubbed_validation_terminal:Exception@_read_newest_scrub_row: remove it
E         stale allowlist entry mt5_validation_liveness.read_unscrubbed_validation_terminal:Exception@_read_newest_scrub_row/fallback: remove it
E       AssertionError: services/mt5_session_monitor.py:
E         stale allowlist entry mt5_session_monitor.run_mt5_session_monitor_tick:asyncio.TimeoutError@read_unscrubbed_validation_terminal: remove it
```

Exactly the four keys the plan predicted; deleted from the pin's own text, not retyped. The pin is green afterwards (`19 passed`) with `_PHASE_246_SCRUB_READER` gone, the `_parse_completed_at` entry kept with its own reason, and the docstring no longer naming the closed TODOS id.

## PROOF (N1 to N5): neutered, seen RED by name, restored by `cp` from a byte backup, `cmp` 0, seen GREEN

Backups: `mt5_validation_liveness.py.bak` and `mt5_session_monitor.py.bak` in the session scratchpad (`246/02/`), taken after Task 2's commit. Each neuter was applied with the Edit tool; restore was `cp` plus `cmp`, never `git checkout`, `restore` or `stash`. Every file was re-Read after a `cp` before the next Edit. Tracked tree clean after N5 (`git status --short | grep -v '^??'` empty).

| Row | Neuter | Test | First RED line | cmp | GREEN |
|-----|--------|------|----------------|-----|-------|
| N1 | `_READER_FAILED_THRESHOLD` 3 to 4 | `test_three_consecutive_failed_reads_page_reader_failed_once` | `E       ValueError: not enough values to unpack (expected 1, got 0)` | `cmp=0` | `1 passed in 10.26s` |
| N2 | the `reader_paged` guard dropped (page on every failure at or past the threshold) | same test (the fourth read) | `E       AssertionError: a fourth failure must not page again` then `E       assert 2 == 1` | `cmp=0` | `1 passed in 14.35s` |
| N3 | the success hook call (`await _note_scrub_reader_success()`) removed | `test_the_first_good_read_after_reader_failed_sends_one_recovered` | `E       AssertionError: assert [('reader_failed', 'outage')] == [('reader_fai... 'recovered')]` with `Right contains one more item: ('recovered_from_reader_failed', 'recovered')` | `cmp=0` | `1 passed in 11.22s` |
| N4 | `await note_scrub_reader_failure()` removed from the monitor's reader-bound arm | `test_a_reader_that_overruns_every_tick_pages_reader_failed_at_the_threshold` | `E       ValueError: not enough values to unpack (expected 1, got 0)` | `cmp=0` | `1 passed in 22.99s` |
| N5 | `logger.warning` put back in the reader guard's `exc_class` log | `tests/test_alert_path_handlers_log_at_error.py` (the pin) | `E         mt5_validation_liveness.read_unscrubbed_validation_terminal:Exception@_counted_scrub_read (line 673): R1 a WARNING-level call in a paging-path handler: use ERROR` (`1 failed, 18 passed`) | `cmp=0` | `19 passed in 16.68s` |

N5 also reddened `test_a_read_that_raises_is_logged_at_ERROR_and_nothing_raises` (`E       assert False`, no ERROR record), green again after the restore (`1 passed in 14.69s`).

The plan said the N5 R1 line would name `read_unscrubbed_validation_terminal`; it does (the key is `read_unscrubbed_validation_terminal:Exception@_counted_scrub_read`, see Deviation 1).

## Suite and mypy

```
tests/test_mt5_validation_liveness.py tests/test_mt5_session_monitor.py tests/test_alert_path_handlers_log_at_error.py tests/test_ops_alert.py tests/test_ops_alert_open.py tests/test_mt5_outage_alert.py
346 passed in 35.52s
mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py (the plan's command, verbatim)
Success: no issues found in 150 source files
```

Acceptance greps: `logger.warning` outside comments is 0 in both service files (HEAD 3 and 1); `note_scrub_reader_failure` appears 2 or more times in the monitor; `_READER_FAILED_THRESHOLD` appears 2 or more times in the liveness module; `_PHASE_246_SCRUB_READER` 0; `164.6.8-F6` 0; `@datetime.fromisoformat` 2.

Guard: `git diff --quiet 52d0c6667 HEAD -- supabase scripts src analytics-service/services/ops_alert.py analytics-service/services/ops_alert_open.py analytics-service/routers TODOS.md CHANGELOG.md VERSION package.json` exits 0 (this plan's whole diff). Against the merge-base the same command exits 1 only because of plan 01's `analytics-service/routers/cron.py`, which is on this branch by design; no file of this plan is in that set.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Plan conflicts with the shared never-raises predicate] the failure feed cannot sit after the nested try of the guard's handler**
- **Found during:** Task 1 step 4 (`test_the_public_coroutines_satisfy_the_SHARED_never_raises_predicate[read_unscrubbed_validation_terminal]` red: "the handler body has 2 statements and 1 nested `try` ... must be EXACTLY one nested `try`").
- **Issue:** the plan places `await note_scrub_reader_failure()` after the nested try inside the outer `except Exception`. `_heal_guard_defects` (pinned over this symbol) allows that handler exactly one statement, and an await inside the nested `except BaseException` try would swallow `CancelledError`, which the plan itself prohibits.
- **Fix:** a new helper `_counted_scrub_read()` does the one bounded read; on an `Exception` it awaits `note_scrub_reader_failure()` and re-raises (the guard then logs it at ERROR, text unchanged); on success it awaits `_note_scrub_reader_success()`. `read_unscrubbed_validation_terminal`'s first statement is now `row = await _counted_scrub_read()`; its handler is unchanged except for ERROR. A first attempt put an inner `try` inside the guard's body and tripped the pin's R5 ambiguous-key rule (two arms resolved to `@_read_newest_scrub_row`); the helper has its own key. Behavioural difference from the plan: only a failed READ counts (a later raise from a page or record write is logged at ERROR but is not a failed read).
- **Files modified:** `analytics-service/services/mt5_validation_liveness.py`
- **Commit:** 1c30f91be
- **Effect on plan 05:** `_read_newest_scrub_row` is still called from exactly one place, now `_counted_scrub_read`; plan 05 replaces the read inside that helper (and its pin key `_counted_scrub_read:Exception@_read_newest_scrub_row` needs no allowlist entry because the handler ends in a bare `raise`).

**2. [Rule 2 - Missing critical functionality] the two new coroutines are held to the shared predicate**
- `note_scrub_reader_failure` and `_note_scrub_reader_success` were added to the `_GUARDED` tuple in `test_mt5_validation_liveness.py`, so the one shared never-raises predicate checks them too (T-246-05). Their `state = _SCRUB_STATE` read sits inside the `try` for that reason.

**3. [Rule 2 - Missing critical functionality] a test for the truth "reader_failed is never written to the durable open-page record"**
- `test_reader_failed_is_never_written_to_the_durable_open_page_record` (four failures, one page, `ops_alert_open_store.record_calls == 0`); the plan lists that as a must-have truth but no test for it.

**4. [Rule 3 - Blocking] an existing monitor test read the reader's new ERROR line as the heal's**
- **Found during:** Task 1 step 4. `test_a_tick_that_outruns_its_own_cadence_is_BOUNDED_and_logged_distinctly` (`tests/test_mt5_session_monitor.py`, not in the plan's file list) asserts no `exc_class=` line at ERROR; the conftest sink refuses every scrub read, so the reader's now-ERROR line carried one.
- **Fix:** that test patches `read_unscrubbed_validation_terminal` to a no-op (the reader is not its subject, as the comment in the test says). Its assertions are unchanged.
- **Commit:** 1c30f91be

## Documented limit

The counter is process-local and is not written to `ops_alert_open` (RESEARCH Open Question 3): a redeploy mid-episode loses the `reader_failed` recovered notice, and a reader that is still failing pages again after three more failures. The threshold is about 30 minutes at the default 600 s poll interval.

## TODOS

This plan helps close `164.6.8-F6-SCRUB-READER-NEWEST-ONLY` (its "hides its own read errors" half); plan 05 closes the "newest only" half, and the orchestrator owns the deletion. No TODOS edit here.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change; two new page causes on the existing `mt5_terminal_scrub` source, with a detail built from a count only.

## Self-Check: PASSED

- `analytics-service/services/mt5_validation_liveness.py`, `analytics-service/services/mt5_session_monitor.py`, `analytics-service/tests/test_mt5_validation_liveness.py`, `analytics-service/tests/test_mt5_session_monitor.py` and `analytics-service/tests/test_alert_path_handlers_log_at_error.py` exist and are committed.
- Commits `1c30f91be` and `d365d69d9` are ancestors of HEAD.
- `STATE.md` and `ROADMAP.md` were not touched.
