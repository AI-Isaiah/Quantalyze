---
phase: 245-alertpage-an-mt5-outage-pages-once-recovers-once-and-closes
reviewed: 2026-11-28T15:03:20Z
depth: deep
files_reviewed: 15
files_reviewed_list:
  - analytics-service/sentry_init.py
  - analytics-service/services/mt5_outage_alert.py
  - analytics-service/services/mt5_relogin.py
  - analytics-service/services/mt5_session_monitor.py
  - analytics-service/services/mt5_validation_liveness.py
  - analytics-service/services/ops_alert.py
  - analytics-service/services/ops_alert_open.py
  - analytics-service/services/readmit_ceiling_alert.py
  - analytics-service/tests/test_alert_path_handlers_log_at_error.py
  - analytics-service/tests/test_mt5_outage_alert.py
  - analytics-service/tests/test_mt5_relaunch_debt_alert.py
  - analytics-service/tests/test_mt5_validation_liveness.py
  - analytics-service/tests/test_ops_alert.py
  - analytics-service/tests/test_prober_cadence_alert.py
  - analytics-service/tests/test_sentry_init.py
findings:
  critical: 0
  warning: 0
  info: 11
  total: 11
  necessity: 0
status: clean
---

# Phase 245: Code Review Report

**Reviewed:** 2026-11-28T14:11:10Z
**Depth:** deep
**Files Reviewed:** 14
**Status:** issues_found

## Summary

Scope: `git diff a407333d4 -- analytics-service` on branch `gsd/phase-245-alertpage`. That is 7 service files and 7 test files. Phase 246 symbols (`_admit_through_window` and the scrub reader) were read for context only and are not judged here.

Measured at the branch head:
- `mypy --strict` over the CI surface reports no issues (148 files).
- The phase's 8 test modules pass: 384 passed. That run included `test_mt5_session_monitor.py`.

The core mechanics hold up:
- **In-flight guard.** It is added with no suspension point after `page` returns, because `page` contains no `await`. It is released in three places, including a done-callback that covers a task cancelled before its first step.
- **Level-triggered debt settle.** It never reads the durable record on an idle tick. Two concurrent settles are deduplicated by the guard or by `_DURABLE_CHECKED`.
- **Credit map.** It is stamped only on a credited capture.
- **`PROBE_TICK_BOUND_S`.** Its terms match what the probe awaits (the acquire's one-time overshoot term is taken from `mt5_xlease`'s own comment, not traced). The lease `finally` was read through `mt5_concurrency.mt5_terminal_lease`: only the xlease release is awaited, because the handover write cannot fire for a credential-free probe whose holder does not change.
- **Never-raise shape.** It is preserved. No `except BaseException` wraps an `await`. `CancelledError` passes through `_finish_recovered` (its `finally` marks the record stale and re-arms the durable re-send) and through the monitor's new `TimeoutError` arm.

Each new test was checked for whether it can fail. These verdicts come from reading the code and from the verbatim neuter records in the plan SUMMARYs. The reviewer neutered nothing.
- **Debt settle** (`..._paid_outside_the_heal_check_...`): the stubbed recorder means no healthy reading reaches the tracker, so without the level check nothing settles. 245-01 PROOF-01 N3 recorded `recovered pages: 0, expected 1`.
- **Held-wait duplicate** (`..._held_wait_sends_no_second_recovered`, `..._same_ticks_healthy_reading`): 245-01 N1 recorded `paged 2 times, expected 1`. The second test asserts its own precondition (`_DURABLE_CHECKED` contains the jobs source).
- **Pre-start cancel**: 245-01 N2 recorded `in-flight entry leaked`.
- **ALRT-02 tests**: 245-02's RED-first lines show four of the five failing before the change. `test_the_rule_interval_is_per_fingerprint` passes by construction, as that SUMMARY says.
- **Probe overrun**: 245-03 N1 and N2 recorded `paged 0 times` and `0 ERROR records`.
- **Probe-bound pin**: can fail only through its measured call count. The term sum is rebuilt from the same five constants the implementation adds up, so a new unbudgeted `await` on the probe path that is not an open-page call would not turn it red (IN-06).
- **Relapse pin** (`test_a_relapse_inside_the_hour_...`): already passed on the pre-phase code (a characterization pin, per RESEARCH). It uses the always-delivering stub and a different cause for episode 2, so it never reaches the new credit path (WR-02).
- **ALRT-04 AST gate** (`test_alert_path_handlers_log_at_error.py`): it can fail. Each of R1 to R5 has a mutant (R1 has two, `logger.warning` and `logger.log(WARNING)`, R2 also has two), and six controls must stay quiet. 245-03's RED-first record shows 37 defect lines on the pre-edit real files. What it leaves unpoliced:
  - The three Tier B files are not module-wide, so a WARNING outside a handler there is not checked.
  - In `mt5_relogin`, only `_stash_for_outage_alert` and `_page_for_outage_alert` are in scope.
  - In `mt5_session_monitor`, only `run_mt5_session_monitor_tick` is in scope.
  - A handler passes when any ERROR call appears anywhere in its body, including a conditional or nested one.

Log flooding was measured on reading. The new per-reading ERROR volume is bounded by the poll cadence (600 s default) and, in the in-interval case, by `SENTRY_RULE_ACTION_INTERVAL_S` measured from the last credited capture. RESEARCH Pitfall 4, the 245-02 SUMMARY and threat T-245-15 accept it as about five four-line sets per fingerprint per hour. The scratch run in WR-02 also showed the recovered re-send loop: four uncredited RECOVERED page calls in one hour, each with its own ERROR set. That is within the same bound and is not stated separately. Nothing here is unbounded.

