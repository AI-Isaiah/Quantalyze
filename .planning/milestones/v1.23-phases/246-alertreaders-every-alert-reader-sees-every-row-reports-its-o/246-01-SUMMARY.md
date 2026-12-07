---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 01
subsystem: analytics-service alert route and cron_sync heartbeat
tags: [ops-alert, prober-cadence-alert, cron-sync-heartbeat, run-failed, md5-8-tags, recovered-event]
status: complete

requires:
  - phase: 164.6.8
    provides: ops_alert.page, the prober-cadence-alert route, the cron_sync heartbeat row
provides:
  - "ProberCadenceAlert.event (Literal outage/recovered) and .subjects (at most 20 eight-hex tags): a recovered post pages as recovered, subjects ride as a Sentry tag"
  - "cron_sync heartbeat metadata.run_failed (0/1 on every row the writer builds) and metadata.non_ok_key_tags (md5-8, sorted, distinct, capped at 20, absent on an aborted row)"
affects: [246-04, 246-07]

actuals:
  tokens: 4800
  tasks: 3
  commits: 2
plan_head_before: 5f2bf69fdcbfbc4e1fcbd2bba85c77035409fdd0
plan_head_after: 15497af9b4ba3200140d497832f331c244813bea

tech-stack:
  added: []
  patterns:
    - "Literal-typed wire field so a typo is a 422 the SQL delivery check can report, never a silent outage"
    - "key identity leaves the process only as an md5-8 tag; tags ride in a Sentry tag, never in detail (scrub_alert_detail rewrites five-digit runs)"

key-files:
  created: []
  modified:
    - analytics-service/routers/cron.py
    - analytics-service/tests/test_prober_cadence_alert.py
    - analytics-service/tests/test_cron_router.py

key-decisions:
  - "Both new route fields are optional with HEAD-equal defaults; a body with neither pages an outage byte-for-byte as at HEAD."
  - "The non-ok key test reuses _NON_OK_STATUSES plus the fetch_degraded flag; no second hand-written status list."
  - "run_failed has three legs (abort, problems holding no_strategy_backed_keys or no_key_synced, the every-processed-key-non-ok arithmetic); a missing counter makes the arithmetic leg false, never true."

requirements-completed: [ALRT-07]

duration: 45min
completed: 2026-12-01
---

# Phase 246 Plan 01: Route learns `recovered` and `subjects`; the heartbeat records `run_failed` and key tags Summary

The prober-cadence route now maps an optional `event` onto `ops_alert.page(event=...)` and carries optional `subjects` as a Sentry tag, and the cron_sync heartbeat writer records whether the run failed and which keys were non-ok as md5-8 tags. Plan 07's `ops_staleness_check` body reads these fields to page once per episode and to post one recovered notice. A body with neither field behaves exactly as at HEAD.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | e86a51137 | feat(246-01): the prober-cadence route pages recovered as recovered and carries key tags as a Sentry tag |
| 2 | 15497af9b | feat(246-01): the cron_sync heartbeat records run_failed and md5-8 tags of its non-ok keys |
| 3 | (this SUMMARY) | PROOF only; no tracked change besides this file |

## RED first

Task 1 (`tests/test_prober_cadence_alert.py`, four of five new tests red at HEAD; the fifth, the unchanged-default pin, is green at HEAD by design):

```
E       AssertionError: assert 'outage' == 'recovered'          (test_a_recovered_event_pages_as_recovered)
E       assert 400 <= 200                                       (test_an_unknown_event_is_4xx_and_pages_nothing)
E       KeyError: 'subjects'                                    (test_subjects_travel_as_a_tag_never_in_the_detail)
E       assert 400 <= 200                                       (test_more_than_twenty_or_a_malformed_subject_is_4xx)
4 failed, 16 passed, 1 warning
```

Task 2 (`-k Heartbeat`):

```
E       KeyError: 'run_failed'      (aborted-run, flaky-key, every-processed-key-non-ok x3, no-key-synced, missing-counter, tags tests)
E       AssertionError: assert frozenset({...}) == frozenset({'d...y_tags', ...})   (test_the_module_key_set_is_the_closed_set)
11 failed, 32 passed, 157 deselected
```

## PROOF (N1 to N6): neutered, seen RED by name, restored by `cp` from a byte backup, `cmp` 0, seen GREEN

Backup: `cron.py.bak` in the session scratchpad, taken after Task 2's commit. Each neuter was applied with the Edit tool; restore was `cp` and `cmp`, never `git checkout`, `restore` or `stash`. The tree was clean (`git status`, tracked files) after N6.

