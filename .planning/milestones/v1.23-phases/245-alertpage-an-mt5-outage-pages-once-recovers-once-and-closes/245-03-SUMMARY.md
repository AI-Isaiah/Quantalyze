---
phase: 245-alertpage-an-mt5-outage-pages-once-recovers-once-and-closes
plan: 03
subsystem: analytics-service MT5 outage alerting, paging-path failure handlers
tags: [ops-alert, sentry, logging-integration, ast-pin, mutant-calibration, tick-deadline]
status: complete

requires:
  - phase: 245-01
    provides: "_RECOVERED_IN_FLIGHT, note_relaunch_debt_state (seen by the pin as already compliant: handlers born at ERROR)"
  - phase: 245-02
    provides: "the credit map, PROBE_TICK_BOUND_S and _PROBE_TRACKER_OPEN_PAGE_CALLS (no handler arms touched)"
provides:
  - "the monitor's probe-bound arm logs at ERROR and feeds the validation tracker a tick_deadline reading"
  - "every paging-path except arm in ops_alert, mt5_outage_alert, ops_alert_open, mt5_relogin's two wrappers, probe_validation_terminal and the monitor tick logs at ERROR, captures, re-raises, or is allowlisted by symbol with a reason"
  - "alert_path_defects: an ALRT-04 AST pin parameterised by source text, with a mutant table and controls"
  - "TODOS.md without the seven Phase 245 entries"
affects: [245-04, 246]

actuals:
  tokens: 6650
  tasks: 3
  commits: 3
plan_head_before: 0f861baa3aa154a536fc0810da1fdb64bb8a24a4
plan_head_after: 448d955c85d865b6f8ac4a2769883b3c11dac156

tech-stack:
  added: []
  patterns:
    - "structural gate keyed by symbol (module.qualname:handler-type@callee), fed mutants so each rule can be seen to fire"
    - "stale-allowlist rule so a later phase must delete its own entries"

key-files:
  created:
    - analytics-service/tests/test_alert_path_handlers_log_at_error.py
  modified:
    - analytics-service/services/mt5_session_monitor.py
    - analytics-service/services/ops_alert.py
    - analytics-service/services/mt5_outage_alert.py
    - analytics-service/services/ops_alert_open.py
    - analytics-service/services/mt5_relogin.py
    - analytics-service/services/mt5_validation_liveness.py
    - analytics-service/tests/test_mt5_validation_liveness.py
    - TODOS.md

key-decisions:
  - "The six argument-free IN-06 fallbacks that were `pass` now log one argument-free ERROR literal (the shape their siblings use), instead of being allowlisted as silent."
  - "Busy and budget-abandoned arms of probe_validation_terminal, and _probe_blocking's Mt5ClientError arm, stay silent and are allowlisted: each is a counted reading, not a paging-path failure."
  - "The scrub-reader arms stay at WARNING and are allowlisted by symbol, pointing at Phase 246."

requirements-completed: [ALRT-04]

duration: 55min
completed: 2026-11-28
---

# Phase 245 Plan 03: Loud paging-path failures (ALRT-04) Summary

A validation terminal whose probe overruns its tick bound on every tick now pages once at the existing threshold under cause `tick_deadline`, and every failure on the paging path logs at ERROR (a Sentry event under the default `LoggingIntegration`) instead of WARNING or silence. An AST pin with a mutant calibration table enforces it, and the seven TODOS entries Phase 245 owns are deleted.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | adc252054 | fix(245-03): a probe that overruns its tick bound is an ERROR and a counted tick_deadline reading |
| 2 | 826426170 | fix(245-03): paging-path arms in the alert modules log at ERROR, pinned by an AST gate |
| 3 | 448d955c8 | fix(245-03): wrappers, the validation probe and the monitor arm log at ERROR; delete the seven Phase 245 TODOS entries |

## What changed