Two MEDIUM findings:
- **WR-01.** The new ALRT-02 ERROR lines are logged inside the ops-alert capture's Sentry scope. Measured on sentry-sdk 2.71.0: they inherit the alert's fingerprint and its `ops_alert_event` routing tag.
- **WR-02.** A same-cause relapse inside the rule interval was measured through the real channel. The relapse's OUTAGE never reaches anyone. Its RECOVERED is retried every healthy reading and arrives about 60 minutes after the previous RECOVERED, worded as a re-send of a notice the founder never saw. No test covers this, and it is not stated as a limit.

The necessity rubric (`necessity-review.md`) was read. No necessity findings.

## Warnings

### WR-01: The ALRT-02 "not credited" ERROR lines are logged inside the capture's Sentry scope, so they join the throttled ops-alert issue and carry its paging-rule tag (MEDIUM, confidence high on the mechanism)

**File:** `analytics-service/services/ops_alert.py:524-570` (the `logger.error` calls at `:544` and `:554` sit inside `with sentry_sdk.new_scope() as scope:`)
**Issue:** Both new lines run while the forked scope is current:
- `the Sentry capture has no event id` (`:544`)
- `the capture is inside the Sentry rule's action interval` (`:554`)

That scope carries `scope.fingerprint = ["ops_alert", source, cause, event]` and the `ops_alert_source` / `ops_alert_cause` / `ops_alert_event` tags. The default `LoggingIntegration` turns each ERROR into a Sentry event using the current scope. Measured with the installed sentry-sdk 2.71.0, by a scratch script that uses the same `new_scope` / fingerprint / `capture_message` / `logger.error` shape: the log event came out with `fingerprint == ['ops_alert', 'src', 'cause', 'outage']` and `tags == {'ops_alert_event': 'outage'}`, identical to the capture.

Consequences:
1. **Proven.** The ALRT-02 signal never forms its own issue. In the in-interval case it is filed into the very issue whose notifications the rule is throttling, so as a Sentry event it reaches nobody. Plan 02's SUMMARY says "every one of those ERROR lines is also a Sentry event", which is true, but they are not separate events anyone is alerted on.
2. **Proven.** Each in-interval retry (RESEARCH Pitfall 4, up to about 5 per fingerprint per hour at the 600 s cadence) adds two events to the alert issue, the capture and this log line. The second one's message is diagnostic text, not the alert.
3. **Inference, not measured.** The log event carries `ops_alert_event=outage|recovered`, the exact filter of the rule "Ops alert: outage (164.6.8)", which triggers on `every_event`. Whenever Sentry's real throttle has lapsed before the process-local model says so, this diagnostic event can be the one that fires the rule. The case the module docstring already names is a restart: the map is forgotten, and the first post-restart capture is "credited" while Sentry still throttles it. The founder's notification would then read "the rule will not notify", and Sentry's throttle would restart from that moment.

No `logger.*` call existed inside this scope before the phase; the phase introduced the coupling.
**Fix:** Decide the reason inside the scope and log it after the `with` block exits, so the log event takes the outer scope:
```python
not_credited_reason: str | None = None
with sentry_sdk.new_scope() as scope:
    ...
    event_id = sentry_sdk.capture_message(...)
    if event_id is None:
        not_credited_reason = "no_event_id"
    elif inside_rule_interval:
        not_credited_reason = "inside_rule_interval"
    else:
        sentry_ok = True
        _sentry_credited_at[key] = now
if not_credited_reason == "no_event_id":
    logger.error("ops_alert: the Sentry capture has no event id ... (source=%s event=%s cause=%s)", ...)
elif not_credited_reason == "inside_rule_interval":
    logger.error("ops_alert: the capture is inside the Sentry rule's action interval ... ", ...)
```
Pin it with a test that installs a recording `before_send`, or that asserts the scope is no longer current when the ERROR is emitted. The current tests use a `MagicMock` `sentry_sdk`, so none of them can see scope inheritance.

### WR-02: A same-cause relapse inside the rule interval: the relapse's OUTAGE never reaches the founder, and its RECOVERED arrives about an hour later, worded as a re-send. The SC1 relapse test cannot see this (MEDIUM, confidence high on behaviour, moderate on whether it needs code or only a decision)

**File:** `analytics-service/services/mt5_outage_alert.py:329` (`run.paged = True` is set whether or not the page was credited), `:188` / `:465` (the `_REASON_UNDELIVERED` re-send wording), `analytics-service/tests/test_mt5_outage_alert.py` (`test_a_relapse_inside_the_hour_opens_and_closes_one_row_per_episode`)
**Issue:** The relapse pin uses the conftest `mt5_outage_pages` stub, which delivers every page. It also gives episode 2 a different cause (`dark` vs `ipc_fault`), so the per-fingerprint interval never applies. A relapse of the same wedge is the common case, because `page_cause` is pinned at the threshold crossing.

A throwaway scratch test (not committed) ran the real `ops_alert.page` with a Sentry spy that returns an id, a fake monotonic clock and the D-15 502 email. Timeline: outage at t=0, healthy at t=10 min, the same `ipc_fault` again at t=20, healthy at t=30, then healthy every 10 min. Result:
```
(0.0,    outage:ipc_fault,                     True)   credited
(600.0,  recovered:recovered_from_ipc_fault,   True)   credited
(1200.0, outage:ipc_fault,                     None)   inside interval, email 502 -> never delivered
(1800.0, recovered:recovered_from_ipc_fault,   None)   inside interval -> held, undelivered
(2400.0 .. 3600.0, recovered ...,              None)   re-sent on every healthy reading
(4200.0, recovered:recovered_from_ipc_fault,   True)   credited 60 min after the t=600 credit
```
The episode-2 outage is captured once, not credited, and never retried. The run is popped by the healthy reading, and only an open run re-pages, so the outage reaches no channel. The live rule throttles that capture too, so this is a real loss, not a modelling artefact.

