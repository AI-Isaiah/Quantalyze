---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 05
subsystem: analytics-service MT5 validation terminal scrub-row reader
tags: [ops-alert, scrub-reader, cursor, row-identity-cause, never-raises, alrt-06]
status: complete

requires:
  - phase: 246
    provides: plan 02's failed-read counter (_counted_scrub_read, note_scrub_reader_failure, _note_scrub_reader_success), the _utcnow seam and the ERROR handler levels
provides:
  - "_read_scrub_rows: a cursor batch read of every mt5_terminal_scrub row since the last tick, oldest first, _SCRUB_BATCH_LIMIT rows a tick, with a bounded cold start"
  - "_row_cause: each non-scrubbed row pages as <kind>:<md5-8 of the row id>, so a second same-kind failure is a new window key, credit key and Sentry issue"
  - "one recovered notice per tick; a restart check that could not finish retries from a carried scrubbed row"
affects: [246-11]

actuals:
  tokens: 9850
  tasks: 3
  commits: 2
plan_head_before: c3861d1bef3d68439e55fb8c83534f2ff97d3334
plan_head_after: df48cf1b6ea927cebcc3054d5011ceb10ffa9248

tech-stack:
  added: []
  patterns:
    - "cursor on (completed_at, id) with a >= bound plus an in-process id set for ties, because PostgREST cannot compare a tuple"
    - "the dedupe key is the cause string, so identity is put in the cause instead of bypassing the window"

key-files:
  created: []
  modified:
    - analytics-service/services/mt5_validation_liveness.py
    - analytics-service/tests/test_mt5_validation_liveness.py

key-decisions:
  - "The warm select asks for _SCRUB_BATCH_LIMIT plus the number of rows already examined at the cursor's timestamp, so seen ties never take a slot and a tie run cannot stall the cursor."
  - "The restart check runs once per tick AFTER the batch, on the last examined row when it is scrubbed (state.pending_restart_row), not inside the per-row loop."
  - "The page detail keeps the bare kind (kind=refused); only the cause carries the row tag."

requirements-completed: [ALRT-06]

duration: 60min
completed: 2026-12-01
---

# Phase 246 Plan 05: the scrub reader pages every row since its last tick Summary

The scrub reader now reads every `mt5_terminal_scrub` row written since its last tick (oldest first, ten a tick, a cursor on `(completed_at, id)`), pages each non-scrubbed row under its own `<kind>:<md5-8 of row id>` cause, and sends at most one recovered notice per tick. Two same-kind failures twenty minutes apart are two admitted, credited pages through the real `ops_alert` window and Sentry credit logic, with no edit to `ops_alert.py`.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | ab8af4c75 | fix(246-05): the scrub reader pages every row since its last tick, each under its own row-identity cause |
| 2 | df48cf1b6 | test(246-05): drain, ties, cold start and one recovery per tick are pinned |
| 3 | (this SUMMARY) | PROOF only; no tracked change besides this file |

## RED first

Task 1, tests rewritten and added before any service edit (11 failed, 45 passed against the plan-02 reader):

```
E       AssertionError: assert ('refused', 'outage') == ('refused:7c92cf1e', 'outage')   (test_a_refused_row_pages_once_with_its_kind_as_the_cause_and_its_completion_time)
E       AssertionError: assert [] == ['completed_at']   (test_the_reader_selects_only_the_three_columns_it_needs_for_the_scrub_cron: no lower bound asked for)
E           AssertionError: [{'ops_alert_source': 'mt5_terminal_scrub', 'ops_alert_cause': 'failed', 'ops_alert_event': 'outage'}]
E           assert ['outage'] == ['outage', 'outage']   (test_a_second_same_kind_failure_twenty_minutes_later_is_admitted_and_credited: the second failure suppressed by the window)
E       AssertionError: assert ['failed'] == ['refused:7c9...led:9d3e622d']   (test_three_rows_written_between_ticks_are_all_paged_oldest_first: one page, not three)
E       AssertionError: assert 'unrecognised' == 'unrecognised:7c92cf1e'   (test_an_unrecognised_kind_pages_as_unrecognised_and_is_never_dropped)
FAILED tests/test_mt5_validation_liveness.py::test_a_read_that_times_out_is_logged_and_nothing_raises   (patches _read_scrub_rows, which did not exist yet)
```

After the service edit: `56 passed`.

## Task 2 findings (RED and fix)

The five Task 2 pins were written against Task 1's reader. Four passed first time. One was RED, a real defect in the first cut of `_read_scrub_rows`:

```
E       AssertionError: assert ['failed:53e1...cf296ca', ...] == ['failed:53e1...cf296ca', ...]
E         Right contains one more item: 'failed:e324ad8e'     (test_a_backlog_larger_than_the_batch_drains_over_ticks_without_skipping)
```

