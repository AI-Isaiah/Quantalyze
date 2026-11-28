---
phase: 245-alertpage-an-mt5-outage-pages-once-recovers-once-and-closes
verified: 2026-11-28T16:00:00Z
status: passed
score: 5/5 must-haves verified (SC 1-4 in code; SC 5 PROOF-01 records plus the dated PROD drill reading of 2026-11-28, plan 04, founder-confirmed arrival)
verified_at_sha: 4842e3d9b5874cee07bf0fad2d9821aaab8253b7
drift_subjects:
  - analytics-service/services/ops_alert.py
  - analytics-service/services/mt5_outage_alert.py
  - analytics-service/services/mt5_relogin.py
  - analytics-service/services/ops_alert_open.py
  - analytics-service/services/mt5_validation_liveness.py
  - analytics-service/services/mt5_session_monitor.py
  - analytics-service/sentry_init.py
  - analytics-service/tests/test_mt5_outage_alert.py
  - analytics-service/tests/test_ops_alert.py
  - analytics-service/tests/test_mt5_relaunch_debt_alert.py
  - analytics-service/tests/test_mt5_validation_liveness.py
  - analytics-service/tests/test_alert_path_handlers_log_at_error.py
  - analytics-service/tests/test_sentry_init.py
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "Plan 245-04: run the PROD drill (one `drill`-source page through the real path), after the ship, marker query first"
    expected: "The page is credited (Sentry event id, outside the rule interval), the founder confirms it ARRIVED (Sentry notification and/or email), and the dated reading is recorded in 245-04-SUMMARY.md"
    why_human: "Real delivery is PROD-only (ROADMAP SC 5); arrival is seen in the founder's Sentry/email. No code can prove a human was notified."
  - test: "During the drill, read the live Railway environment name and the live Sentry rule 'Ops alert: outage (164.6.8)' frequency"
    expected: "Environment is named `production` (the startup ERROR for an unset DSN keys on it, RESEARCH A1) and the rule frequency still equals SENTRY_RULE_ACTION_INTERVAL_S (3600 s)"
    why_human: "Both are external, live configuration that the code only models; the interval constant was read through the Sentry MCP on 2026-11-28 by research and cannot be re-read from the codebase."
---

# Phase 245: ALERTPAGE Verification Report