The founder's inbox then reads: OUTAGE, RECOVERED, and about an hour later a second RECOVERED. That one says "after the recovered notice for this page reached no channel, so this is a re-send", about an outage the founder was never paged on. The durable row lifecycle is correct (one opened and one closed per episode). The founder-facing sequence is not "pages once, recovers once" for episode 2.

This is the live rule's throttle doing what the phase modelled, so much of it cannot be fixed in code. But it is neither tested nor stated as a limit. RESEARCH Pitfall 4 covers only the retry volume, and plan 02's combined test covers only the held-wait duplicate.
**Fix:** A decision, and then the minimum code it needs:
- **(a) Accept and state it.** Add the limit to the `mt5_outage_alert` module docstring (and to CONTEXT, as a decision): "a same-cause relapse that both opens and ends inside the rule interval is never paged as an outage; its recovered notice arrives once the interval passes". Pin it with a real-channel test like the scratch one above, asserting one credited recovered at `t0 + SENTRY_RULE_ACTION_INTERVAL_S` and no credited episode-2 outage.
- **(b) Fix the wording.** Have `_Run` remember whether its outage page was ever credited. When it was not, the recovered detail should say the outage itself was not delivered, not "this is a re-send".

Either way, the relapse pin should also run one same-cause relapse through the real channel, or it does not cover the case SC1 names under the SC2 change.

## Info

### IN-01: The tick-safety-net allowlist reason is inaccurate, and the new `tick_deadline` feed sits under a WARNING handler

