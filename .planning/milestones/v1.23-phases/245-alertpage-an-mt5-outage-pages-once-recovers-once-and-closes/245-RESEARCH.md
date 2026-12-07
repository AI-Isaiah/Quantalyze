# Phase 245: ALERTPAGE - Research

**Researched:** 2026-11-28
**Domain:** Python alert path in `analytics-service` (episode lifecycle, Sentry credit, probe tick budget, log levels). No new dependency, no migration.
**Confidence:** HIGH on code behaviour (six of seven scenarios reproduced by running tests at HEAD `7c907ea4a`); MEDIUM on the Sentry rule (could not be read live, see Assumptions Log).

**Method note (said aloud, per fail-loud).** Skipped on purpose: the graphify step (no graph query needed, all questions are in-repo symbols) and the `research-plan` seam / provider cache (nothing external to fetch beyond two Sentry doc pages and one SDK introspection). The Sentry MCP tools could NOT be loaded in this session (`ToolSearch` does not exist here and no `mcp__plugin_sentry_*` tool was surfaced), so question 2 (live rule read) is unanswered live. Six temporary repro tests were written into `analytics-service/tests/`, run, and deleted; `git status` is clean apart from this file.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
- [Sentry credit] Q: "How is a Sentry capture inside the rule's action interval kept from being credited (ALRT-02)?" → Selected: "A per-fingerprint last-credited timestamp in ops_alert.py; a capture of the same (source, cause, event) fingerprint inside the action interval is not credited, so the email outcome alone decides delivery. The interval is one named constant whose comment cites the live Sentry rule 'Ops alert: outage (164.6.8)'; the researcher confirms the rule's actual interval (the TODOS entry says 60 minutes) via the Sentry MCP read-only."
- [Sentry credit] Q: "What does 'the alert path signals that' mean for a capture with no event id or one inside the interval?" → Selected: "An ERROR log line naming source/cause/event and the reason (no event id, or inside the rule interval), and the non-credit feeds the existing window decision (release on no channel). Plus one ERROR at service startup when SENTRY_DSN is unset in production (F3 fix text)."
- [Episodes] Q: "How does relaunch debt paid outside the heal tick's check still close the debt page (F4/WR03)?" → Selected: "Level-triggered: decide the settled notice from `_DEBT.debt_paged and not mt5_relaunch_debt(terminal_key)` at the top of every heal tick (the TODOS fix's first option), not by hooking every clear_mt5_relaunch_debt caller; a debt page's next episode never carries the previous episode's since or tick count."
- [Episodes] Q: "How is a duplicate RECOVERED with false 'restarted' wording prevented (R4-SFH-F1)?" → Selected: "An in-flight set of sources: added when the held recovered-delivery task starts, removed in its finally; `_durable_recovery_request` returns None while the source is in it."
- [Close budget] Q: "How does a Sentry-credited recovery close within the probe tick's budget (ALRT-03, WR-D16-01)?" → Selected: "Budget the tick for the two open-page calls a post-restart recovery makes (read then close): `PROBE_TICK_BOUND_S` covers `2 * _OPEN_PAGE_TIMEOUT_S`, its comment is corrected, and the pinning test's threshold moves with it; the planner may instead pick the held-task option if research shows the budget cannot hold, and must say why."
- [Loud failures] Q: "Which handlers move to ERROR (ALRT-04)?" → Selected: "Every except arm on the paging path in the five files (tracker, debt, probe handlers, record_open_page failure for a page that went out, ops_alert's own handlers) logs at ERROR or captures a Sentry event; none at WARNING. A probe's outer TimeoutError is fed to note_outage_reading as a tick_deadline reading so a terminal that always hangs that way reaches the threshold and pages (WR05 fix text). A recovered page's own floor log line (a recovery is not an error) stays at its level; it is not a failure."
- [Proof] Q: "How are the gates proven?" → Selected: "pytest on a fake clock across several ticks per ALRT-01 case; PROOF-01 neuter→RED with the named arm first (e.g. 'paged 2 times, expected 1') → restore by cp from a byte backup, cmp → GREEN, recorded verbatim in each plan SUMMARY. mypy strict and the analytics pre-push check run in every analytics plan."
- Scope and ROADMAP constraints: files `ops_alert.py`, `mt5_outage_alert.py`, `mt5_relogin.py`, `ops_alert_open.py`, `mt5_validation_liveness.py` (and `mt5_session_monitor.py` only where WR05's probe-handler fix lands). Closes and deletes in the ship PR the TODOS entries `164.6.8-F3-SENTRY-HALF-NOOP`, `164.6.8-F4-WR03-DEBT-PAGE-NEVER-ENDS`, `164.6.8-N2-OPEN-RECORD-FAILS-AT-WARNING`, `164.6.8-WR05-ALERT-PATH-HANDLERS-AT-WARNING`, `164.6.8-WR-R4-01-SENTRY-CREDIT-INSIDE-RULE-INTERVAL`, `164.6.8-R4-SFH-F1-DUPLICATE-RECOVERY`, `164.6.8-WR-D16-01-PROBE-BOUND-INLINE-CLOSE`. "`sentry-sdk` stays on 2.x, because 3.0 removes a hook the redaction depends on." No dependency changes. No migration expected.

### Claude's Discretion
- Plan split by topic (episodes / Sentry credit + close budget / loud failures), write scopes listed by symbol.
- How the ROADMAP's "Real delivery is PROD-only and gets a dated drill reading" is met: the researcher finds the existing drill path (the `drill` source, `routers/cron.py`) and says whether an agent can run it without reading Railway variables. If it needs the founder, it becomes a human-gated plan item, not a blocker for the code plans.

### Deferred Ideas (OUT OF SCOPE)
None. Phase 246 ALERTREADERS owns: `_admit_through_window` in `ops_alert.py`, the scrub reader in `mt5_validation_liveness.py` (F6/N3), `ops_staleness_check` delivery (F5), cron_sync per-key paging (WR06), match-engine cron signal.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| ALRT-01 | One open, one recovered, one close per episode, incl. relapse inside the hour; no duplicate RECOVERED / false "restarted" during the held wait; debt paid outside the heal tick's check still closes the page. Fake-clock tests across several ticks. | F4 and F1 both reproduced at HEAD (Repro A, B below). Fix points and test harnesses named in "Per-entry findings". Relapse-inside-the-hour is already GREEN for the page count; the new pin is the per-episode open/close row count over the real `ops_alert_open` + `_FakeCronRuns`. |
| ALRT-02 | Credit Sentry only when a notification can go out; no event id or inside the rule's action interval is not credited and the path signals it. | R4-01 reproduced (Repro C); F3 partly reproduced (Repro D). Design, constant, retry-consequence analysis, scope question on `recovered`, below. |
| ALRT-03 | A Sentry-credited recovery closes within the probe tick's budget. | Arithmetic on `PROBE_TICK_BOUND_S`; Phase 230's lease release RPC is an unbudgeted 15 s term. Budget fix is sound (no outer interval constraint). |
| ALRT-04 | Every paging-path failure at ERROR or a Sentry event, never WARNING. | Arm-by-arm classification table below; N2 and WR05 reproduced (Repro E, F). Sentry default `event_level` verified ERROR. |
</phase_requirements>

## Summary

All seven owned TODOS entries describe real code at HEAD except one sentence of F3. Reproduced by executing temporary tests (output pasted below): F4 (debt page never settles when the debt is paid outside the tick's check), R4-SFH-F1 (second healthy reading while the held task is in flight sends a second RECOVERED whose detail says "restarted"), WR-R4-01 (a relapse inside the interval is credited to Sentry although the rule would not notify; with the email failing nothing logs "no channel"), N2 (open-record failure is a WARNING), WR05 (the monitor's probe-bound arm is a WARNING and feeds no reading). F3's "a 502 on the email then loses the page with nothing at ERROR" is NOT reproducible: `ops_alert._settle_window` already logs ERROR "no channel delivered the page" (pinned by `tests/test_ops_alert.py` `test_a_page_that_reached_no_channel_does_not_spend_the_window`). What remains of F3 is the one-hop case (no event id, email 2xx: nothing says the page went out on one channel) and the startup check. WR-D16-01 is true by construction (a sum of ceilings that omits the second inline open-page call) and is cheap to fix; but Phase 230 (#1358) added a second unbudgeted term to that same sum (see Pitfall 5), so `2 * _OPEN_PAGE_TIMEOUT_S` alone does not make the sum honest.

Three things change what the planner builds and are surfaced in the handback: (1) ALRT-02's scope (CONTEXT says any `(source, cause, event)` fingerprint, the TODOS/REQUIREMENTS text says "an outage"); applying it to `recovered` is semantically right but pushes `_send_recovered` into its held-task branch with the DSN set, which makes R4-SFH-F1 reachable in the normal configuration, so the F1 fix must land before or with it; (2) under D-15 (PROD email is unconfigured, route answers 502) "the email outcome alone decides delivery" means "never delivered inside the interval", so every non-credited relapse page releases the window and retries on every qualifying reading until the interval passes, each retry logging several ERROR lines that become Sentry events; (3) the live Sentry rule could not be read.

**Primary recommendation:** Three serial plans, write scopes by symbol: 01 episodes (F4 level-triggered settle, F1 in-flight set released by a task done-callback), 02 Sentry credit (per-fingerprint credit map in `ops_alert.page`, startup ERROR in `sentry_init.init_sentry`) plus the probe budget (`PROBE_TICK_BOUND_S` = lease wait + thread bound + lease-release RPC bound + `2 * _OPEN_PAGE_TIMEOUT_S`), 03 loud failures (arm sweep, monitor feeds the outer probe timeout as a `tick_deadline` reading, one AST pin over the handlers).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Episode lifecycle (open/recovered/close, in-flight guard, debt settle) | API / Backend (analytics-service, in-process tracker) | Database (`cron_runs` `ops_alert_open` rows) | State is process-local by design; the durable row is the restart memory. |
| Sentry credit decision | API / Backend (`ops_alert.page`) | External (Sentry rule throttle) | The rule lives in Sentry; the service can only model it with one constant. |
| Probe tick time budget | API / Backend (`mt5_validation_liveness`, `mt5_session_monitor`) | Database (lease RPCs, open-page calls) | Budget is a sum of bounds of awaited calls. |
| Paging-failure visibility | API / Backend (logging) | Observability (Sentry `LoggingIntegration`, event_level ERROR) | An ERROR log is a Sentry event; a WARNING reaches no rule. |
| Dated drill reading | Database (PROD `net.http_post` from SQL) | Founder (arrival check) | Needs the Vault key inside SQL and a human to confirm the notification arrived. |

## Standard Stack

No installs. Everything is in-repo.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| sentry-sdk | `sentry-sdk[fastapi]==2.73.0` (requirements.in:67; pinned) | `capture_message` credit, `LoggingIntegration` | Locked by ROADMAP: stays 2.x. [VERIFIED: analytics-service/requirements.in:67 `sentry-sdk[fastapi]==2.73.0`] |
| pytest + pytest-asyncio (`asyncio_mode = auto`) | repo-pinned | Fake-clock tests | [VERIFIED: analytics-service/pytest.ini `asyncio_mode = auto`] |
| mypy strict | repo-pinned | CI type gate | [VERIFIED: ci.yml python job, command in Validation Architecture] |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Budget `PROBE_TICK_BOUND_S` | Always close from a held task (D16 option b) | Budget is sound (no outer interval constraint, see Pitfall 5) and smaller; held-task changes the inline contract that `_send_recovered`'s tests pin. Keep the budget option. |
| Per-fingerprint credit map | Retry the email on a relapse regardless of credit (R4-01 option b) | Decided against by CONTEXT; the map also covers the F3 signal. |

**Installation:** none.

## Package Legitimacy Audit

No external packages are installed or added by this phase. Audit not applicable. Packages removed (SLOP): none. Packages flagged (SUS): none.

## Architecture Patterns

### System Architecture Diagram

```
heal tick (mt5_relogin.heal_mt5_terminal_session) --reading--> record_mt5_session_reading
                                                                   |
validation probe (mt5_validation_liveness.probe_validation_terminal) --reading--+
   ^ wrapped by monitor wait_for(PROBE_TICK_BOUND_S)  [ALRT-03, WR05]           |
   |  on outer TimeoutError: feed tick_deadline reading (NEW)                   v
                                                        mt5_outage_alert.note_outage_reading (never raises)
                                                           |  _advance_run (lock) -> request | None
                                                           |  healthy + no run -> _durable_recovery_request
                                                           |       (skips while source in _RECOVERED_IN_FLIGHT NEW) [F1]
                                                           v
   debt: heal busy-with-debt -> note_relaunch_debt_lease_busy     _send_request
         top of EVERY tick: debt_paged and not debt owed -> settle (NEW) [F4]
                                                           |
                       outage -> ops_alert.page ----------+--- recovered -> _send_recovered
                                   |                                          |
                                   |  _admit_through_window (246 owns)        | page() future done?
                                   |  capture_message -> event_id             |   yes: _finish_recovered inline
                                   |  credit = event_id is not None           |   no : held task (_finish_recovered)
                                   |         AND not inside rule interval NEW |        -> await_delivery -> close_open_page
                                   |  not credited -> ERROR + (email decides) |
                                   v                                          v
                        email POST (held task) -> _settle_window         ops_alert_open.record/read/close (5 s each)
                           release window when no channel
```

### Recommended write scopes by symbol (the three plans)

| Plan | Symbols it owns | Files |
|------|-----------------|-------|
| 01 episodes (ALRT-01) | `mt5_outage_alert`: new in-flight set, `_send_recovered`, `_finish_recovered` (finally), `_durable_recovery_request` (guard only), new level-triggered debt entry; `mt5_relogin.heal_mt5_terminal_session` (one call after `debt_owed_at_start = mt5_relaunch_debt(terminal_key)`) | `mt5_outage_alert.py`, `mt5_relogin.py`, tests `test_mt5_outage_alert.py`, `test_mt5_relaunch_debt_alert.py` |
| 02 credit + budget (ALRT-02, ALRT-03) | `ops_alert.page` (Sentry block + docstring), new module constant and credit dict, `_reset_ops_alert_for_tests`, `_settle_window` log wording; `sentry_init.init_sentry` (no-DSN branch, add a logger); `mt5_validation_liveness.PROBE_TICK_BOUND_S` + its comment + module docstring CADENCE paragraph | `ops_alert.py`, `sentry_init.py`, `mt5_validation_liveness.py`, tests `test_ops_alert.py`, `test_sentry_init.py`, `test_mt5_validation_liveness.py` |
| 03 loud failures (ALRT-04) | the arm sweep (table below), `mt5_session_monitor.run_mt5_session_monitor_tick` probe-bound `except asyncio.TimeoutError` arm, new AST pin test | `ops_alert_open.py`, `mt5_outage_alert.py` (handler arms), `mt5_relogin.py` (`_stash_for_outage_alert`, `_page_for_outage_alert`), `mt5_validation_liveness.py` (probe handlers only), `mt5_session_monitor.py`, new test file |

Ordering: 01 before 02 (the F1 guard must exist before `recovered` can take the held-task branch with the DSN set, see Pitfall 3). 03 last because its pin covers arms 01 and 02 touched, and 01/03 both edit `_durable_recovery_request` and `_finish_recovered` (arm at the `read_open_page` except and at the close `except`). Different files in 02 and 03 can overlap with 246 only through `ops_alert.py` and `mt5_validation_liveness.py`, listed by symbol above.

### Pattern: never-raises alert path (existing, must be preserved)
**What:** each public coroutine is exactly one `try` whose handler body is one nested `try` with an argument-free `except BaseException` fallback, no `await` inside it. Checked by the shared predicate `_heal_guard_defects` (`tests/test_mt5_relogin.py`), used by `test_each_tracker_entry_point_satisfies_the_shared_never_raises_predicate` (`_TRACKER_ENTRY_POINTS` = `note_outage_reading`, `note_wedge_evidence`, `note_recycle_file_versions`) and the liveness `_GUARDED` tuple. A level change inside these handlers is safe. A new public tracker entry point (the F4 level-triggered one) must be added to `_TRACKER_ENTRY_POINTS`.

### Anti-Patterns to Avoid
- **Discarding the in-flight marker only in `finally` of the held task.** A task cancelled before its first step never runs its body, so the entry leaks and blocks that source's recovery until restart. Use `task.add_done_callback(...)` too (Pitfall 1).
- **An unconditional per-tick call to `note_relaunch_debt_settled`.** Its `not paged` branch reads the durable record (`_durable_recovery_request`); gate on `_DEBT.debt_paged` first.
- **Hooking `clear_mt5_relaunch_debt` callers.** Three sites in `mt5_relogin.py` (`scrub_and_relaunch_as_house`, `_settle_relaunch_debt`, `_boot_accountless_relaunch`); CONTEXT chose level-triggered.
- **Restating a number beside a derivation.** Cite constants by symbol (house rule in CLAUDE.md); tests recompute.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Fake clock for the window | A new clock abstraction | `monkeypatch.setattr(ops_alert, "time", FakeClock)` (`FakeClock.monotonic`, `tests/test_ops_alert.py`) and `monkeypatch.setattr(mt5_outage_alert, "_utcnow", _Clock())` (`tests/test_mt5_outage_alert.py`) | Both seams exist and are the house idiom. |
| Never-raises structure check | A second AST predicate | `_heal_guard_defects` from `tests/test_mt5_relogin.py` | "WIDEN the predicate, never COPY it" (its own docstring). |
| Real open-page store under test | A new fake | `_FakeCronRuns` + `_REAL_OPEN_PAGE_FUNCTIONS` in `tests/test_mt5_outage_alert.py`; the autouse `ops_alert_open_store` in `tests/conftest.py` for call counting | Counts opens/closes per episode. |
| Held-wait control | Real sleeps | `_unsettled_page(monkeypatch)` in `tests/test_mt5_outage_alert.py` (a never-settling delivery future) | Drives F1 with no timing. |
| Heal tick with a debt | New harness | `_busy_lease`, `_owe_relaunch_debt`, `_install_client`, `_set_full_env` (`tests/test_mt5_relaunch_debt_alert.py`, `tests/test_mt5_relogin.py`) | Existing and fast (21 tests in 4.6 s). |
| Arm-level pin | grep in a test | `ast.walk` over `ExceptHandler` nodes with a mutant calibration case | A pin that is never run against a mutant is indistinguishable from one that returns empty (same argument the repo's predicate tests make). |

## Per-entry findings (question 1)

Legend: **R** = reproduced by running a temporary test at HEAD (output pasted in "Repro evidence"); **C** = confirmed by code reading only.

### 164.6.8-F3-SENTRY-HALF-NOOP (ALRT-02) - partly stale
- Minimal fix point: `ops_alert.page`, inside `with sentry_sdk.new_scope() as scope:` where `sentry_ok = event_id is not None`; startup: `sentry_init.init_sentry` no-DSN branch.
- **R (Repro D):** `capture_message` returns None and the email answers 2xx: only the floor ERROR line `ops_alert: source=... event=outage ...` is logged. Nothing says Sentry took no part, so the page went out on one hop silently. Still true.
- **C, not reproducible:** "A 502 on the email then loses the page with nothing at ERROR." `_settle_window` logs `logger.error("ops_alert: no channel delivered the page ...")` and releases the window. [VERIFIED: analytics-service/services/ops_alert.py `_settle_window`: `logger.error(\n "ops_alert: no channel delivered the page (the founder email failed " "and Sentry returned no event id); the window is "`]. Pinned by `tests/test_ops_alert.py` `test_a_page_that_reached_no_channel_does_not_spend_the_window` (asserts `"no channel delivered" ... r.levelname == "ERROR"`). That message names "Sentry returned no event id", so plan 02 must reword it to also cover "inside the rule interval" and update the three tests that match its text (`test_ops_alert.py` lines ~373, ~935 and the sums at ~815/935).
- Startup check: there is no existing production predicate; the only environment resolver is `sentry_init._resolve_environment()` (`os.getenv("VERCEL_ENV") or os.getenv("RAILWAY_ENVIRONMENT_NAME") or "development"`). See Question 4/Startup below.

### 164.6.8-F4-WR03-DEBT-PAGE-NEVER-ENDS (ALRT-01) - R
- Code: `mt5_relogin.heal_mt5_terminal_session` reads `debt_owed_at_start = mt5_relaunch_debt(terminal_key)` once, and the only caller of `note_relaunch_debt_settled` is `if debt_owed_at_start and not mt5_relaunch_debt(terminal_key): await _page_for_outage_alert(note_relaunch_debt_settled)` after `record_mt5_heal_outcome`. A debt cleared by `scrub_and_relaunch_as_house`, `_boot_accountless_relaunch`, or by `_settle_relaunch_debt` in a heal that the monitor's `wait_for` cancels (or that returns early on the `budget_abandoned` / lease-unavailable / busy paths, all `return` before the settle check) leaves `_DEBT.debt_paged == True` forever. Every later tick starts with `debt_owed_at_start == False`.
- Minimal fix point: one call right after `debt_owed_at_start = mt5_relaunch_debt(terminal_key)`, guarded by `_DEBT.debt_paged and not debt_owed_at_start` (expose it as a new `mt5_outage_alert` coroutine, e.g. `note_relaunch_debt_state(debt_owed=...)`, never-raises shape, added to `_TRACKER_ENTRY_POINTS`). Keep the existing after-outcome call: it settles in the SAME tick the debt is paid instead of one poll interval later. `note_relaunch_debt_settled` already clears `since`/`busy_ticks`/`debt_paged`/`recorded` first, so the next episode starts clean; the test must assert the next episode's page carries its own `since` and `busy_ticks=1`.
- Limit to state in the plan: level-triggered sampling cannot see a debt that is paid and re-owed between two ticks (treated as the same episode).

### 164.6.8-N2-OPEN-RECORD-FAILS-AT-WARNING (ALRT-04) - R (Repro E)
- `ops_alert_open.record_open_page` handler logs `logger.warning("ops alert open-page record: the open page could not be recorded (exc_class=%s)"...)` and returns False. Callers only call it after a page went out (`_send_request` after `ops_alert.page`, `note_relaunch_debt_lease_busy` after the page, scrub reader after the page), so "failed for a page that already went out" is every call.
- Fix: ERROR in both the argument arm and the BaseException fallback arm. Keep the retry (`needs_record` / `_Run.recorded` / `_DebtRun.recorded` / `_ScrubReaderState.recorded` are untouched). Volume: one ERROR per qualifying reading per source while the sink is down (bounded by the poll cadence); the TODOS "count consecutive failures" alternative is not needed.

### 164.6.8-WR05-ALERT-PATH-HANDLERS-AT-WARNING (ALRT-04) - R (Repro F)
- `mt5_session_monitor.run_mt5_session_monitor_tick`: `except asyncio.TimeoutError:` around `probe_validation_terminal` logs WARNING `"mt5 session monitor: the validation terminal probe did not complete inside its %.1fs bound - the tick continues"` and feeds nothing (Repro F: `readings fed: []`).
- Fix: ERROR, then `await note_outage_reading(ROLE_VALIDATION, state, kind, code, poll_interval_s=interval)` using `classify_reading(KIND_TICK_DEADLINE, None)` (the same shape the heal branch uses at the `record_mt5_session_reading(KIND_TICK_DEADLINE, ...)` call in this function). `KIND_TICK_DEADLINE` is already imported there. [VERIFIED: services/mt5_session_episodes.py:161 `KIND_TICK_DEADLINE: Final[str] = "tick_deadline"`; line 521 `_DECIDED_BLIND_KINDS: Final[frozenset[str]] = frozenset({KIND_DISABLED})`, so `tick_deadline` counts and pages at the threshold]. `tests/test_mt5_outage_alert.py` `test_every_reading_kind_is_a_valid_alert_cause_and_so_is_its_recovery` already covers the kind as a cause.
- Double-count caveat: if the bound bites after the probe already fed a reading (cancelled mid-tracker), this adds one extra not-measured reading. Harm is bounded (a fresh run of count 1 that the next healthy reading pops). State it and pin it; do not add machinery to dedupe.
- The monitor feed is nested inside the tick's outer `try`, awaiting a never-raising tracker; the tracker's own awaits are each bounded (`page` returns at once, `record_open_page` <= `_OPEN_PAGE_TIMEOUT_S`), so no extra `wait_for` is needed.

### 164.6.8-WR-R4-01-SENTRY-CREDIT-INSIDE-RULE-INTERVAL (ALRT-02) - R (Repro C)
- At HEAD a relapse of the same fingerprint after a recovery is admitted (recovery drops the outage window entries), `capture_message` returns an id, `sentry_ok` credits it, the email fails, and no ERROR says the page reached nobody. Repro C ends `events == ["outage", "recovered", "outage"]` and `ERROR 'no channel' lines: []`.
- Window and rule interval are both 3600 s: [VERIFIED: ops_alert.py:96 `OPS_ALERT_WINDOW_S: Final = 3600.0`]. So for the SAME key the window already blocks a second capture inside the hour; the credit map only matters when something cleared or released the window (a recovery clearing outage entries, or `_release_window`). That is exactly the relapse case.
- Design: module constant (name it for the rule, e.g. `SENTRY_RULE_ACTION_INTERVAL_S`, comment citing the rule and the founder read-back date) + `_sentry_credited_at: dict[tuple[str,str,str], float]`. Stamp ONLY when a capture is credited, using the same `now = time.monotonic()` `page()` already computes (Sentry measures the throttle from the last time the actions ran, not from the last event: [CITED: docs.sentry.io/product/alerts/create-alerts/issue-alert-config/ "how often the Alert can run its actions for a given issue", "the actions won't run again until the throttle period has elapsed"]). Credit = `event_id is not None and not inside interval`. Still CAPTURE inside the interval (the event attaches to the issue as evidence; capture counts in existing tests stay unchanged). Clear the dict in `_reset_ops_alert_for_tests`. Process-local, so a restart forgets it, which errs toward crediting (state this limit).
- Do not put the map in `_admit_through_window` or `_release_window`: 246 edits `_admit_through_window`.

### 164.6.8-R4-SFH-F1-DUPLICATE-RECOVERY (ALRT-01) - R (Repro B)
- Repro B: outage run paged, then `_unsettled_page` (held delivery), then two healthy readings: two `ops_alert.page` calls, both `recovered`, the second built by `_durable_recovery_request` with `_RESEND_REASON.get(source, _REASON_RESTART)` = "after the analytics service restarted while a page was open".
- Precondition (narrower than the TODOS text implies): the source must be absent from `_DURABLE_CHECKED`. It is present after any earlier healthy reading or successful close in the same process (`tests/test_mt5_outage_alert.py` `test_a_recovery_task_cancelled_mid_wait_does_not_lose_the_notice` shows `_JOBS_SOURCE in mt5_outage_alert._DURABLE_CHECKED` after a boot reading). So it needs a process whose first readings were unhealthy, or a source discarded after an undelivered recovery. The heal records two readings in one tick when it runs, which supplies the "second healthy reading right after the first".
- Fix point: add the source to the in-flight set SYNCHRONOUSLY in `_send_recovered` right after `page` returns (before `create_task` or the inline `await _finish_recovered`), because a task body does not start until the next loop turn and the inline path has `await` points (`close_open_page`) a concurrent reading can interleave at. Remove it in `_finish_recovered`'s `finally` AND via `task.add_done_callback` for the held task. `_durable_recovery_request` returns None while the source is in the set (check before the `_DURABLE_CHECKED` lock block).
- Neighbouring race, document and do not fix: a relapse that re-opens within the held wait calls `record_open_page`, which keeps the still-open old row (not stale), then the held task closes it, so the second episode has no durable row. It needs a full new run (`_THRESHOLD` readings) inside <= 15 s; not reachable at tick cadence.

### 164.6.8-WR-D16-01-PROBE-BOUND-INLINE-CLOSE (ALRT-03) - C + arithmetic
- Current definition [VERIFIED: services/mt5_validation_liveness.py:130-134]: `PROBE_TICK_BOUND_S: Final[float] = (\n    _MT5_RELOGIN_LEASE_WAIT_DEFAULT_S\n    + _PROBE_THREAD_BOUND_S\n    + ops_alert_open._OPEN_PAGE_TIMEOUT_S\n)`. Terms: `_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S: Final[float] = 2.0` (mt5_relogin.py:645); `_PROBE_THREAD_BOUND_S` = `MT5_REQUEST_TIMEOUT_S + _MT5_RELOGIN_CONNECT_SLACK_S` with `MT5_REQUEST_TIMEOUT_S = float(os.getenv("MT5_REQUEST_TIMEOUT_S", "30"))` (mt5_client.py:262) and `_MT5_RELOGIN_CONNECT_SLACK_S: Final[float] = 10.0` (mt5_relogin.py:591); `_OPEN_PAGE_TIMEOUT_S: Final[float] = 5.0` (ops_alert_open.py:105). At defaults 2 + 40 + 5 = 47 s (computed, not restated in code).
- Inline calls on a credited recovery: normal (run present) = 1 call (`close_open_page`); post-restart for the validation role = 2 (`read_open_page` in `_durable_recovery_request`, then `close_open_page` in `_finish_recovered`, inline because `page` already resolved the future when Sentry credited). For the jobs role the second call is also followed by the debt-source durable read when `not debt_paged_here`, but that is the jobs heal's path, bounded by the heal's `wait_for(interval)` (floor `_MT5_SESSION_POLL_INTERVAL_FLOOR_S`), not by `PROBE_TICK_BOUND_S`.
- The comment above the constant is wrong since D-16 ("a recovered notice's wait for its outcome runs in a held task ... ONE durable open-page read ... or ONE write") and so is the module docstring's CADENCE paragraph; correct both.
- Pinning test: `tests/test_mt5_validation_liveness.py` `test_the_tick_bounds_cover_the_recovery_work_they_wrap` asserts `PROBE_TICK_BOUND_S >= _MT5_RELOGIN_LEASE_WAIT_DEFAULT_S + _PROBE_THREAD_BOUND_S + open_s` (one open call). It is a lower bound (`>=`), so widening the constant keeps the old pin green: the new pin must count the calls (see Validation Architecture) or it can never fail.

## Question 2: the live Sentry rule "Ops alert: outage (164.6.8)"

**Could not be read live.** `ToolSearch` is not available in this session and no Sentry MCP tool was surfaced; nothing was modified. What the repo records (an in-repo record, not a live read):

- Created 2026-10-13, founder "Create it, 60 min"; read back by the orchestrator: triggers "first seen, regression, or every event"; filter "tag `ops_alert_event` equals `outage`"; action "email to issue owners, falling back to active members"; **"Action interval: 60 minutes."** [CITED: .planning/milestones/v1.20-phases/164.6.8-outagealert-*/164.6.8-01-SUMMARY.md, Task 3 resolved section]. The sibling rule "MT5 terminal wedge persists (164.6.5)" is also interval 60 (same file).
- Widened 2026-10-15 by the founder with "a second action group on `ops_alert_event=recovered`" [CITED: 164.6.8-VERIFICATION.md, item 2; ops_alert.py `page` docstring]. **Whether that group has its own throttle, and its value, is not recorded anywhere I found.**
- Sentry semantics: the throttle (formerly "action interval") is per issue, measured from the last time the actions ran [CITED: docs.sentry.io/product/alerts/create-alerts/issue-alert-config/]. Our fingerprint is `["ops_alert", source, cause, event]` (`page`: `scope.fingerprint = ["ops_alert", source_n, cause_n, event_n]`), so one fingerprint is one issue, which is what justifies a per-fingerprint credit map.

**Action for the planner:** make a human-gated item "founder or an agent with the Sentry MCP reads the rule (read-only) and records both action groups' throttles in the plan 02 SUMMARY". The constant's comment must cite the 2026-10-13 read-back until then and say the recovered group's throttle is assumed equal (Assumptions A2, A3).

## Question 3: PROBE_TICK_BOUND_S and the monitor

- Application [VERIFIED: services/mt5_session_monitor.py `run_mt5_session_monitor_tick`]: `await asyncio.wait_for(\n probe_validation_terminal(poll_interval_s=interval),\n timeout=PROBE_TICK_BOUND_S,\n)` with `except asyncio.TimeoutError:` logging WARNING and continuing.
- **Outer interval constraint: none.** The loop waits first, then ticks, sequentially (`mt5_session_monitor_loop`: `SHUTDOWN.wait()` with `timeout=session_poll_interval_s()` then `await run_mt5_session_monitor_tick()`), so a longer probe stretches one tick and cannot overlap the next. `_MT5_SESSION_POLL_INTERVAL_FLOOR_S` is the heal's own ceilings sum and the liveness module's docstring says these calls "do not enter" it. Raising `PROBE_TICK_BOUND_S` by a few seconds is safe. The only consumers are that `wait_for` and two tests that monkeypatch it to 0.05.
- **Does 2x fit? Yes for ALRT-03's own scenario, but the sum is already short by Phase 230's term.** `mt5_terminal_lease` now awaits `hold.release()` in its `finally`, inside the probe's `async with`, bounded by `_MT5_XLEASE_RPC_TIMEOUT_S` [VERIFIED: services/mt5_xlease.py:145 `_MT5_XLEASE_RPC_TIMEOUT_S: Final[float] = 15.0`; release at `await asyncio.wait_for(asyncio.shield(fut), _MT5_XLEASE_RPC_TIMEOUT_S)`]. The sum of ceilings therefore omits up to 15 s on every exit path. A hung terminal (thread bound bites at 40 s) then leaves `47 - 2 - 40 = 5 s` for release + tracker; a slow Supabase eats it, the outer bound cancels the probe before it feeds `budget_abandoned`, and nothing is fed (the WR05 "never pages" shape, now more reachable than at 2026-10-14). **Recommended derivation:** lease wait + thread bound + `_MT5_XLEASE_RPC_TIMEOUT_S` + `2 * _OPEN_PAGE_TIMEOUT_S` (= 2 + 40 + 15 + 10 = 67 s at defaults). This extends the locked decision (adds one term) and is flagged in the handback; the held-task option is NOT needed.
- The acquire is one deadline across both stages (`wait_s` is shared) with an acquire-RPC floor of `_MT5_XLEASE_MIN_ATTEMPT_S` (0.5 s) overshoot [VERIFIED: mt5_xlease.py `_MT5_XLEASE_MIN_ATTEMPT_S: Final[float] = 0.5`], so the 2 s lease term stays.

## Question 4: ALRT-04 arm classification

Verified by `grep -n "logger.warning\|logger.log(\|except "` over the five files plus session monitor, and by reading each arm. Existing level of every arm that is not listed is already ERROR.

| # | File:symbol (arm) | Now | Paging path? | Decision |
|---|-------------------|-----|--------------|----------|
| 1 | `ops_alert.page` floor `logger.log(ERROR if outage else WARNING, ...)` | WARNING for recovered | n/a, a recovery is not a failure | KEEP (CONTEXT) |
| 2 | `ops_alert` every other handler (`_resolve_ops_alert_url`, `_post_founder_email` x3, `_settle_window`, `page` x3) | ERROR | yes | already ERROR |
| 3 | `ops_alert.await_delivery` `except Exception: return False` | silent | yes (outcome unknown) | leave: both callers (`_finish_recovered`, `_close_after_recovered`) log ERROR on False; note in the pin's allowlist |
| 4 | NEW: no event id / inside interval in `page` | none | yes | ADD ERROR (ALRT-02) |
| 5 | `mt5_outage_alert._durable_recovery_request` read failure | WARNING | yes (restart recovery cannot be evaluated) | ERROR |
| 6 | `mt5_outage_alert._finish_recovered` close failure (arg arm; fallback arm has no log) | WARNING | yes | ERROR |
| 7 | `mt5_outage_alert.note_outage_reading` (arg + fallback) | WARNING | yes | ERROR both |
| 8 | `mt5_outage_alert.note_wedge_evidence`, `note_recycle_file_versions` (arg + fallback each) | WARNING | evidence courtesy, but tracker handler | ERROR for a uniform, mechanically pinnable rule (unreachable in practice: `setdefault` under a lock) |
| 9 | `mt5_outage_alert.note_relaunch_debt_lease_busy`, `note_relaunch_debt_settled` (arg + fallback each) | WARNING | yes | ERROR |
| 10 | `ops_alert_open.record_open_page` (arg + fallback) | WARNING | yes (N2) | ERROR |
| 11 | `ops_alert_open.close_open_page` "UPDATE matched no open row" + except (arg + fallback) | WARNING | yes | ERROR |
| 12 | `mt5_relogin._stash_for_outage_alert`, `_page_for_outage_alert` | WARNING | yes | ERROR |
| 13 | `mt5_relogin.heal_mt5_terminal_session` outer catch-all ("did not complete") and `_log_configuration_fault_once` | WARNING | heal/config path, not paging | LEAVE (not named by WR05) |
| 14 | `mt5_relogin._escalate_ipc_fault` / `_settle_relaunch_debt` / `_boot_accountless_relaunch` warnings | WARNING | recycle path, not paging | LEAVE |
| 15 | `mt5_validation_liveness.probe_validation_terminal` `except Exception` (probe raised, counted `probe_failed`) | WARNING | instrument failure, counted reading | ERROR (parity with the heal, whose equivalent lease/budget arms are ERROR) |
| 16 | same function, `except Mt5TerminalLeaseUnavailableError` and `except asyncio.TimeoutError` arms | NO LOG | counted readings | ADD an ERROR to the lease-unavailable arm for parity with `mt5_relogin` (its `Mt5TerminalLeaseUnavailableError` arm logs ERROR); the timeout arm is covered by the INFO reading line, optional |
| 17 | same function outer handler (arg + fallback) | WARNING | yes | ERROR |
| 18 | `mt5_session_monitor` probe-bound `except asyncio.TimeoutError` | WARNING | yes (WR05) | ERROR + feed `tick_deadline` |
| 19 | `mt5_session_monitor` outer tick handler (arg + fallback), loop arms | WARNING / ERROR | tick safety net | LEAVE the two WARNING arms (not the paging path); loop arms already ERROR |
| 20 | **246-owned:** `mt5_validation_liveness._scrub_restart_recovery` read failure, `read_unscrubbed_validation_terminal` outer handler (arg + fallback), `mt5_session_monitor` reader-bound `except asyncio.TimeoutError` | WARNING | scrub reader | NOT in 245: CONTEXT gives the reader to 246 and F6 names "a read that raises or times out logs at WARNING". See Open Question 1. |

Tests that assert WARNING levels and would move: **none for rows 5-12, 15, 17, 18.** Existing tests match message text only (`tests/test_mt5_outage_alert.py:394` `"outage tracker failed"` under `caplog.at_level(logging.WARNING)`, which also captures ERROR; `tests/test_mt5_validation_liveness.py:524` `"validation terminal probe did not complete"`; `tests/test_mt5_relaunch_debt_alert.py:494` `"the relaunch-debt alert failed"`; `tests/test_mt5_session_monitor.py:750` `"did not complete inside its own"` is the HEAL arm, already ERROR). The ONE exact-WARNING pin is the scrub reader's: `tests/test_mt5_validation_liveness.py:1010` `r.levelno == logging.WARNING and "scrub-reader" in ...` (`test_a_read_that_raises_is_logged_at_WARNING_and_nothing_raises`): 246's. `tests/test_mt5_session_episodes.py:1851` asserts exactly one WARNING from `record_mt5_session_reading` (not in the five files; unaffected).

Tests with exact ERROR counts that a new ERROR could break: `test_ops_alert.py:214` (`len(_error_records(caplog)) == 2`, capture returns a non-None MagicMock so no new line), `test_prober_cadence_alert.py:263` (`== 4`, same), and the `sum(... in m for m in messages) == N` tests (~815, ~935) which count one message each. Any test setting `capture_message.return_value = None` will gain a "no event id" ERROR line: they assert by message substring, not totals, so they should hold; run them first.

**Sentry `LoggingIntegration`.** `sentry_init.init_sentry` calls `sentry_sdk.init(... integrations=[StarletteIntegration(), FastApiIntegration()] ...)` with no `LoggingIntegration`, and `default_integrations` stays on, so the default one applies. [VERIFIED: ran `init_sentry()` with a dummy loopback DSN in the analytics-service 3.12 venv, sentry-sdk 2.71.0 installed (requirements pins 2.73.0): `integration: LoggingIntegration | event handler level: 40 | breadcrumb handler level: 20`, i.e. `event_level` ERROR, breadcrumbs INFO]. A WebFetch of docs.sentry.io/platforms/python/integrations/logging/ summarised the default as "event_level defaults to None / not enabled by default"; that contradicts the executed result and the in-repo statement at `routers/cron.py` ("`logger.error` is a Sentry event under the default LoggingIntegration"), so the executed result is taken as authoritative. Consequence: every arm moved to ERROR becomes a Sentry event; volume is bounded by one per qualifying reading per source.

**Startup check and "production".** There is no `is_production()` helper. Environment is resolved only in `sentry_init._resolve_environment()`; Railway sets `RAILWAY_ENVIRONMENT_NAME`; `tests/test_local_worker_prod_guard.py` uses `"production"` as the Railway value and `sentry_init._resolve_environment` docstring says the flag-monitor "filters Sentry events on `environment:production`". So: `[ASSUMED]` the PROD Railway environment is literally named `production` (A1). Place the check in `sentry_init.init_sentry` no-DSN branch (`dsn = os.getenv("SENTRY_DSN")`, `if not dsn: return`): `if _resolve_environment() == "production": logger.error(...)`. `sentry_init.py` has no logger today (add `import logging` and a module logger). It runs once per process at import (`main.py` `init_sentry()`; `main_worker.main()` for the standalone path). Test shape: `monkeypatch.delenv("SENTRY_DSN")`, `setenv("RAILWAY_ENVIRONMENT_NAME", "production")`, `caplog` ERROR; and the negative (development env, DSN set) emits nothing. Note the line cannot become a Sentry event itself (no DSN means no client): it reaches Railway logs only. `sentry_init.py` is in the CI mypy surface and is outside the five named files: record it in the plan's write scope.

## Question 5: fake-clock and stub patterns (reuse these)

- `ops_alert` window: `tests/test_ops_alert.py` `FakeClock` (`monotonic`, `advance`), installed with `monkeypatch.setattr(ops_alert, "time", clock)` inside the `chan` fixture; Sentry via `monkeypatch.setattr(ops_alert, "sentry_sdk", spy)` where `spy = MagicMock()` and `spy.new_scope.side_effect` yields a scope MagicMock recording `set_tag`; `capture_message.return_value` is a non-None MagicMock by default (credited), set to `None` for the no-event-id case, or a string like `"synthetic-event-id"`; `side_effect = RuntimeError` for a raising capture. Email: `FakeHttp` standing in for the `httpx` module inside `ops_alert` (`http.status = 502`, `http.raises = httpx.ConnectError(...)`), env `SERVICE_KEY` via `monkeypatch.setenv`.
- Tracker tests: `_Clock` for `mt5_outage_alert._utcnow` (`clock` fixture), the autouse conftest `mt5_outage_pages` (records pages; `page.delivers = False` simulates no channel), `real_channel` fixture (REAL `page` with Sentry spy and `_schedule_founder_email` replaced by `posts.append`). **Trap:** `real_channel` does NOT patch `ops_alert.time`, so two same-fingerprint pages in one test are milliseconds apart in real monotonic time: with the new credit map the relapse page is inside the interval. Tests that rely on it (`test_through_the_real_channel_a_reopened_outage_inside_the_hour_pages_again`) keep passing on capture counts, but any new relapse-credit test must patch `ops_alert.time` and advance it.
- Held wait: `_unsettled_page` (never-settling future) + `_drain_recovery_tasks_for_tests`.
- Open-page store: conftest autouse `ops_alert_open_store` (call counters `read_calls`/`record_calls`/`close_calls`, `pages`, `stale`, switches `read_fails`/`record_fails`/`close_fails`); real functions over `_FakeCronRuns` via `_REAL_OPEN_PAGE_FUNCTIONS`.
- Heal ticks: `_busy_lease` + `_owe_relaunch_debt` + `_install_client` + `_set_full_env` from `tests/test_mt5_relaunch_debt_alert.py` / `tests/test_mt5_relogin.py`. **Speed trap, measured:** repro A with `_DEBT_PAID_BY_THE_HEAL` (a wedged scenario) ran about 10 s per tick (the stage logs show 10 s gaps between `initialize_credentialed` lines) because the ticks after the manual clear ran the real `-6` heal; with `_install_client(monkeypatch, {"initialize": True})` the same three-tick test passes in about 4.5 s including startup. Use the already-authorized scenario for the ticks after the clear.
- Monitor tick tests: `tests/test_mt5_validation_liveness.py` autouse `_jobs_heal_is_a_noop` stubs the jobs heal; without it a monitor-tick test runs a real heal (repro F ran slowly for this reason).

## Question 6: the dated drill reading (success criterion 5)

- The drill path: PROD SQL `net.http_post` to the analytics route `POST /api/prober-cadence-alert` with body `{cron_name: 'drill', gap_minutes: null, ceiling: 'drill', detected_at: now(), cause: 'arrival_test'}`; the route maps `cron_name` `drill` to source `drill` (`routers/cron.py` `_CRON_NAME_TO_ALERT_SOURCE`: `"drill": "drill",`) and calls `ops_alert.page(... event="outage" ...)` (the route only ever sends `outage`). The URL comes from `system_settings.analytics_service_url` and the key from `vault.decrypted_secrets` inside the one statement, so the key never leaves the database. [CITED: .planning/milestones/v1.20-phases/164.6.8-outagealert-*/164.6.8-09-PLAN.md Task 1 and `<interfaces>`; 164.6.8-09-SUMMARY.md "Task 1, the drill"]. First run: 2026-10-14 19:50 UTC.
- The route sits behind the global `X-Service-Key` middleware (`main.py` `verify_service_key`), so an agent cannot call it directly without `SERVICE_KEY`, which is a Railway variable and must not be read. It does not need to: the SQL path above uses the Vault key.
- **Can an agent run it without reading Railway variables? Yes for the send; no for the arrival check.** Agent-doable: marker query on PROD first (CLAUDE.md), the single `net.http_post` (a PROD write), a `net._http_response` status-200 read-back DO block, and the Railway analytics log lines for `source=drill` (logs, not variables). Founder-gated: confirming the Sentry rule actually notified without opening Sentry (plan 09's pass condition needs "email and Sentry", the email half is out under D-15, so Sentry only), and resolving the drill's Sentry issue afterwards so the next real outage counts as a regression. The PROD write is flagged because the founder's memory notes disagree ("PROD reads AND writes are ALWAYS authorized" vs a nearby "ask before PROD writes"): ask once.
- What it can and cannot prove for 245: it proves the route to a human is unbroken after the credit change (first `drill/arrival_test/outage` page of a fresh process is outside any interval, so it must still be credited with an event id and produce no new "not credited" ERROR) and that the startup ERROR is absent on PROD (read Railway boot logs once after deploy; absent = DSN is set). It CANNOT exercise relapse, in-interval non-credit, the held-wait duplicate or the debt settle: there is no `recovered` drill and no real MT5 outage. Those gates are proven by the fake-clock tests only; say so in the plan's drill item. Timing: after the Railway deploy lands (deploys only after main CI is green; a skipped deploy is the founder's recovery). Outside 04:00-05:45Z per the plan 09 precedent.

## Question 7: collision surface

`git log origin/main --oneline -15 -- ops_alert.py mt5_outage_alert.py mt5_validation_liveness.py` (fetched this session) returns exactly five commits, newest first: `9c26bf3f7` (Phase 230 MT5NIGHTLY, touched only `mt5_validation_liveness.py`: the `Mt5TerminalLeaseUnavailableError` arm), `d04ef47c1` (Phase 227), `357232aff` (Phase 155.1), `1f1fb2c57` (164.6.8 D-16), `fc040995c` (164.6.8). `ops_alert_open.py`: only `1f1fb2c57`, `fc040995c`. No open PR touches any of `ops_alert*`, `mt5_outage_alert`, `mt5_relogin`, `mt5_validation_liveness`, `mt5_session_monitor`, `sentry_init` (checked with `gh pr list --state open` file lists), and no phase 246 branch or worktree exists yet.

Symbol-level overlap with Phase 246: `ops_alert.py` `_admit_through_window` (246) vs `page()` Sentry block, constant, credit dict, `_reset_ops_alert_for_tests`, `_settle_window` wording (245). Risk to name: 246's N3 fix ("a `page` variant that skips the window") may add a parameter to `page()`'s signature, adjacent to 245's edits to `page()`'s body. `mt5_validation_liveness.py`: 246 owns `_read_newest_scrub_row`, `_advance_scrub_state`, `_scrub_restart_recovery`, `_close_after_recovered`, `read_unscrubbed_validation_terminal`, `_ScrubReaderState`, `READ_TICK_BOUND_S`; 245 owns `PROBE_TICK_BOUND_S`, `probe_validation_terminal` handlers, module docstring CADENCE paragraph. Disjoint. Tests: both phases edit `tests/test_ops_alert.py` and `tests/test_mt5_validation_liveness.py`; add new test functions rather than editing shared ones, and put 03's AST pin in a new file.

## Common Pitfalls

### Pitfall 1: in-flight set leak
**What goes wrong:** the source stays in the set forever and its restart/undelivered re-send path is dead until restart.
**Why:** a held task cancelled before it first runs (shutdown, `_reset_outage_state_for_tests`) never executes its `finally`.
**How to avoid:** discard in `_finish_recovered`'s `finally` AND in a `task.add_done_callback`; add before `create_task`. Test: cancel the held task before it starts, then assert a later healthy reading still re-sends.
**Warning signs:** `_RECOVERY_TASKS` empty but the in-flight set non-empty.

### Pitfall 2: level-triggered settle adds a durable read per tick
**What goes wrong:** `note_relaunch_debt_settled` with no page falls into `_durable_recovery_request(SOURCE_RELAUNCH_DEBT, ...)`.
**How to avoid:** guard on `_DEBT.debt_paged and not debt_owed` inside the new entry before delegating; assert `ops_alert_open_store.read_calls` does not grow on idle ticks.

### Pitfall 3: ALRT-02 on `recovered` reaches the held-task branch with the DSN set
**What goes wrong:** before, a credited recovered page resolved inline (`delivery.done()`), so the F1 window (a held task in flight) existed only with the DSN unset. A recovered page inside the interval is now not credited, `delivered` waits on the email, and `_send_recovered` takes the held-task branch; a second healthy reading in that window duplicates the RECOVERED. **How to avoid:** plan 01 (F1 guard) lands before plan 02; plan 02 adds a combined test (relapse, recovered inside interval, two healthy readings: one RECOVERED).

### Pitfall 4: the retry consequence of "email alone decides" under D-15
Under D-15 PROD email answers 502 (TODOS `[164.6.8-OPS-ALERT-EMAIL-UNCONFIGURED]`). A relapse page inside the interval is not credited, the email fails, `_settle_window` releases the window, so the NEXT qualifying reading pages again, until `now - last_credit >= interval`. Per retry the logs carry: the floor ERROR, the new "not credited" ERROR, `the founder email POST was not accepted (status=502)` ERROR, and `no channel delivered the page` ERROR (four ERROR lines = four Sentry events), plus one email POST that makes the Next.js route log a Sentry error. Count at the default 600 s cadence: relapse at 40 min after the last credit gives about 2 to 3 retries; the worst case (relapse right after the credit) about 6 per role, up to about 12 for the jobs role because a healing tick records two readings. This is the designed behaviour ("retry instead of waiting out the hour"), and it ends the moment the interval passes. State it in the ERROR text so a reader knows it is expected, and in the plan 02 SUMMARY.

### Pitfall 5: the probe bound's unbudgeted terms
`PROBE_TICK_BOUND_S` omits the Phase 230 lease release RPC (15 s); see Question 3. Add the term and make the pin enumerate it, or the next lease change re-opens the same hole.

### Pitfall 6: monitor feed double count and cause text
The `tick_deadline` feed can add one reading after a probe that already fed one (bounded harm). The cause must satisfy `OPS_ALERT_CAUSE_RE` (`[a-z0-9_:.-]{1,64}`); `tick_deadline` and `recovered_from_tick_deadline` do.

### Pitfall 7: message-text pins
Reword `ops_alert._settle_window`'s "no channel delivered the page (the founder email failed and Sentry returned no event id)" to cover the new reason, and keep the substring `no channel delivered the page` that three existing tests match. Reuse the existing tests' substrings for the new ERROR lines only where the meaning is unchanged.

### Pitfall 8: housekeeping the repo enforces
The ship PR deletes the seven TODOS entries and names them in the CHANGELOG (CLAUDE.md "TODOS.md holds open work only"); `164.6.8-SFH-D16-01-SENTRY-ID-IS-QUEUED-NOT-SENT` is adjacent (a queued id is still credited) and is NOT owned by 245: leave it, but its text may need a dated pointer. Never write a skip-CI token in a commit or PR body. Write no home paths, PROD refs or credential-shaped literals in tracked text (this repo is public). `plan-anchor-verify` re-resolves every `file:line` anchor in a pending PLAN.md: cite symbols.

## Code Examples

### Credit decision (sketch for plan 02, `ops_alert.page`)
```python
# Source: derived from ops_alert.page at HEAD; constants named for the rule.
inside_interval = (
    (last := _sentry_credited_at.get(key)) is not None
    and (now - last) < SENTRY_RULE_ACTION_INTERVAL_S
)
event_id = sentry_sdk.capture_message(...)          # still captured: evidence
if event_id is None:
    logger.error("ops_alert: Sentry produced no event id, so Sentry cannot "
                 "notify (source=%s event=%s cause=%s)", key[0], key[2], key[1])
elif inside_interval:
    logger.error("ops_alert: this capture is inside the Sentry rule's action "
                 "interval, so the rule will not notify (source=%s event=%s "
                 "cause=%s); the email alone decides delivery", key[0], key[2], key[1])
else:
    sentry_ok = True
    _sentry_credited_at[key] = now
```

### Level-triggered debt settle (sketch for plan 01)
```python
# mt5_outage_alert (never-raises shape; add to _TRACKER_ENTRY_POINTS)
async def note_relaunch_debt_state(*, debt_owed: bool) -> None:
    try:
        with _LOCK:
            settle = _DEBT.debt_paged and not debt_owed
        if settle:
            await note_relaunch_debt_settled()
    except Exception as exc:  # noqa: BLE001
        ...  # IN-06 shape, logger.error
```

### Budget pin that can fail (plan 02)
```python
# Count the awaited open-page calls on a credited post-restart recovery through
# probe_validation_terminal using the conftest ops_alert_open_store, then:
calls = store.read_calls + store.close_calls          # 2 today; a third call fails the pin
assert PROBE_TICK_BOUND_S >= (
    _MT5_RELOGIN_LEASE_WAIT_DEFAULT_S + _PROBE_THREAD_BOUND_S
    + _MT5_XLEASE_RPC_TIMEOUT_S + calls * ops_alert_open._OPEN_PAGE_TIMEOUT_S
)
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Recovered notice decided only by the founder email, closed from a held task | Credited on a Sentry event id (D-16), so the close can run inline on the tick | 2026-10-14/15 (#1038) | Inline close and the second open-page call (ALRT-03). |
| In-process lock only for the MT5 terminal | Two-stage lease with a database row (`mt5_xlease`) | 2026-11-26 (#1358, Phase 230) | Adds an unbudgeted release RPC to `PROBE_TICK_BOUND_S`. |
| Sentry credit = event id | Credit = event id AND outside the rule throttle | this phase | Closes R4-01. |

**Deprecated/outdated:** the `PROBE_TICK_BOUND_S` comment ("held task ... ONE durable open-page read") and the liveness module docstring CADENCE sentence "stretch one tick by at most `PROBE_TICK_BOUND_S + READ_TICK_BOUND_S`" (still true, but its terms are now wrong).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The PROD Railway environment is named `production` (so `_resolve_environment() == "production"` detects PROD) | Q4 startup check | The startup ERROR never fires on PROD (silent) or fires on a staging env. Confirm by one Railway environment-name read (names only, not variables) or by the founder. |
| A2 | The live rule's action interval is 60 minutes and it filters `ops_alert_event=outage` (in-repo 2026-10-13 read-back, not a live read this session) | Q2, ALRT-02 constant | If the live interval differs, the constant mis-credits (too long: needless retries; too short: R4-01 persists). Needs the Sentry MCP read-only read. |
| A3 | The `recovered` action group shares the same 60-minute throttle | Q2, scope question | If it is "every trigger", applying the credit map to `recovered` over-withholds credit and causes needless retries; then apply the map to `outage` only. |
| A4 | The venv's sentry-sdk 2.71.0 default `LoggingIntegration` levels equal the deployed 2.73.0's | Q4 | Very low: a default change in a patch bump would be a breaking change; verify once with the CI install if desired. |
| A5 | Retry-count estimates in Pitfall 4 (2-3, ~6, ~12) from the default 600 s cadence and the two-readings-per-healing-tick behaviour | Pitfall 4 | Order-of-magnitude only. |

## Open Questions

1. **Scrub-reader arms (WR05 vs CONTEXT).** WR05's text names "scrub-reader" handlers and its fix lists `mt5_validation_liveness.py`; CONTEXT gives the scrub reader to 246 and F6 says "a read that raises or times out logs at WARNING". Rows 20 in the table (`_scrub_restart_recovery`, `read_unscrubbed_validation_terminal` handlers, the monitor's reader-bound arm, and the test pinning WARNING at `test_mt5_validation_liveness.py:1010`).
   - Recommendation: leave them to 246 (CONTEXT wins; the AST pin allowlists them by symbol with a comment naming 246), and say so in the plan 03 SUMMARY so a verifier checking ALRT-04 literally does not read it as a gap. If the founder wants ALRT-04 literal, doing the level change in 245 is a one-line-per-arm edit that merges cleanly with 246's rewrite only if 246 is told.
2. **Does ALRT-02 apply to `recovered`?** CONTEXT: any fingerprint. TODOS/REQUIREMENTS: "an outage". Semantically right for both (a suppressed recovered notice leaves the founder's last message on OUTAGE while healthy) but it depends on A3 and on plan ordering (Pitfall 3).
   - Recommendation: both events with one constant, after reading the recovered group's throttle; fall back to outage-only if that group notifies on every trigger.
3. **Add the lease release RPC term to `PROBE_TICK_BOUND_S`?** Extends the locked `2 * _OPEN_PAGE_TIMEOUT_S`.
   - Recommendation: yes (Question 3); one more term, one more import of a private constant (precedent: the module already imports `_MT5_RELOGIN_*`).
4. **PROD write for the drill.** Ask the founder once (memory notes conflict).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python 3.12 venv with pytest + mypy | all analytics plans | yes, in the primary checkout's `analytics-service/.venv` (the worktree has none) | 3.12.13 | Do NOT use system Python 3.14: the Makefile warns of a 3.13/3.14 segfault venv |
| pytest | tests | yes | 9.0.2 (system) / venv | none needed |
| mypy | CI type gate | yes | present in venv | none |
| Sentry MCP | Q2 live rule read | not loadable in this session | n/a | founder or an agent with the tool reads the rule (read-only) |
| Supabase MCP (PROD) | drill item | not needed for code plans | n/a | drill is human-gated |

Run tests from `analytics-service/` with the venv interpreter: `<primary checkout>/analytics-service/.venv/bin/python -m pytest ...` (measured: the five alert test files, 300 passed in 10.6 s; `tests/test_mt5_relaunch_debt_alert.py`, 21 passed in 4.6 s).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest 9 + pytest-asyncio, `asyncio_mode = auto` |
| Config file | `analytics-service/pytest.ini` (`testpaths = tests`, `pythonpath = .`) |
| Quick run command | from `analytics-service/`: `python -m pytest tests/test_ops_alert.py tests/test_mt5_outage_alert.py tests/test_ops_alert_open.py tests/test_mt5_validation_liveness.py tests/test_mt5_session_monitor.py tests/test_mt5_relaunch_debt_alert.py tests/test_sentry_init.py -q -p no:cacheprovider` (about 15 s) |
| Full suite command | CI's: `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` (ci.yml python job; live-DB modules need the local-stack lane, so run the full suite in CI, not locally) |
| mypy (CI, run from `analytics-service/`) | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` [VERIFIED: .github/workflows/ci.yml, step "Type gate - mypy strict over the running-service surface"] |
| "Analytics pre-push check" | No tracked script found (the repo's git `pre-push` hook is the gstack secret-redaction hook). Treat it as: mypy line above + the quick command + `git diff` for forbidden text before every push, per the founder's gate-list rule. |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| ALRT-01 (debt) | debt cleared between two ticks: ONE recovered, next episode's own `since`/`busy_ticks`, no extra durable read on idle ticks | integration (heal ticks) | `pytest tests/test_mt5_relaunch_debt_alert.py -k debt -q` | file yes, test ❌ Wave 0 (new test; use the `{"initialize": True}` client after the clear) |
| ALRT-01 (dup) | second healthy reading during the held wait: one `page` call recovered, no "restarted" text; entry removed on cancel-before-start | unit | `pytest tests/test_mt5_outage_alert.py -k "held or in_flight" -q` | ❌ Wave 0 |
| ALRT-01 (relapse) | outage, recovered, outage, recovered over real `ops_alert_open` + `_FakeCronRuns`: 2 rows opened, 2 rows closed, 2 outage + 2 recovered pages | integration | `pytest tests/test_mt5_outage_alert.py -k relapse -q` | ❌ Wave 0 |
| ALRT-02 | relapse inside interval with email 502: not credited, ERROR names source/cause/event and the reason, window released, retried next reading; outside interval credited; no event id logged; startup ERROR when DSN unset in production | unit (fake clock via `ops_alert.time`) | `pytest tests/test_ops_alert.py tests/test_sentry_init.py -q` | ❌ Wave 0 |
| ALRT-03 | credited post-restart recovery through `probe_validation_terminal` makes exactly the counted open-page calls, and `PROBE_TICK_BOUND_S` covers lease + thread + release RPC + calls x open timeout | unit (count + arithmetic) | `pytest tests/test_mt5_validation_liveness.py -k tick_bounds -q` | existing test is one-call; new pin ❌ Wave 0 |
| ALRT-04 | no `logger.warning`/`WARNING` in any `except` handler of the five files + monitor probe arm except the allowlisted 246 symbols; probe outer timeout feeds `tick_deadline` and a terminal that always hangs that way pages at the threshold | AST pin + integration | `pytest tests/test_alert_path_handlers_log_at_error.py tests/test_mt5_session_monitor.py -q` | ❌ Wave 0 (new file) |

### Sampling Rate
- **Per task commit:** the quick command above.
- **Per wave merge:** quick command plus the mypy line.
- **Phase gate:** CI full suite and mypy green before `/gsd-verify-work`. PROOF-01 neuter cycle per gate (below).

### PROOF-01 neuter targets (named arm first, restore with `cp` from a byte backup then `cmp`)
- F4: neuter the new level-triggered call (do not call it): the debt test fails with the arm named, e.g. `recovered pages: 0, expected 1`.
- F1: remove the in-flight guard in `_durable_recovery_request`: `paged 2 times, expected 1` (the duplicate RECOVERED).
- In-flight leak: drop the done-callback: the cancel-before-start test fails (`re-send did not happen`).
- ALRT-02: delete the `inside_interval` term: `credited, expected not credited` / `no "inside the Sentry rule's action interval" ERROR`; delete the no-event-id ERROR: the D-case fails by name.
- ALRT-03: drop the release term or reduce `calls`: the budget pin names the missing term.
- ALRT-04: flip one handler back to `logger.warning`: the AST pin names file, function and line of the arm; flip the monitor feed off: the always-hangs test shows 0 pages.

### Wave 0 Gaps
- [ ] new tests above (all new functions, none edit shared existing ones where avoidable)
- [ ] `tests/test_alert_path_handlers_log_at_error.py` with a mutant calibration case
- [ ] `_TRACKER_ENTRY_POINTS` gets the new debt-state entry point
- Framework install: none. Existing infrastructure covers the rest.

## Security Domain

`security_enforcement` is absent in `.planning/config.json`, so this section applies.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (route auth unchanged: global `X-Service-Key` middleware) | n/a |
| V3 Session Management | no | n/a |
| V4 Access Control | no | n/a |
| V5 Input Validation | limited | `OPS_ALERT_CAUSE_RE` for any new cause; `scrub_alert_detail` for any new detail text |
| V6 Cryptography | no | n/a |
| V7 Error Handling and Logging | yes | new ERROR lines carry class names, source/cause/event and reasons only; never host, port, login, server or credential (`tests/test_mt5_validation_liveness.py` `test_no_log_line_carries_the_host_port_login_or_server` pins the liveness logger) |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Credential or account number in a new ERROR line, which is now also a Sentry event | Information disclosure | class names only; `before_send` (`_redact_before_send`) is the second line; keep `scrub_alert_detail` on page detail |
| Alert-fatigue flood from ERROR retries | Denial of service (of the channel) | retries bounded by the interval (Pitfall 4); no new unbounded loop |
| Never-raises regression turning an alert failure into a worker crash | Denial of service | shared AST predicate on every public entry point |

## Repro evidence (temporary tests, deleted after the run)

Run at HEAD `7c907ea4a` with the analytics-service 3.12 venv, `-s` output lines verbatim:
```
A events: ['outage'] debt_paged still: True                       (F4: no recovered after the debt was cleared elsewhere, two further ticks)
B pages: [('recovered', 'terminal=jobs recovered: the first MEASURED authorized reading (kind=a'), ('recovered', 'terminal=jobs recovered: the first MEASURED authorized reading (kind=a')]   (F1: two recovered pages; the test also asserted "restarted" in the second detail)
C captures: ['outage', 'recovered', 'outage'] ERROR 'no channel' lines: []   (R4-01: relapse credited, email failing, nothing logged)
D records: [('ERROR', 'ops_alert: source=mt5_jobs_terminal event=outage cause=ipc_fault since')]   (F3: no-event-id + email ok, only the floor line)
E: False [('WARNING', 'ops alert open-page record: the open page could not be recor')]   (N2)
F records: [('WARNING', 'mt5 session monitor: the validation terminal probe did not complete in')] readings fed: []   (WR05)
6 passed in 94.73s   (slow because repro A used a wedged client; re-run with {"initialize": True}: EVENTS ['outage'] True, 1 passed in 4.53s)
```
Baseline before any change: 300 passed in 10.57 s (`test_ops_alert`, `test_mt5_outage_alert`, `test_ops_alert_open`, `test_mt5_validation_liveness`, `test_mt5_session_monitor`).

## Sources

### Primary (HIGH confidence)
- In-repo files read this session: `analytics-service/services/{ops_alert,mt5_outage_alert,ops_alert_open,mt5_validation_liveness,mt5_session_monitor,mt5_concurrency}.py`, `mt5_relogin.py` (heal tick, helpers), `mt5_session_episodes.py` (kinds, threshold, hook), `mt5_xlease.py` (RPC bounds), `sentry_init.py`, `main.py`/`main_worker.py` (init call sites), `routers/cron.py` (drill mapping, cadence route), tests listed above, `requirements.in`, `.github/workflows/ci.yml` (mypy, pytest lines), TODOS.md section "Phase 164.6.8 (OUTAGEALERT)".
- Executed: six repro tests, baseline pytest, `init_sentry()` with a loopback dummy DSN in the 3.12 venv.
- docs.sentry.io/product/alerts/create-alerts/issue-alert-config/ (throttle per issue, per last action run).

### Secondary (MEDIUM confidence)
- `.planning/milestones/v1.20-phases/164.6.8-outagealert-*/164.6.8-01-SUMMARY.md`, `-09-PLAN.md`, `-09-SUMMARY.md`, `-VERIFICATION.md` (rule read-back 2026-10-13, drill method): in-repo records, not a live read.

### Tertiary (LOW confidence)
- docs.sentry.io Python logging page summary ("event_level defaults to None"): contradicted by execution; discarded.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, nothing new.
- Architecture / fix points: HIGH, six of seven reproduced, symbols read.
- Sentry rule: MEDIUM, in-repo record only; recovered group's throttle unknown.
- Pitfalls: HIGH for 1-3, 5-8; MEDIUM for the retry counts.

**Research date:** 2026-11-28
**Valid until:** 2026-12-12 (fast-moving: Phases 246 and 230 follow-ups share these files)