- `services/mt5_session_monitor.py`: imports `classify_reading` (added to the episodes block), `ROLE_VALIDATION` and `note_outage_reading`; in `run_mt5_session_monitor_tick` only the probe-bound `except asyncio.TimeoutError` arm: ERROR, the existing text plus ", and is counted as a tick_deadline reading", then one awaited `note_outage_reading(ROLE_VALIDATION, ...)` with `classify_reading(KIND_TICK_DEADLINE, None)`. The comment states why (no feed, no page), why there is no second `wait_for`, and the Pitfall 6 double-count caveat (stated, not deduplicated). No other arm of the file moved.
- `services/mt5_outage_alert.py`: all 12 handler `logger.warning(` calls in `_durable_recovery_request`, `_finish_recovered`, `note_outage_reading`, `note_wedge_evidence`, `note_recycle_file_versions`, `note_relaunch_debt_lease_busy`, `note_relaunch_debt_settled` are now `logger.error(` (texts unchanged); `_finish_recovered`'s silent fallback logs one argument-free literal.
- `services/ops_alert_open.py`: the 5 `logger.warning(` calls (`record_open_page` both arms, `close_open_page` matched-no-row line and both arms) are `logger.error(`. Retry flags, `_STALE_SOURCES` handling and return values unchanged.
- `services/ops_alert.py`: ONLY the three silent IN-06 fallbacks (`_post_founder_email`, `_settle_window`, `page`) log one argument-free ERROR literal each. `_admit_through_window`, `_release_window`, plan 02's credit block and every other line untouched.
- `services/mt5_relogin.py`: ONLY `_stash_for_outage_alert` and `_page_for_outage_alert` (argument arm to ERROR, silent fallbacks to an argument-free ERROR literal).
- `services/mt5_validation_liveness.py`: ONLY `probe_validation_terminal`'s handlers: the lease-unavailable arm gains one ERROR (closed literal naming the class, no host/port/login/server), the probe-raised arm and the outer handler plus its fallback moved to ERROR. No scrub-reader symbol changed.
- `tests/test_alert_path_handlers_log_at_error.py` (NEW): `alert_path_defects` with rules R1-R5, 7 mutants, 6 controls, 6 real-file targets.
- `tests/test_mt5_validation_liveness.py`: ONE new test, no existing test edited.
- `TODOS.md`: 79 lines deleted (pure deletions, `git diff --stat`: `0 insertions, 79 deletions`).

## RED-first lines

Task 1, at HEAD (nothing is fed, RESEARCH Repro F):
```
E       AssertionError: paged 0 times at the threshold, expected 1
E       assert 0 == 1
E        +  where 0 = len([])
```

Task 2, the pin's real-file test at the pre-edit state (Tier A, 37 defect lines, line numbers dropped; `R1`/`R2` on one key means the arm logged at WARNING, which also has no ERROR call). The three `ops_alert` allowlist keys (`page:call`, `_resolve_ops_alert_url`, `await_delivery`) and `ops_alert_open._parse_since` were written from the first output and matched, so they are not in this list:
```
ops_alert._post_founder_email:Exception@client.post/fallback: R2
ops_alert._settle_window:Exception@task.cancelled/fallback: R2
ops_alert.page:Exception@_normalise_source/fallback: R2
mt5_outage_alert._durable_recovery_request:Exception@ops_alert_open.read_open_page: R1 R2
mt5_outage_alert._finish_recovered:Exception@await_delivery: R1 R2
mt5_outage_alert._finish_recovered:Exception@await_delivery/fallback: R2
mt5_outage_alert.note_outage_reading:Exception@_durable_recovery_request: R1 R2
mt5_outage_alert.note_outage_reading:Exception@_durable_recovery_request/fallback: R1 R2
mt5_outage_alert.note_wedge_evidence:Exception@_RUNS.setdefault: R1 R2
mt5_outage_alert.note_wedge_evidence:Exception@_RUNS.setdefault/fallback: R1 R2
mt5_outage_alert.note_recycle_file_versions:Exception@_RUNS.setdefault: R1 R2
mt5_outage_alert.note_recycle_file_versions:Exception@_RUNS.setdefault/fallback: R1 R2
mt5_outage_alert.note_relaunch_debt_lease_busy:Exception@ops_alert.page: R1 R2
mt5_outage_alert.note_relaunch_debt_lease_busy:Exception@ops_alert.page/fallback: R1 R2
mt5_outage_alert.note_relaunch_debt_settled:Exception@_durable_recovery_request: R1 R2
mt5_outage_alert.note_relaunch_debt_settled:Exception@_durable_recovery_request/fallback: R1 R2
ops_alert_open.record_open_page:Exception@_record: R1 R2
ops_alert_open.record_open_page:Exception@_record/fallback: R1 R2
ops_alert_open.close_open_page:Exception@_close: R1 R2
ops_alert_open.close_open_page:Exception@_close/fallback: R1 R2
ops_alert_open.close_open_page:call: R3          (the "UPDATE matched no open row" line)
3 failed, 13 passed        (the three Tier A real-file cases RED; 7 mutants + 6 controls GREEN)
```
(The four silent `pass` fallbacks are the `ops_alert` x3 and `_finish_recovered/fallback` rows.)