**Phase Goal:** The Python paging path follows an episode lifecycle: open once, recover once, close once, and every paging failure is loud (ALRT-01..04).
**Verified:** 2026-11-28
**Status:** human_needed (code goal achieved; the dated PROD drill reading of plan 04 is outstanding by design)
**Re-verification:** No, initial verification
**Verified at:** HEAD `4842e3d9b5874cee07bf0fad2d9821aaab8253b7` (branch `gsd/phase-245-alertpage`, phase base `a407333d4`)

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC1 / ALRT-01: an episode produces one open, one recovered, one close: relapse inside the hour, a second healthy reading in the held wait (no duplicate RECOVERED, no false "restarted"), relaunch debt paid outside the heal tick's check | VERIFIED | `mt5_outage_alert._RECOVERED_IN_FLIGHT` (added after `page` returns, released in `_finish_recovered` finally, a task done-callback and the not-scheduled finally); `_durable_recovery_request` returns None for an in-flight source. `note_relaunch_debt_state(debt_owed=...)` is level-triggered (`_DEBT.debt_paged and not debt_owed`) and `mt5_relogin.heal_mt5_terminal_session` calls it at the top of every tick. Relapse pinned over the real open-page functions (rows opened/closed per episode). Neutered in a scratch copy: dropping the in-flight condition gives `AssertionError: paged 2 times, expected 1`; passing `debt_owed=True` gives `AssertionError: recovered pages: 0, expected 1`. |
| 2 | SC2 / ALRT-02: a capture with no event id, or inside the rule's action interval, is not credited, and the path signals that | VERIFIED | `ops_alert.page`: `_sentry_credited_at` per `(source, cause, event)` fingerprint; credited only past `SENTRY_RULE_ACTION_INTERVAL_S` (3600) + `_SENTRY_CREDIT_MARGIN_S` (120); `no_event_id` / `inside_rule_interval` reasons logged at ERROR after the capture's `new_scope()` exits (WR-01); a not-credited page releases the window when the email fails. `sentry_init.init_sentry` logs one ERROR for an unset DSN in production. Neutered: `inside_rule_interval` forced False gives `AssertionError: credited, expected not credited`; the no-event-id arm forced off fails `test_ops_alert.py` and `test_mt5_outage_alert.py` (`assert 1 == 2`). |
| 3 | SC3 / ALRT-03: a Sentry-credited recovery closes the open page within the probe tick's time budget | VERIFIED (see Info 1) | `PROBE_TICK_BOUND_S` = lease wait 2.0 + xlease min attempt 0.5 + thread bound 40.0 + lease release RPC 15.0 + `_PROBE_TRACKER_OPEN_PAGE_CALLS` (2) x `_OPEN_PAGE_TIMEOUT_S` (5.0) = 67.5 s. `test_the_probe_bound_covers_every_open_page_call_a_credited_post_restart_recovery_makes` measures the open-page call count on a real post-restart recovery (store read/close/record counters) and rebuilds the sum from the named bounds. Neutered: dropping `_MT5_XLEASE_RPC_TIMEOUT_S` gives `PROBE_TICK_BOUND_S=52.5 is below the sum of the bounds on the probe's path (67.5)`. |
| 4 | SC4 / ALRT-04: every failure on the paging path, including a failed open-record write and the path's own handlers, logs at ERROR or as a Sentry event, never WARNING | VERIFIED | Remaining `logger.warning` in the five owned files sit only in Phase 246's scrub-reader arms (`_scrub_restart_recovery`, `read_unscrubbed_validation_terminal`, the monitor's reader-bound arm, all allowlisted by symbol with a Phase 246 pointer) or in `mt5_relogin` heal internals outside the pinned symbols. `record_open_page`, `close_open_page`, the tracker, wrappers, probe, monitor tick and IN-06 fallbacks are ERROR. The monitor's probe-bound arm now feeds a `tick_deadline` reading, so a terminal that always overruns pages at the threshold. `test_alert_path_handlers_log_at_error.py` is an AST pin (rules R1-R5, 8 mutants, 6 controls). Neutered: `record_open_page` back to WARNING gives `R1 a WARNING-level call in a paging-path handler`; the monitor feed disabled gives `paged 0 times at the threshold, expected 1`. |
| 5 | SC5 / PROOF-01: each gate goes RED on a neutered copy with its named arm first, restored from a byte backup (`cp`, `cmp`), GREEN, recorded verbatim in the plan SUMMARY | VERIFIED (record + re-neuter) | 245-01 SUMMARY records N1-N6b, 245-02 N1-N7, 245-03 has six `cmp=0` records, each with the verbatim RED line. I re-neutered one gate per requirement (six neuters above, plus the no-event-id arm) in a scratch copy; all went RED on the named arm and every restore ended `cmp=0`. The worktree was never edited (`git status` clean). |
| 5b | SC5 second half: "Real delivery is PROD-only and gets a dated drill reading" | HUMAN NEEDED | Plan 245-04 is deliberately run after the ship, human-gated, with no SUMMARY yet. Treated as a human item, not a code gap. |

**Score:** 5/5 code truths verified; 0 behavior-unverified (every state-transition and ordering truth has a test that fails when neutered). The drill reading is the one open item.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `services/mt5_outage_alert.py` | in-flight guard, level-triggered debt settle, outage-delivered tracking | VERIFIED | substantive, wired from `mt5_relogin` and `mt5_session_monitor` |
| `services/ops_alert.py` | credit map, margin, not-credited ERROR lines, IN-06 fallbacks at ERROR | VERIFIED | `_admit_through_window` untouched |
| `services/mt5_validation_liveness.py` | `PROBE_TICK_BOUND_S` sum, probe handlers at ERROR | VERIFIED | scrub reader untouched |
| `services/mt5_session_monitor.py` | probe-bound arm feeds `tick_deadline` | VERIFIED | |
| `services/ops_alert_open.py`, `services/mt5_relogin.py` | handlers at ERROR | VERIFIED | |
| `sentry_init.py` | unset DSN in production logs one ERROR | VERIFIED | 3 tests |
| `tests/test_alert_path_handlers_log_at_error.py` | AST pin with mutants and by-symbol allowlist | VERIFIED | bites (see SC4) |

### Key Link Verification

| From | To | Status | Details |
|------|----|--------|---------|
| `mt5_relogin.heal_mt5_terminal_session` | `note_relaunch_debt_state` | WIRED | one awaited call after the starting line |
| `_send_recovered` | `_RECOVERED_IN_FLIGHT` / `_finish_recovered` | WIRED | add, three release sites |
| `ops_alert.page` | `_sentry_credited_at` | WIRED | only a credited capture stamps |
| `mt5_session_monitor` tick | `note_outage_reading(ROLE_VALIDATION, tick_deadline)` | WIRED | proven by neuter |
| `mt5_validation_liveness.PROBE_TICK_BOUND_S` | monitor's `wait_for` | WIRED | imported by the monitor |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| mypy strict as CI runs it | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (primary venv, cwd worktree `analytics-service/`) | `Success: no issues found in 148 source files` | PASS |
| Phase test files plus neighbours (outage alert, ops_alert, debt alert, liveness, sentry_init, AST pin, prober cadence, open-page, monitor, relogin, episodes) | `pytest ... -q -p no:cacheprovider` | `828 passed, 1 warning` | PASS |
| Full analytics suite | `pytest -n auto --dist loadgroup` | `18 failed, 17947 passed`; every failure is in `tests/test_metrics.py` / `tests/test_qstats_gate.py`, caused by the primary venv carrying quantstats 0.0.81 against the pinned 0.0.86 (`assert '0.0.81' == '0.0.86'`). Environment mismatch, not this phase (no metrics file touched) | PASS for this phase, noted |

### Probe Execution

Not applicable: Phase 245 declares no `probe-*.sh`. Step 7c SKIPPED.

### Requirements Coverage

| Requirement | Source Plan | Status | Evidence |
|-------------|-------------|--------|----------|
| ALRT-01 | 245-01 | SATISFIED | SC1 above |
| ALRT-02 | 245-02 | SATISFIED | SC2 above |
| ALRT-03 | 245-02 | SATISFIED | SC3 above |
| ALRT-04 | 245-03 | SATISFIED | SC4 above |

No orphaned requirements: REQUIREMENTS.md maps ALRT-01..04 to this phase and every ID is claimed by a plan. The traceability table rows still read `Pending` (bookkeeping for the close step, not code).

### Phase Hygiene

- **Owned TODOS entries:** all seven (`164.6.8-F3-SENTRY-HALF-NOOP`, `-F4-WR03-DEBT-PAGE-NEVER-ENDS`, `-N2-OPEN-RECORD-FAILS-AT-WARNING`, `-WR05-ALERT-PATH-HANDLERS-AT-WARNING`, `-WR-R4-01-SENTRY-CREDIT-INSIDE-RULE-INTERVAL`, `-R4-SFH-F1-DUPLICATE-RECOVERY`, `-WR-D16-01-PROBE-BOUND-INLINE-CLOSE`) are deleted from `TODOS.md`; the diff is 79 pure deletions in four hunks with no collateral, and Phase 246's entries (F5, F6, N3, WR06) are intact. A repo-wide grep (excluding `.git`, `node_modules`, `.venv`) finds the ids only in `CHANGELOG.md` (history), `.planning/REQUIREMENTS.md` (the `covers:` lineage), research notes, the v1.20 archive and this phase's own docs. No source, test, script or workflow reads them. The ship's CHANGELOG entry must still name them (CLAUDE.md rule (b)); it does not exist yet, which is correct pre-ship.
- **Phase 246 boundary:** the only 246-owned symbols the phase touches are the allowlist keys in the AST pin test. `_admit_through_window` (line 356) is outside every `ops_alert.py` hunk; the scrub reader functions are outside every `mt5_validation_liveness.py` hunk.
- **Dependencies:** no requirements file changed, so `sentry-sdk` stays on 2.x.
- **Review state:** `245-REVIEW.md` frontmatter `status: clean` after round 3, with no open MEDIUM and above. The CR-R2-01 fix (revert of the SFH-M4 stand-in) is reflected in the code: `ops_alert` carries the accepted-limit text and no fresh-process credit stand-in.

### Anti-Patterns Found

None blocking. No `TBD`, `FIXME` or `XXX` markers in the changed source files without a reference.

### Info (not gaps)

1. **ALRT-03 pin proves the budget arithmetic and the call count, not the wall-clock close or the closed row.** The test asserts one recovered page, `calls <= 2`, and `PROBE_TICK_BOUND_S >= sum(bounds)`. It does not assert the record ends `closed`, and the bound is a cancel trigger rather than a ceiling (REVIEW IN-07, pre-existing). The close effect itself is covered by the `_finish_recovered` tests; this matches the CONTEXT decision for the close budget.
2. **`245-VALIDATION.md` still reads `status: draft`, `nyquist_compliant: false` and unchecked sign-off boxes.** Housekeeping; the per-task map's commands all exist and pass.
3. **Documented limits, accepted:** a same-fingerprint relapse across a restart inside the rule interval may be credited while Sentry throttles it (IN-04); a same-cause relapse that opens and ends inside the interval while the email is down is not paged as an outage, and its recovered notice says no channel confirmed the outage (WR-02, pinned through the real channel); a debt paid and owed again between two heal ticks reads as one episode.
4. **The 18 full-suite failures are a venv/pin mismatch** (quantstats 0.0.81 in the primary venv, 0.0.86 pinned). CI installs the pin, so they are not expected there.

### Human Verification Required

#### 1. PROD drill reading (plan 245-04, success criterion 5)

**Test:** After the ship, run plan 04: marker query first, then one `drill`-source page through the real path.
**Expected:** The page is credited, the founder confirms it arrived, and the dated reading is written to `245-04-SUMMARY.md`.
**Why human:** Real delivery is PROD-only; arrival is observed in the founder's Sentry or email.

#### 2. Live configuration the code only models

**Test:** During the drill, read the Railway environment name and the Sentry rule "Ops alert: outage (164.6.8)" frequency.
**Expected:** Environment `production`; rule frequency 60 minutes (equal to `SENTRY_RULE_ACTION_INTERVAL_S`).
**Why human:** External live configuration; the startup ERROR and the credit interval depend on it.

### Gaps Summary

No code gaps. All four ALRT requirements and SC 1-4 are implemented and pinned by tests that fail when their gate is neutered, and PROOF-01 records hold up under re-neutering. The phase remains `human_needed` solely for the plan 04 dated PROD drill reading.

---

_Verified: 2026-11-28_
_Verifier: Claude (gsd-verifier)_

## Human verification resolved (2026-11-28)

- **Plan 245-04 PROD drill:** sent 2026-11-28 19:56:39Z after the v0.133.122.0 deploy; `net._http_response` status 200; the analytics log shows the `ops_alert: source=drill` floor line with no not-credited ERROR, so the capture was credited; the founder confirmed the email arrived shortly after the send (relayed by the coordinator). See `245-04-SUMMARY.md`.
- **Live configuration:** PROD boot logs carry no unset-DSN ERROR (PROD runs with a DSN); the Sentry rule frequency (60 minutes) was read through the Sentry MCP on 2026-11-28.
- Status moved `human_needed` → `passed` on that confirmation.
