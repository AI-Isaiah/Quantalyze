---
phase: 245-alertpage-an-mt5-outage-pages-once-recovers-once-and-closes
fixed_at: 2026-11-28T00:00:00Z
review_path: .planning/phases/245-alertpage-an-mt5-outage-pages-once-recovers-once-and-closes/245-REVIEW.md
iteration: 1
findings_in_scope: 6
fixed: 6
skipped: 0
status: all_fixed
---

# Phase 245: Code Review Fix Report (round 1)

**Source review:** `245-REVIEW.md` (WR-01, WR-02 and the silent-failure-hunter findings SFH-M1..M4, with the "Orchestrator triage for the fixer round")
**Scope:** every MEDIUM. LOW and INFO items (IN-01..IN-07, the SFH LOW) are not fixed, by repo rule. Phase 246's symbols (`_admit_through_window`, the scrub reader arms) are untouched.
**Where verification ran:** an isolated harness worktree forked onto `gsd/phase-245-alertpage` (tip `a6898fb07`), using the primary checkout's Python 3.12.13 venv with cwd = the worktree's `analytics-service/`. The numbers below are reproducible from that branch.

## Fixed Issues

### WR-01: the ALRT-02 "not credited" ERROR lines inherited the alert's fingerprint and tag

**Status:** fixed
**Files modified:** `analytics-service/services/ops_alert.py`, `analytics-service/tests/test_ops_alert.py`
**Commit:** 18585b32c
**Applied fix:** `page` now decides `not_credited_reason` inside `sentry_sdk.new_scope()` and logs it after the `with` block exits, so the LoggingIntegration event takes the outer scope. New `real_sentry` fixture runs the REAL `sentry_sdk` with a recording `before_send` (the other tests use a `MagicMock`, which has no scope inheritance). Two tests (in-interval line, no-event-id line) assert the diagnostic event carries no `ops_alert` fingerprint and no `ops_alert_event` tag, and that the capture event does keep its fingerprint so the test cannot be vacuous.

PROOF-01 (neuter: the two `logger.error` blocks moved back inside the `with`):
```
--- RED run:
E           AssertionError: the diagnostic joined the alert issue: ['ops_alert', 'mt5_jobs_terminal', 'ipc_fault', 'outage']
E           assert not True
E           AssertionError: the diagnostic joined the alert issue: ['ops_alert', 'mt5_jobs_terminal', 'ipc_fault', 'outage']
cmp=0
--- GREEN run:
2 passed, 64 deselected in 4.81s
```

### SFH-M1: the credit window equalled the rule interval