**File:** `analytics-service/tests/test_alert_path_handlers_log_at_error.py:407-411`, `analytics-service/services/mt5_session_monitor.py:370-399` (the probe arm) and `:413` (the tick's outer WARNING handler)
**Issue:** `_TICK_SAFETY_NET` says "the loop above it logs at ERROR when a tick escapes". `mt5_session_monitor_loop` does log ERROR on an escape. But `run_mt5_session_monitor_tick` catches every `Exception` and logs it at WARNING, so nothing ever escapes. The new `classify_reading` + `note_outage_reading` calls in the probe-overrun arm sit inside that try. Today both are effectively non-raising, so there is no live defect.
**Fix:** Reword the reason ("the tick's safety net; the arms inside it never raise"), or move that handler to ERROR when Phase 246 touches the monitor.

### IN-02: A stale done-callback can discard a newer in-flight entry

**File:** `analytics-service/services/mt5_outage_alert.py:504` (the lambda done-callback)
**Issue:** `_release_in_flight(source)` runs via `call_soon` after the task finishes. If a new `_send_recovered` for the same source adds the entry first, the old callback removes it. This is the documented neighbouring race (one entry per source), and it is not reachable at tick cadence.
**Fix:** None needed now. If it is ever fixed, key the entry by task (a per-source count or a token), not a bare set member.

### IN-03: `close_open_page`'s "UPDATE matched no open row" is now ERROR for a benign state

**File:** `analytics-service/services/ops_alert_open.py:331-335`
**Issue:** A run whose `record_open_page` never landed (the sink was down at page time) logs this ERROR on its recovery. That is one Sentry event, and the durable read on the next healthy reading settles it. It is defensible under ALRT-04, but it is the one new ERROR that does not describe a delivery failure.
**Fix:** Optional. Leave as is, or word it so a reader can tell "no record was ever written" from "a close failed".

### IN-04: Process-local credit map after a restart (documented)

**File:** `analytics-service/services/ops_alert.py:99-109`
**Issue:** The module docstring calls a redeploy the most likely way an MT5 incident ends. A post-restart recovered notice that was already notified less than an hour earlier is credited and closed while Sentry throttles it. The code comment states this ("errs toward crediting").
**Fix:** None (stated). It is listed because WR-01's third consequence depends on it.

### IN-05: Startup check depends on assumption A1

**File:** `analytics-service/sentry_init.py:401-409`
**Issue:** The check fires only if `RAILWAY_ENVIRONMENT_NAME == "production"` on PROD. Plan 04's drill records the event's `environment` tag to settle this.
**Fix:** None in code. Keep it on plan 04's checklist.

### IN-06: The probe-bound pin's term list mirrors the implementation

**File:** `analytics-service/tests/test_mt5_validation_liveness.py:929-984`
**Issue:** `needed` is rebuilt from the same constants `PROBE_TICK_BOUND_S` adds up, so the `>=` check can only catch a term that was dropped from both places at once. The measured open-page call count is the part that can fail. A future non-open-page `await` on the probe path is invisible to it.
**Fix:** Optional. Record the probe's awaited calls through spies on `mt5_terminal_lease` and `ops_alert_open`, rather than only counting open-page calls.

### IN-07: The probe bound is a cancel trigger, not a ceiling (pre-existing)

**File:** `analytics-service/services/mt5_validation_liveness.py:137-163`
**Issue:** When `wait_for` cancels the probe at the thread step, the lease `finally` still awaits the shielded release, for up to `_MT5_XLEASE_RPC_TIMEOUT_S`. So the real worst case on that path is about `PROBE_TICK_BOUND_S + 15 s`. This does not matter at the 600 s cadence. RESEARCH Pitfall 6's double count (a probe cancelled after it fed its own reading) is likewise accepted and documented.
**Fix:** None.

---

_Reviewed: 2026-11-28T14:11:10Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 1: silent-failure-hunter findings (MEDIUM, read-only review, 2026-11-28)

- **SFH-M1, confidence 6.** `SENTRY_RULE_ACTION_INTERVAL_S` (3600) equals `OPS_ALERT_WINDOW_S`, and the window and the credit are stamped at the same `now`, so every hourly re-page lands at `credited_at + 3600 + ε`. It is credited, but Sentry measures its throttle from server-side action time (later than the client stamp), so the re-page can be throttled and still count as delivered. Fix: a named credit margin on top of the rule interval, pinned by a test at the window/interval boundary.
- **SFH-M2, confidence 5.** `mt5_session_monitor.run_mt5_session_monitor_tick`'s outer `except Exception` and its fallback still log WARNING. The pin's allowlist reason ("the loop above logs at ERROR") is false: nothing escapes. The phase added `classify_reading` and `note_outage_reading` under it. Fix: log ERROR in both arms and drop the two `_TICK_SAFETY_NET` allowlist entries.
- **SFH-M3, confidence 6.** The level-triggered debt settle reuses `note_relaunch_debt_settled`'s detail "a heal won the terminal lease and paid the relaunch debt", which is false when the debt was cleared elsewhere. The test asserts only "1 tick(s)". Fix: neutral wording ("the relaunch debt is no longer owed"), asserted in the test.
- **SFH-M4, confidence 4-5.** `_sentry_credited_at` is process-local, so after a restart a relapse page is credited while Sentry's per-issue throttle still holds. Fix (orchestrator ruling below).

## Orchestrator triage for the fixer round (2026-11-28)

Fix all MEDIUMs, minimal fixes only, no new abstractions:
- **WR-01 + SFH-LOW (same root):** decide the not-credited reason inside the `new_scope()` block, log it after the block exits, so the log event carries no ops-alert fingerprint or tags; add a test that can see scope inheritance (real sentry_sdk scope, not a MagicMock).
- **SFH-M1:** add a named margin (e.g. `_SENTRY_CREDIT_MARGIN_S`, one probe cadence or similar, justified in the comment) so a capture is credited only when `now - credited_at >= SENTRY_RULE_ACTION_INTERVAL_S + margin`; pin the boundary case (re-page at exactly window + small ε is NOT credited).
- **SFH-M4:** treat process start as unknown throttle state: a fingerprint with no credit stamp in a process younger than the rule interval (+margin) is not credited, so the email or the retry decides. Document the cost (retry noise during an incident in the first hour after a deploy). Pin it with a fake clock.
- **SFH-M2:** as SFH's fix.
- **SFH-M3:** as SFH's fix.
- **WR-02 (decision: options a and b):** (a) document the same-cause-relapse-inside-the-interval limit in the `ops_alert` module docstring and pin it with a same-cause relapse test through the real channel (email 502) that asserts what the founder gets; (b) record on `_Run` whether its outage page was ever credited (delivery outcome True), so the recovered text does not call the notice a re-send of an outage the founder never saw.
LOW/INFO items are not fixed (repo rule).

## Round 2 (gsd-code-reviewer, deep, 2026-11-28T14:46:20Z)

**Scope:** the fix diff `git diff a6898fb07 -- analytics-service`, and the whole phase diff `git diff a407333d4 -- analytics-service`, at branch head `bed57088d`. Cross-file reads covered every `ops_alert.page` caller: `readmit_ceiling_alert.py`, `job_worker.py` (the `mt5_server_clock` pages), `routers/cron.py` (`_escalate_prober_cadence_gap`), and the monitor loop in `mt5_session_monitor.py`.

**Measured at `bed57088d`:**
- `mypy --strict --follow-imports=silent` over the CI surface: no issues in 148 source files.
- Each file run ALONE in its own process: `test_ops_alert` 69, `test_mt5_outage_alert` 104, `test_mt5_relaunch_debt_alert` 23, `test_mt5_validation_liveness` 47, `test_mt5_session_monitor` 79, `test_mt5_relogin` 287, `test_sentry_init` 35, `test_alert_path_handlers_log_at_error` 19, `test_prober_cadence_alert` 15, `test_ops_alert_open` 21, `test_readmit_ceiling_alert` 20, `test_mt5_derive_branch` 88. All passed.
- Run together: `test_ops_alert` + `test_sentry_init` + `test_mt5_outage_alert` + `test_readmit_ceiling_alert` + `test_prober_cadence_alert` gave 243 passed. `test_ops_alert` followed by the three suites that call the real `sentry_sdk` (`test_csv_fault_capture_170_1`, `test_sentry_transaction_redaction_170_1`, `test_main_worker`) gave 186 passed.
- `test_main_worker` alone gave 103 passed.
- Conclusion, for these files only: the `-inf` left by `_reset_ops_alert_for_tests` and the new `real_sentry` fixture show no order dependence. The fixture uses a null transport, so it cannot reach the network, and it restores the global client on teardown. The CI-shaped full suite (`pytest -n auto --dist loadgroup`) was NOT run.
- The can-fail verdicts below rest on reading the tests and on the fixer's recorded PROOF-01 neuters. The reviewer neutered nothing.

**Scratch tests** (in the session scratchpad, never committed, nothing left in the worktree) ran the REAL `ops_alert.page` under these conditions:
- `_process_started_at` set to the fake clock's `now`, so the process is fresh.
- The founder email answers 502 (D-15, the PROD configuration).
- A fake Sentry that applies the live rule's server-side throttle: one notification per fingerprint per 3600 s, counted from the last time its actions RAN, whether or not the client credited that capture.

### Round-1 findings: verification

| Finding | Verdict | Evidence |
|---|---|---|
| WR-01 | **Fixed.** | Both ERROR lines are now emitted after `new_scope()` exits (`ops_alert.py`, the `not_credited_reason` block). The `real_sentry` tests run the real SDK with a recording `before_send`. They assert two things: the diagnostic carries no `ops_alert` fingerprint and no `ops_alert_event` tag, and the capture keeps its fingerprint, which is the non-vacuity guard. The fixer recorded RED with the calls moved back inside the scope. |
| WR-02 (a) | **Fixed as decided.** | The KNOWN LIMIT paragraph is in the module docstring. A real-channel same-cause relapse test asserts that episode 2's outage stamp never moves and that the recovered notice is credited at the first reading at or after `t_recovered_1 + interval + margin`. RED recorded with the credit condition neutered. |
| WR-02 (b) | **Fixed as decided, but its signal is corrupted in a fresh process.** | `_Run.outage_delivered` is captured by reference, and its `_mark` is safe against cancelled futures and futures that raised. In a process younger than 3720 s, though, every outage is uncredited, so `outage_delivered` is False even when Sentry did notify. CR-R2-01 consequence 4 covers this. |
| SFH-M1 | **Fixed. The margin is sound.** | Boundary test at interval+5 s, interval+margin−1 and interval+margin; RED recorded with the margin dropped. The margin cannot create a duplicate. A capture left uncredited inside the 120 s margin can be followed by a credited capture only 3720 s or more after the last credit. If the uncredited one did notify, the credited one falls inside that notification's throttle. Cost: about one extra capture per hourly re-page of a sustained outage (IN-R2-02). |
| SFH-M2 | **Fixed.** | Both arms of `run_mt5_session_monitor_tick` log at ERROR, and the `_TICK_SAFETY_NET` allowlist is gone. The AST pin goes RED on `logger.warning` (recorded). |
| SFH-M3 | **Fixed.** | Neutral wording, asserted together with a "no `heal`" check; RED recorded. |
| SFH-M4 | **Implemented as ruled. This change causes CR-R2-01, so it is re-opened.** | See below. |

The new `_note_outage_delivery` and `_send_request` paths respect the never-raise rule. `_note_outage_delivery` is called after `page` returns, which never raises. Its body reads `_RUNS` under the lock and registers a callback. The callback checks `cancelled()` before it calls `exception()`. No `except BaseException` wraps an `await`.

## Round 2: Critical Issues

### CR-R2-01: The fresh-process rule (SFH-M4) means a deploy-ended MT5 incident sends RECOVERED twice, about an hour apart, whenever its first healthy reading comes early (the boot heal makes that the normal case). The second notice is worded as a re-send of one that "reached no channel". Under back-to-back deploys the record never closes, and a second readmit-ceiling strategy is not captured until about 65 minutes after start (HIGH, a phase-goal gap: "recovers once and closes once". Confidence: high on the mechanism, measured against a pre-fix control; moderate-high on how often it happens in PROD)

**File:** `analytics-service/services/ops_alert.py`: `_process_started_at` and its use as `throttle_since` in `page`. Affected callers: `analytics-service/services/mt5_outage_alert.py` (`_finish_recovered`, the `_REASON_*` choice) and `analytics-service/services/readmit_ceiling_alert.py` (the `break` after the first undelivered page).

**Root cause.** An uncredited capture is still SENT. Sentry notifies whenever its own per-issue throttle has lapsed, and the client's credit decision has no effect on that. The stand-in turns "we cannot know" into "not delivered" for every fingerprint during the first 3720 s of a process's life. Under D-15 the email always fails, so every such page releases its window. Every caller that acts on the outcome then retries on each reading, and each retry is another capture that notifies again once Sentry's throttle runs out, about an hour after the first notification. Before SFH-M4, the first capture after a restart was credited and the incident closed.

**Measured (scratch; real `page`, real `mt5_outage_alert` tracker, email 502, throttle-modelling Sentry):**

1. **Deploy-ended incident, one restart.** The previous process paged the outage 30 minutes before the deploy. In the new process the durable record is open, and healthy readings arrive every 600 s from the first tick. The module docstring calls a redeploy the most likely way an MT5 incident ends.
   ```
   first tick +60 s : recovered captures +60 (NOTIFIED), +660..+3060 (throttled), +3660 (NOTIFIED), +4260 credited -> record closed at +4260
   first tick +300 s: recovered captures +300 (NOTIFIED), +900..+3300 (throttled), +3900 (NOTIFIED, credited) -> record closed at +3900
   NOTIFIED #1: "... after the analytics service restarted while a page was open ..."
   NOTIFIED #2: "... after the recovered notice for this page reached no channel, so this is a re-send ..."
   ```
   The founder gets two RECOVERED notices. The second claims the first reached no channel, which is false: Sentry notified it.

   **When it happens.** A sweep varied the first healthy reading's offset from start and the tick period (600 s + d):
   - **Duplicate (2 notifications):** first reading at 10, 60 or 300 s, for every d in {0, 5, 25}; at 610 s for d ≤ 5; at 700 s for d = 0.
   - **One notification, close after about 62 to 64 minutes:** first reading at 730 s for every d; at 700 s for d ≥ 5; at 610 s for d = 25.
   - **Why the early offsets are the real case:** `main.py` starts `heal_mt5_terminal_session()` as a startup task. Its readings reach `note_outage_reading` through `record_mt5_heal_outcome`, and `note_outage_reading` runs `_durable_recovery_request` on ANY healthy reading, whatever its source. So the first healthy reading after a deploy comes from the boot heal, seconds after start, not from the monitor's first tick, which comes one full interval later.
   - **Remaining uncertainty:** with a real ingest latency, notification #2 also needs the six tick durations to add up to more than Sentry's processing lag. That is likely but not certain, hence moderate-high.

   **Pre-fix control.** The same scenario with `_process_started_at = -inf`, i.e. SFH-M4 reverted, ran every offset, every d and both restart cadences. Every case gave 1 capture and 1 notification, and the record closed on the first healthy reading.

2. **Restarts every 40 minutes.** Over 6.5 hours (10 restarts) the record never closed. The recovered fingerprint notified 7 times, once an hour, alternating between "restarted while a page was open" and "reached no channel, so this is a re-send". Real deploy cadence, measured from `git log origin/main -- analytics-service` committer times for 2026-11-25 to 2026-11-28 (a proxy for Railway deploys, which follow a green merge that changes the service):
   - 15 of 29 gaps were under 62 minutes.
   - About 34% of wall-clock time was spent in a process younger than 3720 s.
   - Two streaks of more than 3 hours had no process living past 62 minutes: 2026-11-26 from 09:53, and 2026-11-27 from 19:54 (committer local time).
   - The never-closing record held in the sweep at every offset and every d. The control closed on the first reading.

3. **`readmit_ceiling_alert`: a page that reaches nobody.** Two unpaged exhaustion rows in a fresh process, passes every 300 s:
   ```
   strategy A captures: +0 (NOTIFIED), +300..+3300 (11 throttled re-pages), +3600 (NOTIFIED again, uncredited: age 3600 < 3720), +3900 credited while throttled
   strategy B first capture: +3900
   control (-inf): strategy B first capture: +0
   ```
   The `break` stops each pass at the first undelivered page. Strategy B's brand-new fingerprint, which Sentry would have notified at once, is not captured until strategy A is credited. That cannot happen before the process is 3720 s old, whatever the pass timing, and it never happens while the process stays young. This part is robust.
   Strategy A's second notification near +3600 depends on where the watchdog-quantised passes fall relative to Sentry's lapse and to process age 3720 s. It can happen; it is not guaranteed. Each uncredited pass also logs the not-credited, email-502 and no-channel ERROR lines.

4. **Wording (SFH-M4 × WR-02 (b)). Derived, not run.** An outage paged in a young process is uncredited, so `_Run.outage_delivered` stays False even though Sentry notified it. If its recovered notice then fails, the re-send carries `_REASON_OUTAGE_UNDELIVERED`: "the outage page for this incident reached no channel". That asserts something false to a founder who saw the outage. Derived from the code path (`_note_outage_delivery` marks only on outcome True), not run.

5. **ERROR volume.** Each uncredited retry logs the "inside the rule interval" line, the email 502 line and "no channel delivered" at ERROR, and the email POST adds a Next.js-side Sentry error. Each source's cadence bounds this, but the volume lasts as long as deploys keep the process young. CONTEXT accepted this cost as "retries on every reading" for an incident in the first hour. It did not accept the duplicate notices or the never-closing record, which were not identified when the ruling was made. The outcome-ignoring callers (`job_worker` `mt5_server_clock`, the cadence route, `note_relaunch_debt_lease_busy`) only add captures, with no duplicate notification inside an hour. The `job_worker` comment "three keys mismatching in one night page once" no longer holds in a young process, because each job's page is re-admitted after its email fails.

**Fix (decision for the orchestrator; minimal options):**
- **(a) Recommended: revert SFH-M4.** In `page`, use `inside_rule_interval = credited_at is not None and now - credited_at < SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S`. Delete `_process_started_at`, its comment block and its reset line. Also drop the SFH-M4 sentence from the `SENTRY_RULE_ACTION_INTERVAL_S` comment and the clause "or since this process started when it has none" from the in-interval ERROR text. Then restore IN-04's documented limit: after a restart, a same-fingerprint page within an hour of the previous process's credited capture is credited while Sentry may throttle it. It needs a same-fingerprint relapse across a restart inside an hour, which is far narrower than the above.
  - Text: delete "The same bound applies to a fresh process ..." from the KNOWN LIMIT paragraph and the SFH-M4 half of the CONTEXT "Round 1 review decisions" line, and keep the SFH-M1 margin.
  - Tests: delete the two `test_a_fresh_process_*` tests. Pin the regression with a test that can fail: a fresh process, an open durable record and a healthy reading give exactly ONE recovered capture and close the record on that reading. With the stand-in in place it closes only after about 3900 s.
- **(b) Not recommended: keep the stand-in and make retries not re-capture.** That is a new mechanism (a capture-suppression state per fingerprint), and the fixer rules forbid new abstractions.

## Round 2: Info (LOW, recorded here only, per the repo rule)

### IN-R2-01: `_RESEND_REASON` keeps `_REASON_OUTAGE_UNDELIVERED` into the next episode

**File:** `analytics-service/services/mt5_outage_alert.py`, `_finish_recovered` (the `_RESEND_REASON.get(source) == _REASON_OUTAGE_UNDELIVERED` arm).
**Issue:** The entry is cleared only on a close, or when a durable read finds nothing. Here is the sequence: episode 1's outage and its recovered both fail to deliver, a relapse opens before the next healthy reading, and episode 2's outage IS delivered but its recovered is not. Episode 2's re-send then says its outage reached no channel. The window is narrow, and much of it goes away with CR-R2-01 (a).
**Fix:** Optional. Pop `_RESEND_REASON[source]` when a run's outage page is admitted (in `_advance_run`'s outage branch), so a reason never outlives its episode.

