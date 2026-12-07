---
phase: 245
slug: alertpage
status: secured
verdict: SECURED
asvs_level: 1
block_on: high
threats_total: 22
threats_closed: 18
threats_accepted: 4
threats_pending_post_ship: 4
threats_open: 0
audited_at_head: 4842e3d9b
phase_base: a407333d4
---

# Phase 245 ALERTPAGE - Security Audit

Verdict: **SECURED** (ASVS L1, block on high). Evidence is the implemented diff
`git diff a407333d4 -- analytics-service` at head `4842e3d9b`, not the plans or summaries.
Plan 04's drill is not executed yet; its four threats are `pending-post-ship` (plan text
verified only) and do not count as open.

Verification run: `pytest tests/test_mt5_outage_alert.py tests/test_ops_alert.py
tests/test_alert_path_handlers_log_at_error.py tests/test_mt5_relaunch_debt_alert.py
tests/test_mt5_validation_liveness.py tests/test_sentry_init.py` gave 297 passed.

## Threat verification

| Threat | Plan | Severity | Disposition | Status | Evidence (analytics-service/) |
|--------|------|----------|-------------|--------|-------------------------------|
| T-245-01 | 01 | medium | mitigate | CLOSED | `_RECOVERED_IN_FLIGHT` set in `services/mt5_outage_alert.py`; added under `_LOCK` when `page` returns, and checked in `_durable_recovery_request` (`source in _DURABLE_CHECKED or source in _RECOVERED_IN_FLIGHT`). Pin: `tests/test_mt5_outage_alert.py::test_a_second_healthy_reading_during_the_held_wait_sends_no_second_recovered`. |
| T-245-02 | 01 | medium | mitigate | CLOSED | Three removal sites present: `finally` of `_finish_recovered` (`discard`), `task.add_done_callback(lambda _task: _release_in_flight(source))`, and the method's own `finally` discard. Pin: `test_a_held_recovery_cancelled_before_it_starts_leaves_no_source_in_flight`. |
| T-245-03 | 01 | high | mitigate | CLOSED | `note_relaunch_debt_state` has the never-raises shape (outer `except Exception`, inner `try/except BaseException` fallback with no await); called through `_page_for_outage_alert` in `services/mt5_relogin.py`, which also catches. Listed in `_TRACKER_ENTRY_POINTS` (`tests/test_mt5_outage_alert.py:1608`) and parametrized against the shared predicate (`:1616`). |
| T-245-04 | 01 | medium | mitigate | CLOSED | `note_relaunch_debt_state` settles only when `_DEBT.debt_paged and not debt_owed`, so no read on idle ticks; called at the top of every heal tick in `mt5_relogin.py` (`await _page_for_outage_alert(note_relaunch_debt_state, debt_owed=debt_owed_at_start)`). |
| T-245-05 | 01 | low | mitigate | CLOSED | New ERROR in `note_relaunch_debt_state` logs `type(exc).__name__` only; the fallback line is a closed literal. Detail text still passes `ops_alert.scrub_alert_detail` inside `page` (`ops_alert.py` `detail_n = scrub_alert_detail(detail)`). |
| T-245-06 | 02 | high | mitigate | CLOSED | `ops_alert.page`: credit only when `event_id` is not None and not `inside_rule_interval` (`SENTRY_RULE_ACTION_INTERVAL_S = 3600.0` plus `_SENTRY_CREDIT_MARGIN_S`); `_sentry_credited_at[key]` stamped only on credit; two ERROR lines name source, event, cause and reason (`no_event_id`, `inside_rule_interval`). Window released on a failed email. Pins in `tests/test_ops_alert.py`: relapse-inside-interval (`:1046`), no-event-id ERROR (`:1093`, `:915`). |
| T-245-07 | 02 | medium | mitigate | CLOSED | New ERROR arguments are `source_n`, `event_n`, `cause_n` only. These are normalised: `_normalise_source` (closed set or `_UNRECOGNISED`), `_normalise_cause` (`_CAUSE_RE.fullmatch`), `_normalise_event` (closed set). `detail` is never an argument. Startup line in `sentry_init.py` is a closed literal. `_redact_before_send` untouched. |
| T-245-08 | 02 | medium | accept | ACCEPTED | Bounded by the interval (stamp only on credit); recorded in the plan 02 threat model and in the `ops_alert.py` KNOWN LIMIT docstring (WR-02). |
| T-245-09 | 02 | medium | mitigate | CLOSED (assumption A1 pending drill) | `sentry_init.init_sentry`: `if _resolve_environment() == "production": logger.error(<closed literal>)` when the DSN is unset; pinned in `tests/test_sentry_init.py`. The environment-name assumption is read live by plan 04. |
| T-245-10 | 02 | medium | mitigate | CLOSED | `PROBE_TICK_BOUND_S` now includes `_MT5_XLEASE_MIN_ATTEMPT_S`, `_MT5_XLEASE_RPC_TIMEOUT_S` and `_PROBE_TRACKER_OPEN_PAGE_CALLS * _OPEN_PAGE_TIMEOUT_S` (`services/mt5_validation_liveness.py`); counting pin at `tests/test_mt5_validation_liveness.py:939-979`. |
| T-245-11 | 02 | medium | mitigate | CLOSED | Plan 01 guard (T-245-01) plus the combined test `test_a_same_cause_relapse_inside_the_rule_interval_is_never_paged_and_recovers_late` (`tests/test_mt5_outage_alert.py:1906`). |
| T-245-12 | 03 | medium | mitigate | CLOSED | Moved ERROR arms in `mt5_outage_alert.py`, `mt5_relogin.py`, `mt5_session_monitor.py`, `mt5_validation_liveness.py` and `ops_alert_open.py` log `type(exc).__name__`, source names or closed literals. A grep of every `logger.error(` in the six changed service files for `exc`, `str(exc)`, `repr`, `exc_info`, `detail`, login or server arguments found none. The new lease-unavailable line is a closed literal naming only the exception class. Pin: `test_no_log_line_carries_the_host_port_login_or_server` (`tests/test_mt5_validation_liveness.py:450`). |
| T-245-13 | 03 | high | mitigate | CLOSED | WARNING to ERROR across the paging-path handlers (diff), and `silent pass` arms replaced by ERROR literals. Enforced by `tests/test_alert_path_handlers_log_at_error.py` (518 lines, AST pin with mutant calibration); passes. |
| T-245-14 | 03 | high | mitigate | CLOSED | `mt5_session_monitor.py` probe-bound arm: `classify_reading(KIND_TICK_DEADLINE, None)` then `await note_outage_reading(ROLE_VALIDATION, ...)`. Pinned at `tests/test_mt5_validation_liveness.py:544-556` (`pages[0].cause == "tick_deadline"`). |
| T-245-15 | 03 | low | accept | ACCEPTED | Bounded by poll cadence; the double-count is recorded in the plan 03 threat model (RESEARCH Pitfall 6). |
| T-245-16 | 03 | medium | mitigate | CLOSED | `note_outage_reading` is in `_TRACKER_ENTRY_POINTS` (shared never-raises predicate), and the monitor feed sits in the tick's outer `try`. Its arguments are `reading.state`, `reading.kind`, `reading.code`, `poll_interval_s` (no free text). |
| T-245-17 | 03 | low | mitigate | CLOSED | `git diff a407333d4 -- TODOS.md` deletes exactly seven `### 164.6.8-...` entries (79 lines); the `## Phase 164.6.8 (OUTAGEALERT)` heading remains and five entries under it remain. The deleted ids are F3, F4, N2, WR05, WR-R4-01, R4-SFH-F1 and WR-D16-01, all of the owned set. The CHANGELOG handoff belongs to the ship. |
| T-245-18 | 04 | high | mitigate | PENDING-POST-SHIP | Plan text only: marker query before the write, twice (Task 1 and Task 3 step 1), with an automated `DO` block that RAISEs unless it names PROD and not TEST (`245-04-PLAN.md:75,98,102`). Verify against the executed SUMMARY after the drill. |
| T-245-19 | 04 | high | mitigate | PENDING-POST-SHIP | Plan text only: the Vault key is read from `vault.decrypted_secrets` and the URL from `system_settings` inside the one SQL statement, with the allow-list refusal; "No value is selected out except the returned request id" (`:147-151`); scratch SQL under `${SCRATCH}` and never committed (`:9,221`); no Railway variable is read (`:38`). Verify after the drill that the SUMMARY carries times, statuses and log text only, and that the request id is not committed. |
| T-245-20 | 04 | low | mitigate | PENDING-POST-SHIP | Plan text only: source `drill`, cause `arrival_test`. `drill` is in the closed `OPS_ALERT_SOURCES` (`ops_alert.py:99`). |
| T-245-21 | 04 | medium | mitigate | PENDING-POST-SHIP | Plan text only: `<task type="checkpoint:decision" gate="blocking-human">` precedes the send (`:111`). |
| T-245-SC | 01-04 | low | accept | ACCEPTED | `git diff a407333d4 --name-only` outside `.planning/` and `analytics-service/` shows only `TODOS.md`. No requirements, lockfile or package manifest changed. |

