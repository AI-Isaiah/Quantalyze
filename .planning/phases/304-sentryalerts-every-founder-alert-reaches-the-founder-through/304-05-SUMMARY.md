---
phase: 304-sentryalerts-every-founder-alert-reaches-the-founder-through
plan: 05
subsystem: analytics-service / ops alerting
tags: [sentry, ops-alert, delivery-confirmation]
status: complete
requires: []
provides:
  - "services/sentry_ack.py: AckingHttpTransport, confirmed(event_id, timeout)"
  - "ops_alert.page credited by Sentry's 2xx, no HTTP of its own"
affects: [304-06]
key-files:
  created:
    - analytics-service/services/sentry_ack.py
    - analytics-service/tests/test_sentry_ack.py
  modified:
    - analytics-service/services/ops_alert.py
    - analytics-service/sentry_init.py
    - analytics-service/tests/test_ops_alert.py
    - analytics-service/tests/test_sentry_init.py
    - analytics-service/tests/test_alert_path_handlers_log_at_error.py
    - analytics-service/tests/test_mt5_outage_alert.py
    - analytics-service/tests/test_mt5_validation_liveness.py
    - analytics-service/tests/test_prober_cadence_alert.py
key-decisions:
  - "A capture_failed page logs its single not-delivered line in the except arm (the ALRT-04 pin wants an ERROR there); _settle stays quiet for it."
  - "The confirmation task and its callback are created outside both Sentry scopes, so the not_confirmed line cannot join the alert's issue."
metrics:
  duration: about 30 min, including waits on the heavy-command lock
  completed: 2026-12-22
actuals:
  tokens: 35200
  tasks: 3
  commits: 11
commits: 11
plan_head_before: e4c45f56d63dba23e97fe775339455502301deb2
plan_head_after: 5c6d215160bc7db13ea2bd7bf5f7e4d9c3bcf462
---

# Phase 304 Plan 05: Python ops alerts through Sentry only, credited by confirmation

The founder-email POST is gone from `ops_alert`, and a page now counts as delivered only when
Sentry answered that event's envelope with a 2xx.

`commits: 11` is `git rev-list --count plan_head_before..plan_head_after`. Other executors
(304-01, 304-02) committed into the same branch in between. This plan's own commits are the four
below plus the two docs commits for this summary.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 | ec2807835 | feat(304-05): acknowledge each Sentry event the server answered 2xx |
| 2 | aecd11176 | feat(304-05): credit an ops page by Sentry's confirmation and remove the email POST |
| 3 | 8326c35e3 | test(304-05): drive the ops-alert callers with confirmed and unconfirmed sends |
| 3 | 5c6d21516 | test(304-05): search for the reason the throttled capture now logs |

## Verification

Local venv: sentry-sdk 2.71.0. CI installs 2.73.0.

