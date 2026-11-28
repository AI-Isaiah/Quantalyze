# Phase 245: ALERTPAGE — an MT5 outage pages once, recovers once and closes once, and every paging failure is loud - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

The Python paging path follows an episode lifecycle: open once, recover once, close once (ROADMAP Phase 245). Files in scope: `analytics-service/services/ops_alert.py`, `mt5_outage_alert.py`, `mt5_relogin.py`, `ops_alert_open.py`, `mt5_validation_liveness.py` (and `mt5_session_monitor.py` only where WR05's probe-handler fix lands). Requirements ALRT-01..04. It closes and deletes these TODOS.md entries in the ship PR: `164.6.8-F3-SENTRY-HALF-NOOP`, `164.6.8-F4-WR03-DEBT-PAGE-NEVER-ENDS`, `164.6.8-N2-OPEN-RECORD-FAILS-AT-WARNING`, `164.6.8-WR05-ALERT-PATH-HANDLERS-AT-WARNING`, `164.6.8-WR-R4-01-SENTRY-CREDIT-INSIDE-RULE-INTERVAL`, `164.6.8-R4-SFH-F1-DUPLICATE-RECOVERY`, `164.6.8-WR-D16-01-PROBE-BOUND-INLINE-CLOSE`.

Out of scope (Phase 246 ALERTREADERS): `_admit_through_window` in `ops_alert.py`, the scrub reader in `mt5_validation_liveness.py` (F6/N3), `ops_staleness_check` delivery (F5), cron_sync per-key paging (WR06), match-engine cron signal. ROADMAP: "It shares `ops_alert.py` with 246, which edits `_admit_through_window` while this phase edits the Sentry credit, so plan write scopes are listed by symbol." Phase 245 is first in the alerting order and has no hard dependency.

ROADMAP constraint: "`sentry-sdk` stays on 2.x, because 3.0 removes a hook the redaction depends on." No dependency changes. No migration expected.

</domain>

<decisions>
## Implementation Decisions

### Decided autonomously
- [Sentry credit] Q: "How is a Sentry capture inside the rule's action interval kept from being credited (ALRT-02)?" → Selected: "A per-fingerprint last-credited timestamp in ops_alert.py; a capture of the same (source, cause, event) fingerprint inside the action interval is not credited, so the email outcome alone decides delivery. The interval is one named constant whose comment cites the live Sentry rule 'Ops alert: outage (164.6.8)'; the researcher confirms the rule's actual interval (the TODOS entry says 60 minutes) via the Sentry MCP read-only." — internal to one module, no schema or contract change
- [Sentry credit] Q: "What does 'the alert path signals that' mean for a capture with no event id or one inside the interval?" → Selected: "An ERROR log line naming source/cause/event and the reason (no event id, or inside the rule interval), and the non-credit feeds the existing window decision (release on no channel). Plus one ERROR at service startup when SENTRY_DSN is unset in production (F3 fix text)." — log text and one startup check, cheap to change
- [Episodes] Q: "How does relaunch debt paid outside the heal tick's check still close the debt page (F4/WR03)?" → Selected: "Level-triggered: decide the settled notice from `_DEBT.debt_paged and not mt5_relaunch_debt(terminal_key)` at the top of every heal tick (the TODOS fix's first option), not by hooking every clear_mt5_relaunch_debt caller; a debt page's next episode never carries the previous episode's since or tick count." — local to the tracker
- [Episodes] Q: "How is a duplicate RECOVERED with false 'restarted' wording prevented (R4-SFH-F1)?" → Selected: "An in-flight set of sources: added when the held recovered-delivery task starts, removed in its finally; `_durable_recovery_request` returns None while the source is in it." — process-local set
- [Close budget] Q: "How does a Sentry-credited recovery close within the probe tick's budget (ALRT-03, WR-D16-01)?" → Selected: "Budget the tick for the two open-page calls a post-restart recovery makes (read then close): `PROBE_TICK_BOUND_S` covers `2 * _OPEN_PAGE_TIMEOUT_S`, its comment is corrected, and the pinning test's threshold moves with it; the planner may instead pick the held-task option if research shows the budget cannot hold, and must say why." — a constant and its test
- [Loud failures] Q: "Which handlers move to ERROR (ALRT-04)?" → Selected: "Every except arm on the paging path in the five files (tracker, debt, probe handlers, record_open_page failure for a page that went out, ops_alert's own handlers) logs at ERROR or captures a Sentry event; none at WARNING. A probe's outer TimeoutError is fed to note_outage_reading as a tick_deadline reading so a terminal that always hangs that way reaches the threshold and pages (WR05 fix text). A recovered page's own floor log line (a recovery is not an error) stays at its level; it is not a failure." — log levels, cheap to change
- [Proof] Q: "How are the gates proven?" → Selected: "pytest on a fake clock across several ticks per ALRT-01 case; PROOF-01 neuter→RED with the named arm first (e.g. 'paged 2 times, expected 1') → restore by cp from a byte backup, cmp → GREEN, recorded verbatim in each plan SUMMARY. mypy strict and the analytics pre-push check run in every analytics plan." — tests only

### Resolved after research (2026-11-28, phase agent, no founder channel; all reversible)
- [Sentry credit] The live rule was read read-only via the Sentry MCP on 2026-11-28: rule id 1369443 "Ops alert: outage (164.6.8)", `frequency` 60 minutes, triggers any of first_seen / regression / every_event, two action groups (email to issue owners) filtered on `ops_alert_event=outage` and `ops_alert_event=recovered`. The 60-minute throttle is per rule per issue and covers BOTH action groups, so the per-fingerprint non-credit applies to outage and recovered alike. Consequence accepted: plan order puts the duplicate-recovery guard (R4-SFH-F1) before the Sentry-credit change, because a non-credited recovered page takes the held-task branch.
- [Close budget] `PROBE_TICK_BOUND_S` also covers the Phase 230 lease release (`_MT5_XLEASE_RPC_TIMEOUT_S`) that runs inside the probe's `async with`, in addition to `2 * _OPEN_PAGE_TIMEOUT_S`; the pin test must count the open-page calls so it can fail.
- [Loud failures] Scrub-reader handlers (`_scrub_restart_recovery`, the outer handler of `read_unscrubbed_validation_terminal`, the monitor's reader-bound arm) stay with Phase 246, which owns `164.6.8-F6-SCRUB-READER-NEWEST-ONLY` ("hides its own read errors at WARNING"). The ALRT-04 AST pin allowlists them by symbol with a pointer to 246.
- [Loud failures] The startup ERROR for an unset SENTRY_DSN goes in `sentry_init.init_sentry`'s no-DSN branch, keyed on `_resolve_environment()` == production; `analytics-service/sentry_init.py` joins the write scope.
- [Drill] The dated drill reading (success criterion 5) is the last plan and is human-gated for the arrival check; the code plans do not wait on it.

### Round 1 review decisions (2026-11-28, orchestrator triage, fixer round; all reversible)
- [Sentry credit] A capture is credited only past `SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S` (120 s) since the fingerprint's last credited capture, because the client stamp precedes Sentry's server-side action time (SFH-M1). REVERSED 2026-11-28 (fixer round 2, CR-R2-01): the fresh-process stand-in for a missing stamp (SFH-M4) is removed, because it sent RECOVERED twice for a deploy-ended incident and kept the record open under back-to-back deploys; the limit it addressed (a same-fingerprint relapse across a restart inside the rule interval may be credited while Sentry throttles it, IN-04) is an accepted, documented limit.
- [Sentry credit] The not-credited reason is logged after the capture's `new_scope()` exits, so the diagnostic is not filed into the throttled issue (WR-01).
- [Relapse limit] A same-cause relapse that opens and ends inside the rule interval is never paged as an outage while the email is down; its recovered notice arrives once the interval plus margin has passed and says no channel confirmed the outage page instead of calling itself a re-send (WR-02 options a and b; wording softened in round 2, SFH-R2-M1). Recorded in `ops_alert`'s module docstring and pinned by a real-channel test.

### Claude's Discretion
- Plan split by topic (episodes / Sentry credit + close budget / loud failures), write scopes listed by symbol.
- How the ROADMAP's "Real delivery is PROD-only and gets a dated drill reading" is met: the researcher finds the existing drill path (the `drill` source, `routers/cron.py`) and says whether an agent can run it without reading Railway variables. If it needs the founder, it becomes a human-gated plan item, not a blocker for the code plans.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `ops_alert.page` returns a delivery future; `await_delivery` awaits it; `_settle_window` releases the window when no channel delivered. `sentry_ok = event_id is not None` is the current credit.
- `mt5_outage_alert`: `_Run`/`_RUNS`, `_DebtRun`/`_DEBT`, `_DURABLE_CHECKED`, `_RECOVERY_TASKS`, `_durable_recovery_request`, `_send_recovered`, `_finish_recovered`, `note_outage_reading`, `note_relaunch_debt_lease_busy`, `note_relaunch_debt_settled`; test resets `_reset_outage_state_for_tests`, `_drain_recovery_tasks_for_tests`.
- `mt5_relogin.py` heal tick reads `debt_owed_at_start` and only settles when it was true (the F4 defect).
- `ops_alert_open`: `record_open_page`, `read_open_page`, `close_open_page`, `_OPEN_PAGE_TIMEOUT_S = 5.0`, `mark_open_page_stale`.
- `mt5_validation_liveness.PROBE_TICK_BOUND_S`, used by `mt5_session_monitor.py`; pinned by `tests/test_mt5_validation_liveness.py`.

### Established Patterns
- Never-raise alert path: one `except Exception` with an argument-free nested try; never `except BaseException` around an await.
- Test resets and drains for process-local state; fake clocks via monkeypatched `time.monotonic` / `_utcnow`.

### Integration Points
- Sentry rule "Ops alert: outage (164.6.8)" notifies on ops_alert_event outage and recovered (founder 2026-10-15, per the ops_alert.py docstring).
- `src/lib/ops-alert-contract.ts` parity with the Python source/event sets (unchanged by this phase).

</code_context>

<specifics>
## Specific Ideas

Each TODOS.md entry above carries a failure scenario and a fix; the plans follow those fixes unless research disproves one, and the tests drive each failure scenario as written.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope (Phase 246 owns the reader items).

</deferred>