### IN-R2-02: The margin doubles the capture for an hourly re-page that lands inside it

**File:** `analytics-service/services/ops_alert.py`, `_SENTRY_CREDIT_MARGIN_S`.
**Issue:** A sustained outage re-pages when the window lapses, at about `credit + 3600 + 6 × tick_duration`. When that falls inside the 120 s margin, the re-page goes uncredited, the window is released, and the next reading re-pages, credited. Cost per hour: one capture and about three ERROR lines. Sentry notifies once either way, and this is correct behaviour.
**Fix:** None.

---

_Round 2 reviewed: 2026-11-28T14:46:20Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
_Open MEDIUM+ after round 2: 1 (CR-R2-01). Round-1 WR-01, WR-02, SFH-M1, SFH-M2 and SFH-M3 are closed. SFH-M4 is re-opened as CR-R2-01._

## Round 2: silent-failure-hunter findings (read-only, 2026-11-28)

- **SFH-R2-M1, confidence 6.** `_Run.outage_delivered` comes from the conservative credit flag, so `_REASON_OUTAGE_UNDELIVERED` ("the outage page for this incident reached no channel") states an inference as a fact; the fresh-process rule makes it systematic.
- **SFH-R2-M2, confidence 7.** The relaunch-debt path (`note_relaunch_debt_lease_busy` discards the page outcome; `note_relaunch_debt_settled` sends with the default `outage_delivered=True`) never tracks outage delivery, so WR-02(b) covers only the `_RUNS` roles.
- **SFH-R2-M3, confidence 5-6.** The fresh-process no-credit window (3720 s) combined with the deploy cadence keeps the system in a retry state for hours (same root as CR-R2-01).