- Task 3 pytest command (nine files): `349 passed, 1 warning in 18.01s` (the warning is pandera's).
- `mypy --strict` on `services/ops_alert.py services/sentry_ack.py sentry_init.py`:
  `Success: no issues found in 3 source files`.
- Task 1 also ran `test_sentry_transaction_redaction_170_1.py` and `test_csv_fault_capture_170_1.py`.
- `ruff check` on the ten files: 4 F401 findings in `test_mt5_outage_alert.py` and
  `test_mt5_validation_liveness.py`, all four present at `e4c45f56d`. Not fixed.
- `grep -ci "email\|httpx" services/ops_alert.py` = 0; `grep -ci email sentry_init.py` = 0.
- `_sentry_credited_at[` is assigned in one place (`_settle`).
- The plan's wording search over its ten files prints nothing; so does the search for the three
  removed function names over `analytics-service`.

After the fix in `5c6d21516` (one assertion in the two-rows scrub test searched for log text that
no longer exists, so it could not fail), `test_mt5_validation_liveness.py` alone: `64 passed`.

RED before implementation:

- Task 1: collection error, `ImportError: cannot import name 'sentry_ack' from 'services'`.
- Task 2: `2 failed, 33 passed, 41 errors`.

## PROOF-01 neuters

Each: `cp` out, edit, run, `cp` back, `cmp` (all reported identical). Command form, from
`analytics-service/`, inside `lockf -k /tmp/quantalyze-heavy.lock`:
`python -m pytest <file> -k <expr> -q -p no:cacheprovider`.

**1. Record the id whatever the status** (`services/sentry_ack.py`:
`if envelope is None or not 200 <= response.status < 300:` became `if envelope is None:`).
`tests/test_sentry_ack.py -k never_acknowledge`

```
RED   FAILED tests/test_sentry_ack.py::test_a_500_a_429_a_network_error_and_a_client_side_drop_never_acknowledge[http_500]
      FAILED tests/test_sentry_ack.py::test_a_500_a_429_a_network_error_and_a_client_side_drop_never_acknowledge[http_429]
      2 failed, 2 passed, 5 deselected in 9.07s
GREEN 4 passed, 5 deselected in 13.66s
```

**2. Delivered without confirmation** (`services/ops_alert.py`: inserted
`_settle(key, now, delivered, None)` and `return delivered` before the confirmation task).
`tests/test_ops_alert.py -k an_unconfirmed_capture_is_not_delivered`

```
RED   E       assert True is False
      FAILED tests/test_ops_alert.py::test_an_unconfirmed_capture_is_not_delivered_releases_the_window_and_leaves_no_credit
      1 failed, 47 deselected in 13.41s
GREEN 1 passed, 47 deselected in 13.56s
```

**3. Stamp the credit at capture time** (inserted `if reason is None: _sentry_credited_at[key] = now`
before `if event_id is None or reason is not None:`). Same test.

```
RED   E       AssertionError: the retry could not be credited
      E       assert False is True
      1 failed, 47 deselected in 13.82s
GREEN 1 passed, 47 deselected in 13.64s
```

**4. Remove the breadcrumb clearing** (deleted `isolation.clear_breadcrumbs()`).
`tests/test_ops_alert.py -k do_not_ride_along_as_breadcrumbs`

```
RED   E       assert 'PLANTED-breadcrumb' not in "{'values': ...data': {}}]}"
      FAILED tests/test_ops_alert.py::test_earlier_log_lines_do_not_ride_along_as_breadcrumbs
      1 failed, 47 deselected in 14.20s
GREEN 1 passed, 47 deselected in 13.68s
```

Two further checks, not asked by the plan. They are informal: the command and the GREEN line were not kept, and no success criterion rests on them.

- Confirmation task created inside a scope with fingerprint `["ops_alert", "neuter"]`:
  `AssertionError: the diagnostic joined the alert issue: ['ops_alert', 'neuter']`, then green.
- Rewritten held-notice tracker test, with `_RECOVERED_IN_FLIGHT` removed from the durable-read
  skip in `services/mt5_outage_alert.py`: `AssertionError: paged 2 times, expected 1`, then green.

## Deleted tests (subject gone with the POST)

All in `tests/test_ops_alert.py` unless named.

| Test | Why the subject is gone |
| ---- | ----------------------- |
| test_page_posts_the_documented_body | no body is posted |
| test_a_failed_email_with_a_sentry_event_still_spends_the_window | no email; a confirmed page holding its window is pinned by the suppressed-repeat tests |
| test_a_delivered_email_with_no_sentry_event_still_spends_the_window | email can no longer deliver |
| test_a_raising_email_with_no_sentry_event_releases_the_window | no email; the no-event-id test covers the release |
| test_an_unset_service_key_with_no_sentry_event_releases_the_window | the service key is no longer read |
| test_a_502_answer_is_logged_by_status_and_page_returns | no HTTP status exists |
| test_a_non_allow_listed_app_url_refuses_the_post_and_names_only_the_variable | no URL, no allow-list |
| test_the_default_and_the_explicit_allow_listed_origin_are_accepted | no URL |
| test_redirects_are_never_followed_and_a_3xx_is_a_logged_failure | no request to redirect |
| test_an_unset_service_key_skips_the_post_with_an_error | no POST |
| test_the_service_key_is_only_ever_in_the_authorization_header | no request carries the key |
| test_a_page_whose_email_was_accepted_reports_delivered | email can no longer deliver |
| test_a_page_with_no_sentry_event_and_a_502_reports_not_delivered | no email status; the no-event-id test covers the outcome |
| test_a_page_with_no_sentry_event_and_a_401_reports_not_delivered | same |
| test_a_sentry_event_alone_reports_delivered_even_when_the_email_fails | replaced by "delivered once Sentry confirmed it" |
| test_a_recovered_notice_is_delivered_by_the_founder_email_alone | email can no longer deliver |
| test_an_outage_taken_by_sentry_is_decided_without_waiting_on_the_email | the decision now waits for the confirmation by design (D-06) |
| test_d16_a_recovered_notice_taken_by_sentry_is_decided_without_waiting_on_the_email | same |
| test_a_recovered_notice_with_no_sentry_event_still_waits_for_the_founder_email | email can no longer deliver |
| test_an_unschedulable_email_reports_by_sentry_alone | merged into the unschedulable-confirmation test |
| test_prober_cadence_alert.py::test_the_email_post_never_logs_or_bodies_the_service_key | no POST; the log and capture key test stays |

The other removed names are rewrites under a new name (email failure became an unconfirmed or
raising send). `test_the_founder_email_post_has_a_total_deadline` became
`test_the_delivery_wait_outlasts_the_confirmation_wait`.

## Deviations from Plan

**1. [Rule 1] D-08 shows in four window tests.** A same-cause outage that re-opens inside the
rule's interval is not delivered, so its window is released and it re-captures on every reading.
The four tests had relied on the email to keep that window spent. Two now count captures, and the
two that need a delivered new incident give each incident its own cause
(`a_sustained_outage_still_pages_once_an_hour...`, `a_suppressed_outage_does_not_re_arm_recovery`).
This is also what production does today with the email failing.

**2. [Rule 1] The held-notice tracker test changed premise.** An inside-interval capture is now
settled at once, so it is never "held". Renamed to
`test_a_recovered_notice_awaiting_confirmation_is_held_and_a_second_healthy_reading_adds_no_duplicate`;
the pending outcome comes from a gated confirmation, the assertions are kept.

**3. One path logs a different line.** If the confirmation task cannot be created, the window is
released and the one ERROR line is the outer `ops_alert: page failed (exc_class=...)`, not the
not-delivered wording.

**4. Added beyond the named tests:** a transaction envelope is not recorded; the not_confirmed
line stays outside the alert's scope.

**5. Branch.** Commits are on `phase-304-sentryalerts`, as the caller directed, not on a per-agent
branch.

## Known limits and not proven

- The `_handle_response` override ran on sentry-sdk 2.71.0 only. CI (2.73.0) is the proof there.
- No real event was sent. Delivery to a human still depends on a Sentry rule.
- The credit stamp is now written on confirmation. A recovery followed by a same-cause relapse
  within the few seconds before that confirmation would find no stamp and could be credited
  although the rule throttles it.
- The scrub-row outage page still does not await its outcome (D-16, plan 304-06).
- Full Python and vitest suites not run locally.

## Known Stubs

None.

## Self-Check: PASSED

- FOUND: analytics-service/services/sentry_ack.py, analytics-service/tests/test_sentry_ack.py
- FOUND: ec2807835, aecd11176, 8326c35e3, 5c6d21516 (ancestors of HEAD)