Cause: the `>=` bound re-reads the rows already examined at the cursor's timestamp, and they came back inside `limit(_SCRUB_BATCH_LIMIT)`, so a one-row cursor cost one slot every tick (nine rows paged, not ten) and `_SCRUB_BATCH_LIMIT` already-seen ties would have stalled the cursor for good. Fix inside `mt5_validation_liveness.py`: the warm select now asks for `_SCRUB_BATCH_LIMIT + len(ids_at_cursor)` (cold still asks for `_SCRUB_BATCH_LIMIT`). The stall limit the plan documented is gone; the only accepted limit left is "a cold start keeps at most one batch". The tie test was then written as five ties with a batch of two, drained over four ticks (`[2, 2, 1, 0]`).

`test_the_tick_bounds_cover_the_recovery_work_they_wrap` holds with no change to `READ_TICK_BOUND_S` (only the word "newest-row" in its comment became "batch"): a tick still does at most one batch read, then either one in-loop recovered notice (delivery wait plus close) or one post-loop restart read plus its notice and close, never both.

## PROOF (N1 to N5): neutered, seen RED by name, restored by `cp` from a byte backup, `cmp` 0, seen GREEN

Backup: `liveness.py.bak` in the session scratchpad (`246/05/`), taken after Task 2's commit. Each neuter was applied with the Edit tool; restore was `cp` plus `cmp`, never `git checkout`, `restore` or `stash`. The file was re-Read after each `cp` before the next Edit. Tracked tree clean after N5 (`git status --short | grep -v '^??'` empty).

| Row | Neuter | Test | First RED line | cmp | GREEN |
|-----|--------|------|----------------|-----|-------|
| N1 | `_row_cause` returns the bare kind (no row tag) | `test_a_second_same_kind_failure_twenty_minutes_later_is_admitted_and_credited` | `E           AssertionError: [{'ops_alert_source': 'mt5_terminal_scrub', 'ops_alert_cause': 'failed', 'ops_alert_event': 'outage'}]` then `E           assert ['outage'] == ['outage', 'outage']` | `cmp=0` | `1 passed in 5.06s` |
| N2 | `_SCRUB_BATCH_LIMIT` 10 to 1 | `test_three_rows_written_between_ticks_are_all_paged_oldest_first` | `E       AssertionError: assert ['failed:9d3e622d'] == ['refused:7c9...led:9d3e622d']` with `Right contains 2 more items, first extra item: 'abandoned:d2791864'` | `cmp=0` | `1 passed in 5.23s` |
| N3 | the cursor never advances (`_advance_cursor(row)` removed) | `test_a_backlog_larger_than_the_batch_drains_over_ticks_without_skipping` | `E       AssertionError: assert ['failed:e58b...be7f813', ...] == ['failed:53e1...cf296ca', ...]` with `At index 0 diff: 'failed:e58bc49c' != 'failed:53e14307'` | `cmp=0` | `1 passed in 5.20s` |
| N4 | the cold-start lower bound dropped (read from 1970) | `test_cold_start_neither_repages_recovered_history_nor_misses_the_unrecovered_tail` | `E       AssertionError: assert [namespace(so...le_errors=0')] == []` with `Left contains one more item: namespace(source='mt5_terminal_scrub', cause='failed:149603e6', event='outage', ...` | `cmp=0` | `1 passed in 5.51s` |
| N5 | the stop after a recovered notice removed (`if recovered: break`) | `test_one_recovered_notice_per_tick_and_the_rest_next_tick` | `E       AssertionError: assert [('outage', '...ed:4a8a08f0')] == [('outage', '...ed:0cc175b9')]` with `Left contains 2 more items, first extra item: ('outage', 'failed:4a8a08f0')` | `cmp=0` | `1 passed in 5.72s` |

N4's neuter needed a history-only phase in the cold-start test (a fresh process whose sink holds only a row older than the lookback must page nothing): the tail-after-newest-scrubbed trim alone also drops old rows, so without that phase the lookback bound had no test that could fail without it.

## Suite and mypy

```
tests/test_mt5_validation_liveness.py tests/test_mt5_session_monitor.py tests/test_alert_path_handlers_log_at_error.py tests/test_ops_alert.py tests/test_ops_alert_open.py tests/test_mt5_outage_alert.py
353 passed in 13.20s
mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py (the plan's command, verbatim)
Success: no issues found in 150 source files
```