## Orchestrator triage for fixer round 2 (2026-11-28)

The orchestrator reverses its SFH-M4 ruling: the cure (CR-R2-01, duplicate RECOVERED notices, a record that never closes under the measured deploy cadence, readmit pages blocked) is worse than the narrow limit it addressed.
- **CR-R2-01 / SFH-R2-M3:** apply the round-2 reviewer's fix (a) exactly: `inside_rule_interval = credited_at is not None and now - credited_at < SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S`; delete `_process_started_at`, its comment, reset line and the fresh-process wording in comments, the ERROR text, the KNOWN LIMIT paragraph and the CONTEXT round-1 decision line; restore IN-04 (a same-fingerprint relapse across a restart within the rule interval may be credited while Sentry still throttles) as a documented accepted limit; delete the two `test_a_fresh_process_*` tests; add a test that can fail: a fresh process with an open record and one healthy reading sends exactly one recovered capture and closes on that reading. Keep the SFH-M1 margin.
- **SFH-R2-M1:** soften `_REASON_OUTAGE_UNDELIVERED` to what is known (no channel CONFIRMED the outage page, so this may be the first notice that arrived); assert the wording in the existing test.
- **SFH-R2-M2:** give the relaunch-debt state the same outage-delivery tracking as `_RUNS` (record the page outcome from `note_relaunch_debt_lease_busy`, pass it to `_send_recovered` from `note_relaunch_debt_settled`), with a test that can fail.
LOW items are not fixed.