Task 3, Tier B at the pre-edit state (empty allowlists; 29 defect lines):
```
mt5_relogin._stash_for_outage_alert:Exception@stash: R1 R2
mt5_relogin._stash_for_outage_alert:Exception@stash/fallback: R2
mt5_relogin._page_for_outage_alert:Exception@notify: R1 R2
mt5_relogin._page_for_outage_alert:Exception@notify/fallback: R2
mt5_validation_liveness._probe_blocking:Mt5ClientError@client.assert_session_authorized: R2
mt5_validation_liveness.probe_validation_terminal:Mt5TerminalLeaseUnavailableError@asyncio.to_thread: R2
mt5_validation_liveness.probe_validation_terminal:Mt5TerminalBusyError@asyncio.to_thread: R2
mt5_validation_liveness.probe_validation_terminal:asyncio.TimeoutError@asyncio.to_thread: R2
mt5_validation_liveness.probe_validation_terminal:Exception@asyncio.to_thread: R1 R2
mt5_validation_liveness.probe_validation_terminal:Exception@note_outage_reading: R1 R2
mt5_validation_liveness.probe_validation_terminal:Exception@note_outage_reading/fallback: R1 R2
mt5_validation_liveness._parse_completed_at:ValueError@datetime.fromisoformat: R2
mt5_validation_liveness._scrub_restart_recovery:Exception@ops_alert_open.read_open_page: R1 R2
mt5_validation_liveness.read_unscrubbed_validation_terminal:Exception@_read_newest_scrub_row: R1 R2
mt5_validation_liveness.read_unscrubbed_validation_terminal:Exception@_read_newest_scrub_row/fallback: R1 R2
mt5_session_monitor.run_mt5_session_monitor_tick:asyncio.TimeoutError@read_unscrubbed_validation_terminal: R1 R2
mt5_session_monitor.run_mt5_session_monitor_tick:Exception@record_mt5_session_reading: R1 R2
mt5_session_monitor.run_mt5_session_monitor_tick:Exception@record_mt5_session_reading/fallback: R1 R2
3 failed, 16 passed
```
Task 1 had already made the monitor's probe arm compliant, and the heal arm was compliant at HEAD, so neither is listed.

## PROOF-01 (neuter -> RED naming the arm -> `cp` restore from byte backup -> `cmp` -> GREEN), verbatim

Backups under the session scratchpad `245/245-03/`. No git checkout, restore or stash was used on uncommitted work.