## Specific checks requested

- **Alert detail scrubbing.** `scrub_alert_detail` (`ops_alert.py`) is unchanged in this phase. It replaces `MT5_SERVER` and `MT5_LOGIN` by value first, then credentials, then 5-or-more-digit runs, then Windows and POSIX paths, capped at 2000 characters. `page` applies it to `detail` before any Sentry or email use. None of the new ERROR lines receives `detail`.
- **New log lines.** Every new or moved ERROR argument is an exception class name, a normalised source, event or cause, a status code, an integer minute count, or none. No `exc_info`, `str(exc)` or `repr(exc)`.
- **Bearer-carrying POST.** The only change in `_post_founder_email` is the log arms (status and `exc_class` only; the fallback is a closed literal). The headers, `follow_redirects=False`, the allow-listed hosts and the timeout are unchanged. A pre-existing string that names `Bearer` in a comment is the only mention.
- **Secrets and PROD ids in tracked text.** A grep of the phase dir for `sk_live`, JWT-shaped strings, DSN userinfo, a local home-directory path and `*.supabase.co` refs found none. The plan 04 text names the Vault and the settings key only by table and column.

## Unregistered flags

None. `245-01..03-SUMMARY.md` carry no unmapped surface; the new ERROR lines reaching Sentry through `LoggingIntegration` are covered by T-245-07 and T-245-12.

## Accepted risks log

| Id | Risk | Bound |
|----|------|-------|
| T-245-08 | Retries of a non-credited page while inside the Sentry interval | Ends when the interval passes |
| T-245-15 | One ERROR per qualifying reading while a sink is down; one extra not-measured reading on the monitor feed | Poll cadence |
| T-245-SC | No dependency change | n/a |
| WR-02 (code docstring, `ops_alert.py`) | A same-cause relapse that opens and ends inside the rule interval is not paged as an outage if the founder email is also down; the process-local credit map resets on restart | Documented KNOWN LIMIT; the recovered notice is still retried |

## Post-ship checklist (plan 04)

1. After the drill, confirm the SUMMARY shows the marker answer naming PROD for both marker runs.
2. Confirm no Vault key, analytics URL or request id appears in tracked text (`git grep` the SUMMARY).
3. Confirm the Railway environment name read live is `production` (T-245-09 assumption A1).

**threats_open:** 0