## Round 3 (gsd-code-reviewer, deep, 2026-11-28T15:03:20Z)

**Scope:** the round-2 fix diff `git diff 21a3deff6 -- analytics-service` (commits `e334aec15`, `acece494d`, `6c8f20935`), and the whole phase diff `git diff a407333d4 -- analytics-service`, at branch head `60c629a20`. Every caller of `_note_outage_delivery`, `_send_recovered` and `_finish_recovered` was read, plus the relaunch-debt call sites in `mt5_relogin.heal_mt5_terminal_session` (the level check at the top of the tick, the busy arm, and the after-outcome settle).

**Measured at `60c629a20`:**
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`, the CI command: no issues in 148 source files.
- Twelve files in one process (`test_ops_alert`, `test_mt5_outage_alert`, `test_ops_alert_open`, `test_mt5_validation_liveness`, `test_mt5_session_monitor`, `test_mt5_relaunch_debt_alert`, `test_sentry_init`, `test_alert_path_handlers_log_at_error`, `test_prober_cadence_alert`, `test_mt5_relogin`, `test_readmit_ceiling_alert`, `test_mt5_derive_branch`): 807 passed.
- Every `tests/*.py` that mentions `ops_alert`, plus `test_main_worker.py`: 509 passed.
- Seven phase files under `-n auto --dist loadgroup`: 376 passed. The full CI suite was NOT run.

**Neuters, run by this reviewer.** All of them ran in a scratch copy of `analytics-service/` in the session scratchpad. The worktree was never edited, and each scratch file was restored and `cmp`-checked between neuters.
- **N1, CR-R2-01.** `inside_rule_interval` was made `credited_at is None or ...`, which is the stand-in's effect on a fresh process. RED: `test_a_fresh_process_with_an_open_record_recovers_once_and_closes_on_the_first_healthy_reading` failed with `AssertionError: the record stayed open past the reading`. The log showed the in-interval ERROR and the no-channel ERROR.
- **N2, SFH-R2-M2 neuter A.** `note_relaunch_debt_settled` stopped passing `outage_delivered`. RED: `test_a_relaunch_debt_recovered_notice_for_an_undelivered_outage_does_not_claim_to_be_a_re_send`.
- **N3, SFH-R2-M2 neuter B.** The `_note_outage_delivery(debt_run, delivery)` call was deleted. RED: `test_a_relaunch_debt_recovered_notice_that_reached_no_channel_is_sent_again` (the new control) and `test_a_re_sent_relaunch_debt_notice_does_not_claim_a_restart`.

### Round-2 findings: verification

| Finding | Verdict | Evidence |
|---|---|---|
| CR-R2-01 / SFH-R2-M3 | **Fixed. The revert is complete.** | `page` now reads `inside_rule_interval = credited_at is not None and now - credited_at < SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S`. A grep for `_process_started_at`, "fresh process" and `SFH-M4` across `analytics-service/` and CONTEXT finds no live reference. What remains: an unrelated comment in `routers/match.py`, a scenario comment in the relapse test, and the dated REVERSED lineage in the `SENTRY_RULE_ACTION_INTERVAL_S` comment and in CONTEXT. The in-interval ERROR text lost its "or since this process started" clause. `_reset_ops_alert_for_tests` no longer touches a process-age global. The SFH-M1 margin is kept. IN-04 is documented as an ACCEPTED LIMIT in two places: the module docstring and the constant's comment. The two `test_a_fresh_process_*` tests are gone. The new test can fail (N1). It drives the real `page` with an empty credit map and a 502 email, and asserts ONE recovered capture, a closed record, and no capture on the next reading. With the revert, every path that leads to the duplicate notices, the never-closing record and the blocked readmit pages measured in round 2 is gone. Each one needed an uncredited capture with no stamp. |
| SFH-R2-M1 | **Fixed.** | `_REASON_OUTAGE_UNDELIVERED` now says "no channel confirmed the outage page ... so this may be the first notice of the incident that arrived rather than a re-send". That states what is known: the outcome flag and nothing more. The stub test asserts the new wording and asserts that "reached no channel" is absent. The real-channel relapse test asserts the new wording. The fixer recorded RED with the old sentence restored. |
| SFH-R2-M2 | **Fixed.** | `_DebtRun.outage_delivered` is set from the busy page's outcome, through the same `_note_outage_delivery` the roles use. That function now takes the run object, not a role. `note_relaunch_debt_settled` reads the flag under the lock, resets it with the rest of the debt state, and passes it to `_send_recovered`. Both directions can fail (N2, N3). The existing debt re-send test now asserts "this is a re-send" for a delivered outage, so it acts as the control. |

**Regression hunt over the whole phase diff.** No MEDIUM+ found.
- **Never-raise and CancelledError.** No new `except BaseException` wraps an `await`. The one added in the phase (`_stash_for_outage_alert`'s fallback) is synchronous. `_finish_recovered` and `await_delivery` catch `Exception` only, so a waiter's `CancelledError` propagates. `_finish_recovered`'s `finally` calls only the synchronous `mark_open_page_stale` and lock-guarded set operations. The `_mark` callback checks `cancelled()` before it calls `exception()`.
- **Delivered but reached nobody.** After the revert, the only "credited while Sentry throttles" path left is IN-04, the documented same-fingerprint relapse across a restart inside an hour.
  - A suppressed page returns its holder's future. The holder is in `_last_alert_at`, and `_delivery_by_key` is popped only together with it in `_release_window`. So the `set_result(True)` "no holder in flight" branch is not reachable outside a test reset.
  - A recovery clears its source's outage windows, so a new episode's outage page is admitted fresh. It never inherits the previous episode's True holder, which means a suppressed page cannot mark `outage_delivered` across episodes.
- **State leaks.** `_Run` is popped on recovery and recreated, so capturing it by reference holds. `_DEBT` is a singleton (IN-R3-01 below). `_RESEND_REASON` carry-over is IN-R2-01, unchanged.
- **Log levels on the paging path.** Every arm the phase touched in `mt5_relogin`, `mt5_session_monitor`, `mt5_validation_liveness` and `ops_alert_open` now logs at ERROR. The WARNING-level line `page` writes for a recovered event predates the phase (it is at `a407333d4`). The AST pin's allowlist was read entry by entry. Its sub-ERROR exemptions are the four Phase 246 scrub-reader entries plus eight that each give a reason (one of the two timestamp parses also names Phase 246), and every reason was checked:
  - the recovered floor line (a CONTEXT decision);
  - `_resolve_ops_alert_url`'s `ValueError`, which falls through to an ERROR refusal;
  - `await_delivery`'s "not delivered" answer, which both callers log at ERROR;
  - two stored-timestamp parses;
  - three probe arms that are counted readings (a bridge answer, `busy_skip`, `budget_abandoned`), not paging-path failures.
  No exemption hides a delivery failure.
- **Probe bound.** `PROBE_TICK_BOUND_S` is unaffected by the revert. The two-open-page-call budget is the credited post-restart recovery, the same case it was before SFH-M4.

## Round 3: Info (LOW, recorded here only, per the repo rule)

### IN-R3-01: `_DEBT` is reused across episodes, so `_note_outage_delivery`'s "a late settle cannot mark the NEXT episode's run" does not hold for the debt state

**File:** `analytics-service/services/mt5_outage_alert.py`: `_note_outage_delivery` (docstring and `_mark`), `note_relaunch_debt_lease_busy` (`debt_run = _DEBT`), and `note_relaunch_debt_settled` (it resets the fields of the same object).
**Issue:** `_Run` gets a fresh object per episode. `_DEBT` is one module-level `_DebtRun` that the settle resets field by field. Suppose a busy page's outcome is still pending (Sentry uncredited and the email in flight, at most `_OPS_ALERT_TIMEOUT_S`) when the settle runs. Then `_mark` later sets `outage_delivered = True` on the reset state, and the NEXT debt episode starts as "delivered". If that episode's outage then reaches no one, its re-send is worded "this is a re-send", which is the wording SFH-R2-M2 removed. This is not reachable at tick cadence: the busy arm returns, and the settle needs a later heal tick at least one poll interval away. Derived from the code, not run.
**Fix:** Optional. In the settle, rebind `_DEBT = _DebtRun()` (under the lock, with `global _DEBT`) instead of resetting fields, so the captured reference stays with its own episode. Or narrow the docstring sentence to `_Run`.

### IN-R3-02: `_REASON_UNDELIVERED` still states "reached no channel" as a fact

**File:** `analytics-service/services/mt5_outage_alert.py`: `_REASON_UNDELIVERED`.
**Issue:** This is the SFH-R2-M1 class, in a narrower case. Take a recovered capture that lands between `SENTRY_RULE_ACTION_INTERVAL_S` and `+ _SENTRY_CREDIT_MARGIN_S` after the last credited same-fingerprint recovered. It is uncredited by design, but it can have notified. Its re-send then says the earlier notice "reached no channel". That needs a same-cause recovered notice about an hour after the previous one. That is rare, and the founder still gets a correct notice.
**Fix:** Optional. Reword it to "no channel confirmed the recovered notice for this page, so this is a re-send".

---

_Round 3 reviewed: 2026-11-28T15:03:20Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
_Open MEDIUM+ after round 3: 0. CR-R2-01 (with SFH-R2-M3), SFH-R2-M1 and SFH-R2-M2 are closed. The LOW items IN-01..07, IN-R2-01..02 and IN-R3-01..02 are recorded here only._

## Post-ship drill notes (2026-11-28, LOW, recorded only)

- **IN-DRILL-01 (LOW):** a regression email title carries the issue FIRST event text, because the capture message embeds `since` and `detail` while the fingerprint is stable per (source, cause, event). For the 2026-11-28 drill the title showed the 2026-10-14 drill stamp. Grouping is by design: a regression still pages and a new cause gets its own issue; only the title is stale.
- **IN-DRILL-02 (LOW):** the cadence-alert detail reads "last contact never min ago" when `gap_minutes` is null; a copy nit.