Acceptance greps: `_read_newest_scrub_row` 0 (HEAD 2); `_read_scrub_rows` 3; `_row_cause(` 2 (definition and use); `select("id,completed_at,metadata")` 1; `_SCRUB_BATCH_LIMIT` 6; `_COLD_LOOKBACK_S` 5. Guard: `git diff --quiet c3861d1be HEAD -- supabase scripts src analytics-service/routers analytics-service/services/ops_alert.py analytics-service/services/ops_alert_open.py TODOS.md CHANGELOG.md VERSION package.json` exits 0 (this plan's whole diff); the same command against the merge-base exits 1 only because of earlier plans' files already on this branch. `git diff --quiet "$(git merge-base HEAD origin/main)" -- analytics-service/services/ops_alert.py` exits 0.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] the restart check cannot sit inside the per-row loop, and it needs a carried row**
- **Found during:** Task 1 (the existing WR-R2 retry tests, `test_a_failed_scrub_close_is_retried_by_the_next_tick`, `test_an_unreadable_record_does_not_mark_the_scrub_restart_check_done`, `test_a_scrub_recovered_notice_that_reached_no_channel_keeps_the_record_and_is_sent_again`), and on reasoning about the cold-start test.
- **Issue:** (a) A cursor never re-reads a scrubbed row, but those three paths retry a restart check that could not finish by re-reading the newest scrubbed row every tick. (b) Running the restart check on a scrubbed row INSIDE the loop would, for a cold batch `[scrubbed B, failed C]`, find the previous process's open record (it belongs to C) and send a spurious recovered notice for an incident that is still open.
- **Fix:** `_ScrubReaderState.pending_restart_row` holds the last examined row while it is `scrubbed` and is cleared by any non-scrubbed row after it (set in `_advance_scrub_state`). The restart check runs once per tick AFTER the batch, only when no recovered notice was sent in it and the restart check is not done (`not restart_checked`), on that carried row. The plan's "fall back to `_scrub_restart_recovery(row)` for a scrubbed row that pages nothing" inside the loop is replaced by this. The three existing tests are unchanged and green.
- **Files modified:** `analytics-service/services/mt5_validation_liveness.py`
- **Commit:** ab8af4c75

**2. [Rule 1 - Bug] the warm select's limit is `_SCRUB_BATCH_LIMIT` plus the ties already seen**
- **Found during:** Task 2 (the backlog test, RED above).
- **Issue and fix:** see Task 2 findings. The plan's `limit(_SCRUB_BATCH_LIMIT)` made ten-then-two unreachable (nine-then-three) and left the documented tie stall.
- **Commit:** df48cf1b6

**3. [Rule 3 - Blocking] one existing assertion indexed the clock by call position**
- **Found during:** Task 1. `test_three_consecutive_failed_reads_page_reader_failed_once` asserted `page.since == clock.calls[0]`. A cold read now takes the module clock once for its lookback bound (the plan's own design, `_utcnow`), so call 0 is read 1's bound and call 1 is the first failure.
- **Fix:** the index became 1, with a comment. The assertion still pins the FIRST failure's time (a later failure's time would be call 3 or 5).

**4. [Rule 3 - Blocking] three of the five Task 2 scenarios need a warm cursor**
- A cold start keeps at most one batch and trims to the newest scrubbed row, so the backlog, tie and one-recovered-per-tick tests warm the cursor with a first tick on a `scrubbed` row, and say so in their docstrings. The cold-start test gained a history-only first phase (see N4 above).

**5. [Rule 3 - Blocking] wording**
- The `READ_TICK_BOUND_S` comment said "newest-row read"; it now says "batch read". No number moved.

## Documented limits

- A cold start keeps at most one batch (`_SCRUB_BATCH_LIMIT` rows inside `_COLD_LOOKBACK_S`, trimmed to the tail after the newest scrubbed row), and a redeploy re-reads the unrecovered tail inside the lookback once more (pinned by the cold-start test).
- The cursor is process-local: it is not written to `ops_alert_open`.
- Unmeasured: a row whose `completed_at` is EARLIER than the cursor but whose insert commits after the cursor moved past it would not be read. The scrub writes one point-event row per attempt with a single insert, so the window is one statement wide; not mitigated here.
- The last-examined-row carry holds the row's metadata in memory until the next non-scrubbed row.

## TODOS

This plan closes the "newest only" half of `164.6.8-F6-SCRUB-READER-NEWEST-ONLY` (plan 02 closed the "hides its own read errors" half) and `164.6.8-N3-SCRUB-SECOND-FAILURE-SUPPRESSED`. The orchestrator owns the deletions. No TODOS edit here.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change. The row tag in the cause is an md5-8 of the row id (T-246-16); the page detail is unchanged and still built from the closed key set.

## Self-Check: PASSED

- `analytics-service/services/mt5_validation_liveness.py` and `analytics-service/tests/test_mt5_validation_liveness.py` exist and are committed.
- Commits `ab8af4c75` and `df48cf1b6` are ancestors of HEAD.
- `STATE.md` and `ROADMAP.md` were not touched.