| Row | Neuter | Test | RED line (first failing) | cmp | GREEN |
|-----|--------|------|--------------------------|-----|-------|
| N1 | `event=alert.event` replaced by `event="outage"` | `test_a_recovered_event_pages_as_recovered` | `E       AssertionError: assert 'outage' == 'recovered'` | `cmp=0` | `1 passed in 13.51s` |
| N2 | `event: Literal[...]` widened to `event: str` | `test_an_unknown_event_is_4xx_and_pages_nothing` | `E       assert 400 <= 200` | `cmp=0` | `1 passed in 10.95s` |
| N3 | detail carries the comma-joined subjects instead of the count | `test_subjects_travel_as_a_tag_never_in_the_detail` | `E       assert 'subjects=2' in 'ops alert [outage] source=cron_sync cause=key_sync_failed since=2026-09-18T01:35:00+00:00 detail=cron_name=cron_sync last contact 625 min ago (ceiling 10:25:00, detected 2026-09-18T12:00:00+00:00) subjects=ab<digits>,0f0f0f0f'` | `cmp=0` | `1 passed in 11.76s` |
| N4 | the arithmetic leg dropped from `run_failed` (problems leg only) | `test_every_processed_key_non_ok_writes_run_failed` | `E       assert 0 == 1` (case `every-processed-key-non-ok`) | `cmp=0` | `3 passed in 13.70s` |
| N5 | `non_ok_key_tags` (empty) written on the abort branch | `test_an_aborted_run_writes_run_failed_and_no_key_tags` | `E       assert 'non_ok_key_tags' not in {'run_failed': 1, 'non_ok_key_tags': []}` | `cmp=0` | `1 passed in 14.73s` |
| N6 | raw `str(key_id)` tagged instead of its md5 prefix | `test_key_tags_are_sorted_distinct_capped_and_never_a_raw_id` | `E       assert False` where `all(<generator ...>)` over `['degraded-key-id-synced-status', 'raw-key-id-000', ...]` (the eight-hex pattern check) | `cmp=0` | `1 passed in 9.67s` |

N3's RED line also shows why the tags cannot ride in `detail`: `scrub_alert_detail` rewrote `ab123456` to `ab<digits>`.

Note on the first N2 attempt: the Edit tool refused (the file had been restored by `cp` and not re-read), so the first "RED" run was un-neutered and passed. It was discarded and N2 was redone after a Read; the table above is the second, valid run.

## Suite and mypy

```
tests/test_prober_cadence_alert.py tests/test_cron_router.py tests/test_ops_alert.py
287 passed, 1 warning
mypy --strict ... services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py
Success: no issues found in 150 source files
```

Guard: `git diff --quiet <merge-base> -- supabase scripts src TODOS.md CHANGELOG.md VERSION package.json analytics-service/services` exits 0; the only non-planning files changed on the branch are the plan's three.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Existing heartbeat assertions that the new fields broke, updated deliberately**
- **Found during:** Task 2 (RED run of `-k Heartbeat`)
- **Issue:** Three tests outside the plan's named set asserted the closed set or numeric-only metadata: `test_the_module_key_set_is_the_closed_set` (fed by `_HEARTBEAT_KEYS`), `test_a_run_reporting_a_problem_writes_an_error_row_naming_counters` (every metadata value numeric), and `test_extra_response_content_never_reaches_the_row` (exact metadata dict).
- **Fix:** `_HEARTBEAT_KEYS` gains the two keys; the numeric assertion is scoped to every key except `non_ok_key_tags`; the exact dict gains `run_failed: 0` and `non_ok_key_tags: []` with a comment that the raw-id scan below it still holds. `test_a_missing_kek_writes_an_error_row_and_still_raises_500` needed no change (an abort row's values are all numeric).
- **Files modified:** `analytics-service/tests/test_cron_router.py`
- **Commit:** 15497af9b

**2. [Rule 1 - Plan inconsistency] The `every-key-skipped` twin case**
- **Found during:** Task 2
- **Issue:** the plan says `total_keys=4, skipped_no_strategy=4` "hits `no_strategy_backed_keys`", but the writer sets that problem only when `total_keys == 0` (the real early-return shape is `total_keys=0, skipped_no_strategy=N`). With `total_keys=4, skipped=4, synced=0` the problem raised is `no_key_synced`.
- **Fix:** the parametrized test covers three shapes, all writing `run_failed == 1`: every processed key non-ok, `total_keys=4 / skipped=4` (via `no_key_synced`), and the real early-return `total_keys=0 / skipped=4` (via `no_strategy_backed_keys`). No production code changed for this.

**3. [Rule 2 - Missing critical] `test_a_missing_counter_never_makes_the_arithmetic_leg_true`** added beyond the plan's list, to pin the contract rule that a missing counter makes the arithmetic leg false.

## Documented limit

More than 20 non-ok keys are not individually tagged: `_NON_OK_KEY_TAGS_CAP` cuts the sorted list at 20, which equals the route's `subjects` bound. When every key fails, the cohort level (`run_failed`) covers it. A key with `fetch_degraded` but an ok status can also fall outside the response's `RESULTS_CAP` list (non-ok first), a limit inherited from the capped `results` list.

## TODOS

This plan helps close `164.6.8-WR06-CRON-SYNC-ERRORS-PAGE-ON-PER-KEY-FAULTS`, which closes together with plan 07 (the SQL half). No TODOS edit here; the orchestrator owns the deletion.

## Ship order

PR-1 (this plan, with 02, 03, 05, 06, 08) merges and deploys BEFORE PR-2 (the migration): an old route would page plan 07's recovered notice as an outage (PAGE-CONFIRM, RESEARCH Pitfall 6). PR-2 should merge only once PROD holds two closed cron_sync rows carrying `run_failed`.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change; the two new body fields are bounded and pattern-constrained.

## Self-Check: PASSED

- `analytics-service/routers/cron.py`, `analytics-service/tests/test_prober_cadence_alert.py`, `analytics-service/tests/test_cron_router.py` exist and are committed.
- Commits `e86a51137` and `15497af9b` are ancestors of HEAD.