**N1** (Task 1: deleted the `note_outage_reading` call from the monitor's probe arm):
```
E       AssertionError: paged 0 times at the threshold, expected 1
E       assert 0 == 1
E        +  where 0 = len([])
1 failed in 4.97s
cmp=0
```

**N2** (restored, then the arm's log call back at WARNING):
```
E       AssertionError: 0 ERROR records for 6 overruns; a WARNING arm reaches no Sentry rule
E       assert 0 == 6
E        +  where 0 = len([])
1 failed in 4.98s
cmp=0
```
GREEN after N1/N2 restore: `1 passed in 4.90s`.

**N3** (Task 2: `record_open_page`'s first arm back at WARNING):
```
E         ops_alert_open.record_open_page:Exception@_record (line 262): R1 a WARNING-level call in a paging-path handler: use ERROR
FAILED tests/test_alert_path_handlers_log_at_error.py::test_the_paging_path_arms_log_at_error[ops_alert_open]
1 failed, 15 passed in 4.75s
cmp=0
```

**N4** (restored, then `_finish_recovered`'s fallback back to `pass`):
```
E         mt5_outage_alert._finish_recovered:Exception@await_delivery/fallback (line 449): R2 a SILENT handler: no ERROR log, no Sentry capture and no re-raise
FAILED tests/test_alert_path_handlers_log_at_error.py::test_the_paging_path_arms_log_at_error[mt5_outage_alert]
1 failed, 15 passed in 4.66s
cmp=0
cmp-ops_alert=0
```
GREEN after N3/N4 restore (all three source files `cmp` 0): `16 passed in 4.58s`. Collect line: `16 tests collected` (7 mutants + 6 controls = 13 mutant or control cases, 3 real-file cases at that commit; 6 real-file cases after Task 3).

**N5** (Task 3: `probe_validation_terminal`'s outer arm back at WARNING):
```
E         mt5_validation_liveness.probe_validation_terminal:Exception@note_outage_reading (line 261): R1 a WARNING-level call in a paging-path handler: use ERROR
FAILED tests/test_alert_path_handlers_log_at_error.py::test_the_paging_path_arms_log_at_error[mt5_validation_liveness]
1 failed, 18 passed in 4.57s
cmp=0
```

**N6** (restored, then a bogus key added to the liveness allowlist in the pin file):
```
E         stale allowlist entry mt5_validation_liveness.bogus_function:Exception@nothing: remove it
FAILED tests/test_alert_path_handlers_log_at_error.py::test_the_paging_path_arms_log_at_error[mt5_validation_liveness]
1 failed, 18 passed in 4.64s
cmp=0
```
GREEN after N5/N6 restore: `19 passed in 4.57s` (the pin file alone: 7 mutants, 6 controls, 6 real-file cases).

## Final allowlist (all by symbol; each entry carries its reason in the pin)

| Key | Reason |
|-----|--------|
| `ops_alert.page:call` | the recovered floor line: a recovery is not an error (CONTEXT [Loud failures]); an outage's floor line is ERROR |
| `ops_alert._resolve_ops_alert_url:ValueError@urlsplit` | a URL that does not parse falls through to the ERROR refusal a few lines below, which names the variable |
| `ops_alert.await_delivery:Exception@asyncio.shield` | answers "not delivered"; both callers (`mt5_outage_alert._finish_recovered`, `mt5_validation_liveness._close_after_recovered`) log ERROR on False |
| `ops_alert_open._parse_since:ValueError@datetime.fromisoformat` | a malformed stored timestamp reads as an unknown `since`; not a paging failure |
| `mt5_validation_liveness._scrub_restart_recovery:Exception@ops_alert_open.read_open_page` | Phase 246 scrub reader |
| `mt5_validation_liveness.read_unscrubbed_validation_terminal:Exception@_read_newest_scrub_row` and `.../fallback` | Phase 246 scrub reader |
| `mt5_validation_liveness._parse_completed_at:ValueError@datetime.fromisoformat` | the scrub reader's timestamp parse (Phase 246); a malformed timestamp reads as unknown |
| `mt5_validation_liveness._probe_blocking:Mt5ClientError@client.assert_session_authorized` | the bridge's own answer mapped to a reading kind: a counted measurement |
| `mt5_validation_liveness.probe_validation_terminal:Mt5TerminalBusyError@asyncio.to_thread` | `busy_skip`: a counted reading the tracker pages at the threshold |
| `mt5_validation_liveness.probe_validation_terminal:asyncio.TimeoutError@asyncio.to_thread` | `budget_abandoned`: a counted reading with its INFO reading line, paged at the threshold |
| `mt5_session_monitor.run_mt5_session_monitor_tick:asyncio.TimeoutError@read_unscrubbed_validation_terminal` | Phase 246 scrub reader (reader-bound arm) |
| `mt5_session_monitor.run_mt5_session_monitor_tick:Exception@record_mt5_session_reading` and `.../fallback` | the tick's own safety net, not the paging path (RESEARCH Question 4 row 19) |

`mt5_outage_alert`, `mt5_relogin`'s two wrappers carry no allowlist.

## Verification

- Task 3 plan gate (13 test files including the new pin): `929 passed, 19 warnings in 18.41s`.
- Extra regression over the other analytics tests that mention `TODOS.md` plus the concurrency and handover files: `523 passed, 28 skipped in 14.15s`.
- mypy strict (plan command, after each task): `Success: no issues found in 148 source files`.
- `node scripts/verify-plan-anchors.mjs` on the plan: `OK: 1 plan file(s), no stale claims.`
- TODOS gates: seven deleted ids count 0; `grep -a -c -E '^### 164\.6\.8-(F5|F6|N3|WR06|SFH-D16-01)'` = 5; `## Phase 164.6.8 (OUTAGEALERT)` heading = 1; `git diff --stat` of `TODOS.md`: 79 deletions, 0 insertions. `git grep -n -a` for the seven ids outside `.planning` and `CHANGELOG.md` after the deletion: 0 hits (before it, only `TODOS.md` itself, inside the deleted entries).
- `git diff --stat 394954f44 -- CHANGELOG.md VERSION package.json supabase analytics-service/requirements.in analytics-service/requirements.txt`: empty output. The plan's `git diff --quiet ...; echo` form was not used; the `--stat` form with empty output required was used, as the dispatch allowed.
- Acceptance greps: non-comment `note_outage_reading` lines in `mt5_session_monitor.py` = at least 2 (import and call); the new liveness test passes.
- `git rev-list --count 0f861baa3..HEAD` = 3 before this SUMMARY.

## TODOS entries to name in the ship's CHANGELOG entry (seven, deleted here)

- `164.6.8-F3-SENTRY-HALF-NOOP` (closed by plan 02)
- `164.6.8-WR-R4-01-SENTRY-CREDIT-INSIDE-RULE-INTERVAL` (plan 02)
- `164.6.8-WR-D16-01-PROBE-BOUND-INLINE-CLOSE` (plan 02)
- `164.6.8-R4-SFH-F1-DUPLICATE-RECOVERY` (plan 01)
- `164.6.8-F4-WR03-DEBT-PAGE-NEVER-ENDS` (plan 01)
- `164.6.8-N2-OPEN-RECORD-FAILS-AT-WARNING` (this plan)
- `164.6.8-WR05-ALERT-PATH-HANDLERS-AT-WARNING` (this plan)

## Hand-off to Phase 246

- The pin's allowlist carries these Phase 246 ALERTREADERS entries, each pointing at `164.6.8-F6-SCRUB-READER-NEWEST-ONLY`: `_scrub_restart_recovery`, `read_unscrubbed_validation_terminal` (and its `/fallback`), `_parse_completed_at` and the monitor's reader-bound `asyncio.TimeoutError@read_unscrubbed_validation_terminal` arm. When 246 moves those arms to ERROR, the stale-entry rule (R4) fails the pin until it deletes the matching entries from `_TARGETS` in `test_alert_path_handlers_log_at_error.py`. (The plan names three; the pin carries six keys because the reader's fallback and the timestamp parse are keyed separately.)
- `tests/test_mt5_validation_liveness.py::test_a_read_that_raises_is_logged_at_WARNING_and_nothing_raises` pins 246's WARNING exactly and stayed green. If 246 moves the reader to ERROR it must edit that test with the pin.
- 246's N3 change to `ops_alert.page()` should keep plan 02's credit block, and `page`'s three IN-06 fallbacks now log one ERROR literal each (the pin expects them).

## Deviations from Plan

**1. [Notes, no behaviour deviation] The "fallback" key definition is slightly wider than the plan's wording.** The plan defines an IN-06 fallback as the `except BaseException` handler of a `try` that is the sole statement of an enclosing handler. In `ops_alert.page` and `_settle_window` the fallback `try` is followed by further statements (setting the delivery outcome), so a sole-statement rule would key it as an ordinary arm. The pin keys any handler of a `try` nested anywhere in an enclosing handler's body as `<enclosing key>/fallback` when it catches `BaseException`, and `<enclosing key>/nested:<type>@<callee>` otherwise. The mutant "IN-06 `except BaseException: pass`" and its key ending `/fallback` hold.

**2. [Notes] R2 is applied exactly as written.** A handler that logs only at WARNING has no ERROR call, so it reports both R1 and R2 on the same key. The listing above shows both rules for those arms. One allowlist entry covers both.

**3. [Notes] No existing test moved.** RESEARCH found no test pinning WARNING for these arms and none went red; no level assertion had to be changed.

**4. [Notes] Tool-guard refusals.** The worktree guard refused several compound shell forms (`git` inside a compound command, one heredoc line); those commands were split and re-run, and nothing ran partially. The plan commit ledger file was not written under the git dir for the same reason as plan 02; `plan_head_before` above is the tip after the `git reset --hard gsd/phase-245-alertpage`, and the commit count is measured as `git rev-list --count 0f861baa3..HEAD` = 3.

## Known limits (comments carry them)

- The monitor's `tick_deadline` feed can double-count with a probe that was cancelled after it fed its own reading (RESEARCH Pitfall 6): one extra not-measured reading, popped by the next healthy reading.
- ALERT volume: each arm now at ERROR is a Sentry event per qualifying reading while a sink is down, bounded by the poll cadence (threat T-245-15, accepted).

## Known Stubs

None.

## Threat Flags

None. The new log literals take no argument (six IN-06 fallbacks, the lease-unavailable arm names a class only); `_redact_before_send` remains the second line. No new endpoint, auth path or file access.

## Self-Check: PASSED

- FOUND: analytics-service/tests/test_alert_path_handlers_log_at_error.py, analytics-service/services/mt5_session_monitor.py, analytics-service/services/ops_alert.py, analytics-service/services/mt5_outage_alert.py, analytics-service/services/ops_alert_open.py, analytics-service/services/mt5_relogin.py, analytics-service/services/mt5_validation_liveness.py, analytics-service/tests/test_mt5_validation_liveness.py, TODOS.md
- FOUND commits: adc252054, 826426170, 448d955c8