**Status:** fixed: requires human verification (a timing condition; the margin value is a judgement)
**Files modified:** `analytics-service/services/ops_alert.py`, `analytics-service/tests/test_ops_alert.py`
**Commit:** d5276cc97
**Applied fix:** new `_SENTRY_CREDIT_MARGIN_S = 120.0`, justified in its comment (client stamp precedes Sentry's server-side action time by the ingest and rule-processing latency; far under the 600 s cadence, so it costs at most one retry). A capture is credited only when `now - credited_at >= SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S`. Two existing tests that credited at `interval + 1` now advance past the margin. New test `test_a_repage_an_epsilon_after_the_interval_is_not_credited_until_the_margin_passes` pins interval+5 s (not credited), interval+margin-1 (not credited) and interval+margin (credited).

PROOF-01 (neuter: the margin dropped from the credit condition):
```
--- RED run:
E       assert True is False
FAILED tests/test_ops_alert.py::test_a_repage_an_epsilon_after_the_interval_is_not_credited_until_the_margin_passes
1 failed, 2 passed, 64 deselected in 4.78s
cmp=0
--- GREEN run:
3 passed, 64 deselected in 4.75s
```

### SFH-M4: process start is unknown throttle state

**Status:** fixed: requires human verification (changes which pages are credited in the first hour after a deploy)
**Files modified:** `analytics-service/services/ops_alert.py`, `analytics-service/tests/test_ops_alert.py`
**Commit:** 76413e090
**Applied fix:** module global `_process_started_at = time.monotonic()`. A fingerprint with no credit stamp uses it as the stand-in stamp, so a fresh process credits nothing until it has lived past `SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S`. `_reset_ops_alert_for_tests` sets it to `-inf` ("up for ever") so every existing test starts from an old process. The cost is documented in the constant's comment and in the module docstring: during an incident in the first hour after a deploy, with the email failing, the window is released and every reading retries until the process is old enough. Tests (fake clock, no real hour): `test_a_fresh_process_credits_no_capture_until_it_has_lived_past_the_throttle` (not credited at 0, 600, throttle-1 s; credited at throttle) and `test_a_fresh_process_lets_the_founder_email_decide_delivery` (a 2xx email still delivers, and no stamp is written).

PROOF-01 (neuter: the stand-in stamp replaced by `-inf`, the pre-fix behaviour):
```
--- RED run:
E       assert True is False
E       AssertionError: an uncredited capture stamped the map
FAILED tests/test_ops_alert.py::test_a_fresh_process_credits_no_capture_until_it_has_lived_past_the_throttle
FAILED tests/test_ops_alert.py::test_a_fresh_process_lets_the_founder_email_decide_delivery
2 failed, 67 deselected in 4.94s
cmp=0
--- GREEN run:
2 passed, 67 deselected in 4.76s
```

### SFH-M2: the monitor tick's safety net still logged WARNING

**Status:** fixed
**Files modified:** `analytics-service/services/mt5_session_monitor.py`, `analytics-service/tests/test_alert_path_handlers_log_at_error.py`
**Commit:** 2bad1819e
**Applied fix:** the `except Exception` arm of `run_mt5_session_monitor_tick` and its `except BaseException` fallback now log at ERROR. The two `_TICK_SAFETY_NET` allowlist entries and the constant itself are removed (its reason, "the loop above it logs at ERROR when a tick escapes", was false: nothing escapes). The ALRT-04 AST pin now polices both arms; it is the test that can fail.

PROOF-01 (neuter: both calls back to `logger.warning`):
```
--- RED run:
E       AssertionError: services/mt5_session_monitor.py:
E         mt5_session_monitor.run_mt5_session_monitor_tick:Exception@record_mt5_session_reading (line 413): R1 a WARNING-level call in a paging-path handler: use ERROR
E         mt5_session_monitor.run_mt5_session_monitor_tick:Exception@record_mt5_session_reading (line 413): R2 a SILENT handler: no ERROR log, no Sentry capture and no re-raise
E         mt5_session_monitor.run_mt5_session_monitor_tick:Exception@record_mt5_session_reading/fallback (line 429): R1 a WARNING-level call in a paging-path handler: use ERROR
E         mt5_session_monitor.run_mt5_session_monitor_tick:Exception@record_mt5_session_reading/fallback (line 429): R2 a SILENT handler: no ERROR log, no Sentry capture and no re-raise
FAILED tests/test_alert_path_handlers_log_at_error.py::test_the_paging_path_arms_log_at_error[mt5_session_monitor]
1 failed, 18 deselected in 4.87s
cmp=0
--- GREEN run:
1 passed, 18 deselected in 4.72s
```

### SFH-M3: the level-triggered debt settle said "a heal paid the relaunch debt"

**Status:** fixed
**Files modified:** `analytics-service/services/mt5_outage_alert.py`, `analytics-service/tests/test_mt5_relaunch_debt_alert.py`
**Commit:** ad9793112
**Applied fix:** the recovered detail in `note_relaunch_debt_settled` now reads "the relaunch debt is no longer owed after N tick(s) that could not get it" (the settle is reached from the heal check and from the level check, so it cannot name a heal). `test_a_debt_paid_outside_the_heal_check_sends_one_recovered_at_the_next_tick` asserts the neutral wording and that the detail contains no "heal".

PROOF-01 (neuter: the old sentence restored):
```
--- RED run:
E       AssertionError: assert 'the relaunch debt is no longer owed' in 'terminal=jobs recovered: a heal won the terminal lease and paid the relaunch debt after 1 tick(s) that could not get it, since=2026-10-14T09:00:00+00:00 duration_min=10'
FAILED tests/test_mt5_relaunch_debt_alert.py::test_a_debt_paid_outside_the_heal_check_sends_one_recovered_at_the_next_tick
1 failed, 22 deselected in 4.74s
cmp=0
--- GREEN run:
1 passed, 22 deselected in 4.77s
```

### WR-02: same-cause relapse inside the rule interval (decision: options a and b)

**Status:** fixed: requires human verification (a founder-facing wording and a stated limit, not a delivery fix)
**Files modified:** `analytics-service/services/ops_alert.py` (docstring only), `analytics-service/services/mt5_outage_alert.py`, `analytics-service/tests/test_mt5_outage_alert.py`
**Commit:** c53835358
**Applied fix:**
- **(a)** the `ops_alert` module docstring carries a "KNOWN LIMIT" paragraph: a same-cause relapse that opens and ends inside the interval is never paged as an outage while the email is down, and its recovered notice arrives once the interval plus margin has passed (and the same bound for a fresh process). `test_a_same_cause_relapse_inside_the_rule_interval_is_never_paged_and_recovers_late` runs the real `ops_alert.page` with a fake monotonic clock and the email answering 502: episode 2's outage is captured once and its fingerprint is never credited (stamp stays at episode 1's), the recovered is re-sent every healthy reading and credited at the first reading at or after `first recovered credit + interval + margin`, no re-send says "this is a re-send", and the durable record ends closed.
- **(b)** `_Run.outage_delivered` records whether any outage page reached a channel (read off the page's outcome future; an open outcome marks the run, captured by reference, when it settles). `_advance_run` hands it to `_send_recovered` / `_finish_recovered`; when False the re-send reason is the new `_REASON_OUTAGE_UNDELIVERED` ("after the outage page for this incident reached no channel and its recovered notice reached none either, so this is the first notice of the incident that can have arrived, not a re-send"), and that reason is kept across later failed attempts. The existing re-send tests (outage delivered, recovered not) keep the old wording and act as the control. New stub test `test_a_recovered_notice_for_an_undelivered_outage_does_not_claim_to_be_a_re_send`.

PROOF-01 (b), neuter `_advance_run` handing `"outage_delivered": True`:
```
--- RED run:
E           AssertionError: assert 'the outage page for this incident reached no channel' in 'terminal=jobs recovered: the first MEASURED authorized reading (kind=already_authorized) after the recovered notice for this page reached no channel, so this is a re-send, since...'
E               AssertionError: terminal=jobs recovered: the first MEASURED authorized reading (kind=already_authorized) after the recovered notice for this page reached no channel, so this is a re-send, since=2026-10-13T12:20:00+00:00 duration_min=20
cmp=0
--- GREEN run:
2 passed, 102 deselected in 4.86s
```
PROOF-01 (a), neuter the credit condition to `now - throttle_since < 0` (never inside the interval):
```
--- RED run:
E           AssertionError: episode 2's outage was credited: the founder was told a throttled capture reached them
E           assert 2200.0 == 1000.0
FAILED tests/test_mt5_outage_alert.py::test_a_same_cause_relapse_inside_the_rule_interval_is_never_paged_and_recovers_late
1 failed, 103 deselected in 4.79s
cmp=0
--- GREEN run:
1 passed, 103 deselected in 4.72s
```
Control for the outage-delivery tracking itself (neuter `_mark` so it never sets True; the pre-existing "this is a re-send" test goes RED):
```
--- RED run:
E       AssertionError: assert 'terminal=job...ration_min=25' == 'terminal=job...ration_min=25'
FAILED tests/test_mt5_outage_alert.py::test_a_re_sent_recovered_notice_says_the_first_one_reached_no_channel
1 failed, 1 passed, 102 deselected in 4.75s
cmp=0
--- GREEN run:
2 passed, 102 deselected in 4.70s
```

## Verification totals (after the last fix)

- The phase's ten test files (`test_ops_alert`, `test_mt5_outage_alert`, `test_ops_alert_open`, `test_mt5_validation_liveness`, `test_mt5_session_monitor`, `test_mt5_relaunch_debt_alert`, `test_sentry_init`, `test_alert_path_handlers_log_at_error`, `test_prober_cadence_alert`, `test_mt5_relogin`): **699 passed**.
- Every test file that mentions `ops_alert` (`grep -rla "ops_alert" tests`, nine files including `test_mt5_derive_branch.py` and `test_readmit_ceiling_alert.py`): **406 passed**.
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: **Success: no issues found in 148 source files**.

## Notes for the orchestrator

- The new `real_sentry` fixture calls `sentry_sdk.init` and restores the global scope's client to `None` on teardown; it ran in the same process as the rest of the phase's files with no leakage.
- `_process_started_at` is a mutable module global (`-inf` after `_reset_ops_alert_for_tests`). A test that calls the real `ops_alert.page` WITHOUT that reset, on a young process, would see an uncredited capture; none of the nine `ops_alert` files does.
- The CONTEXT decision for the margin, the fresh-process rule and the WR-02 limit is recorded in `245-CONTEXT.md` under "Round 1 review decisions".

## Round 2

**Source review:** `245-REVIEW.md`, "## Round 2" (CR-R2-01 with the reviewer's fix (a)), the round-2 silent-failure-hunter findings, and "## Orchestrator triage for fixer round 2". The orchestrator reversed its SFH-M4 ruling. LOW items (IN-R2-01, IN-R2-02) and SFH-R2-M3 beyond its shared root with CR-R2-01 are not fixed. Phase 246's symbols are untouched.
**Where verification ran:** the same isolated harness worktree, reset onto `gsd/phase-245-alertpage` (tip `21a3deff6`), the primary checkout's Python 3.12 venv, cwd = the worktree's `analytics-service/`. Reproducible from the worktree branch.

### CR-R2-01 (and SFH-R2-M3, same root): the fresh-process stand-in is reverted

**Status:** fixed: requires human verification (reverses round 1's SFH-M4 and restores IN-04 as an accepted limit)
**Files modified:** `analytics-service/services/ops_alert.py`, `analytics-service/tests/test_ops_alert.py`, `analytics-service/tests/test_mt5_outage_alert.py`
**Commit:** e334aec15
**Applied fix:** reviewer's fix (a). `page` now uses `inside_rule_interval = credited_at is not None and now - credited_at < SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S`. `_process_started_at`, its comment block, its reset line, the fresh-process wording in the `SENTRY_RULE_ACTION_INTERVAL_S` comment, the in-interval ERROR text and the KNOWN LIMIT paragraph are gone. IN-04 is restored as a documented ACCEPTED LIMIT (in the `SENTRY_RULE_ACTION_INTERVAL_S` comment and the module docstring). The SFH-M1 margin stays. The two `test_a_fresh_process_*` tests in `test_ops_alert.py` are deleted. New test `test_a_fresh_process_with_an_open_record_recovers_once_and_closes_on_the_first_healthy_reading` (real `ops_alert.page`, email 502, empty credit map, fake monotonic clock at 1000 s, a durable record seeded open by the "previous process"): one healthy reading sends exactly ONE recovered capture and closes the record, and a later reading adds no capture.

PROOF-01 (neuter: `inside_rule_interval` made true when there is no stamp, which is the stand-in's effect on a fresh process):
```
--- RED run:
E           AssertionError: the record stayed open past the reading
E           assert {'mt5_jobs_terminal': OpenPage(source='mt5_jobs_terminal', cause='ipc_fault', ...)} == {}
cmp=0
--- GREEN run:
1 passed, 104 deselected in 5.12s
```
(The RED arm is the first failing assertion; with the stand-in in place the record only closes about 3900 s later.)

### SFH-R2-M1: "reached no channel" stated an inference as a fact

**Status:** fixed
**Files modified:** `analytics-service/services/mt5_outage_alert.py`, `analytics-service/services/ops_alert.py` (docstring wording only), `analytics-service/tests/test_mt5_outage_alert.py`
**Commit:** acece494d
**Applied fix:** `_REASON_OUTAGE_UNDELIVERED` now reads "after no channel confirmed the outage page for this incident and none confirmed its recovered notice either, so this may be the first notice of the incident that arrived rather than a re-send". The two existing assertions (the stub test and the real-channel relapse test) assert the new wording and, in the stub test, that "reached no channel" no longer appears.

PROOF-01 (neuter: the old sentence restored):
```
--- RED run:
E           AssertionError: assert 'no channel confirmed the outage page for this incident' in 'terminal=jobs recovered: the first MEASURED authorized reading (kind=already_authorized) after the outage page for th...the first notice of the incident that can have arrived, not a re-send, since=2026-10-13T12:00:00+00:00 duration_min=25'
FAILED tests/test_mt5_outage_alert.py::test_a_recovered_notice_for_an_undelivered_outage_does_not_claim_to_be_a_re_send
FAILED tests/test_mt5_outage_alert.py::test_a_same_cause_relapse_inside_the_rule_interval_is_never_paged_and_recovers_late
2 failed, 103 deselected in 4.97s
cmp=0
--- GREEN run:
2 passed, 103 deselected in 4.75s
```

### SFH-R2-M2: the relaunch-debt path never tracked outage delivery

**Status:** fixed
**Files modified:** `analytics-service/services/mt5_outage_alert.py`, `analytics-service/tests/test_mt5_outage_alert.py`
**Commit:** 6c8f20935
**Applied fix:** `_DebtRun` gains `outage_delivered`. `note_relaunch_debt_lease_busy` keeps the page's outcome and marks the debt state through `_note_outage_delivery`, which now takes the run object (`_Run` or `_DebtRun`) instead of a role, so there is one marking path and no new abstraction. `note_relaunch_debt_settled` reads it under the lock, resets it with the rest of the debt state, and passes it to `_send_recovered`. New test `test_a_relaunch_debt_recovered_notice_for_an_undelivered_outage_does_not_claim_to_be_a_re_send`; the existing debt re-send test gains a control assertion that a delivered outage still says "this is a re-send".

PROOF-01, neuter A (the settle stops passing `outage_delivered`):
```
--- RED run:
E       AssertionError: assert 'no channel confirmed the outage page for this incident' in 'terminal=jobs relaunch debt recovered: ... after the recovered notice for this page reached no channel, so this is a re-send, since=... duration_min=0'
FAILED tests/test_mt5_outage_alert.py::test_a_relaunch_debt_recovered_notice_for_an_undelivered_outage_does_not_claim_to_be_a_re_send
1 failed, 1 passed, 104 deselected in 4.79s
cmp=0
```
PROOF-01, neuter B (the outage outcome is never recorded on the debt state; the control goes RED):
```
--- RED run:
E       AssertionError: terminal=jobs relaunch debt recovered: ... after no channel confirmed the outage page for this incident and none confirmed its recovered notice either, so this may be the first notice of the incident that arrived rather than a re-send, ...
FAILED tests/test_mt5_outage_alert.py::test_a_relaunch_debt_recovered_notice_that_reached_no_channel_is_sent_again
1 failed, 1 passed, 104 deselected in 4.77s
cmp=0
--- GREEN run (both files restored, cmp=0 against the byte backups):
106 passed in 7.79s (the whole file)
```

### Round 2 verification totals (after the last fix)

- The phase's ten test files: **699 passed** (round 1: 699; two tests deleted, two added).
- Every test file that mentions `ops_alert` (`grep -rla "ops_alert" tests`, `.py` files plus `conftest.py`): **406 passed**.
- `tests/test_main_worker.py`: **103 passed**.
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: **Success: no issues found in 148 source files**.
- The CI-shaped full suite (`pytest -n auto --dist loadgroup`) was NOT run.
- `245-CONTEXT.md`: the round-1 SFH-M4 sentence is replaced by a dated REVERSED line (2026-11-28), and the WR-02 wording is updated to the softened text.

---

_Fixed: 2026-11-28_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
