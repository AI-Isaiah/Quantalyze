---
phase: 304-sentryalerts-every-founder-alert-reaches-the-founder-through
verified: 2027-01-02T16:27:00Z
status: gaps_found
score: 5/6 (criterion 2 open)
verified_at_sha: 504018bece0a38e61ae612c724efdab28fe78839
drift_subjects:
  - src/lib/founder-alert.ts
  - src/lib/email.ts
  - src/lib/for-quants-leads-admin.ts
  - src/app/api/account/deletion-request/route.ts
  - src/app/api/admin/notify-submission/route.ts
  - src/app/api/cron/flag-monitor/route.ts
  - src/app/api/cron/founder-lp-report/route.ts
  - src/app/api/for-quants-lead/route.ts
  - src/app/api/intro/route.ts
  - src/app/api/strategies/csv-finalize/route.ts
  - src/app/api/strategies/finalize-wizard/route.ts
  - analytics-service/sentry_init.py
  - analytics-service/services/sentry_ack.py
  - analytics-service/services/ops_alert.py
  - analytics-service/services/mt5_validation_liveness.py
  - analytics-service/routers/cron.py
  - supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql
  - supabase/tests/test_ops_staleness_check.sql
  - analytics-service/services/job_failure_alert.py
  - analytics-service/services/job_worker.py
  - analytics-service/routers/process_key.py
  - docs/runbooks/sentry-triage.md
behavior_unverified: 0
overrides_applied: 2
overrides:
  - must_have: "SC2: a capture inside the rule's action interval is never recorded as delivered, for a strategy rejected and sent in again within the same hour"
    reason: "The founder accepts that such a resubmission may bring no second email. The planned alerts list in the admin overview will show it until it has been reviewed."
    accepted_by: "founder"
    accepted_at: "2026-12-30"
  - must_have: "SC2: a second failed-calculation alert inside the rule's action interval is never answered as delivered, and an alert Sentry refused is sent again"
    reason: "The founder accepts that several calculations failing within the same hour may bring only one email, and that an alert Sentry does not accept is not sent again. The planned alerts list in the admin overview is meant to show failures without relying on email; it is not live yet."
    accepted_by: "founder"
    accepted_at: "2026-12-30"
re_verification:
  previous_status: passed
  previous_score: 6/6
  gaps_closed:
    - "SC2: the same-hour strategy resubmission (founder override, 2026-12-30)"
    - "SC6: the follow-up's gates are recorded in 304-07-SUMMARY.md"
    - "SC2: failed-calculation alerts since Phase 306 (founder override, 2026-12-30)"
  gaps_remaining:
    - "SC2: a coin_not_counted page that Sentry refuses is never sent again"
    - "SC2: a process_key_audit page that Sentry refuses holds back the next one for an hour"
  regressions: []
gaps:
  - truth: "SC2: an alert Sentry did not take stays unspent and is retried"
    status: partial
    reason: "Two callers of ops_alert.page spend their own once-only mark before the page is sent and ignore its delivery outcome. The founder overrides of 2026-12-30 do not cover them."
    artifacts:
      - path: "analytics-service/services/job_worker.py"
        issue: "_record_nav_mark_refusal stores the coin before the page; the coin_not_counted call ignores the outcome, so the next night finds the coin stored and says nothing"
      - path: "analytics-service/routers/process_key.py"
        issue: "_alert_audit_write_failed sets _audit_alert_at before the page and ignores the outcome, so a refused alert is not retried for an hour"
    missing:
      - "Spend the once-only mark only when await_delivery answers True, with a test per place that is red on the old code"
---

# Phase 304: SENTRYALERTS Verification Report

**Status:** gaps_found (5/6, criterion 2 open)
**Verified:** 2026-12-30 on origin/main at `b4f778ab8` by the agent that prepared the closing records, who judged it passed. An independent check on 2027-01-02 at `504018bec` did not confirm criterion 2, and this report follows that check. Production and Sentry were not read.

## Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | No path emails the founder an alert; each alert gives one tagged event, proven by a test | VERIFIED | The only Resend importers are `src/lib/email.ts` (mail to others) and the LP report route (the report itself). `founder-alert.test.ts` and the route tests pass. Kinds added since are in `docs/runbooks/sentry-triage.md`: `process_key_failed`, `intro_accepted` and `factsheet_prices_stale`. `process_key_no_attempts` is gone (Phase 306). |
| 2 | An alert Sentry did not take, or one inside the rule's interval, is never answered as delivered; it is retried and logged | FAILED (partial) | `304-SFH-01` stays closed: `ops_staleness_check()` re-posts a refused recovery. Two cases are accepted by the founder (2026-12-30, below). Two more are open: `coin_not_counted` and `process_key_audit` (below). |
| 3 | No event carries a database error, a name, an email, message text, an account number or a secret | VERIFIED | Closed field sets in `founder-alert.ts`; its tests feed such values in and assert they are absent. |
| 4 | Mail to others unchanged; every sender inventoried | VERIFIED | `email.ts` gained only `isEmailConfigured()` since the phase shipped. |
| 5 | Both TODOS entries gone; rules and delivery test listed | VERIFIED | Neither id is in `TODOS.md`. `304-07-SUMMARY.md` lists the rule and the test. |
| 6 | PROOF-01, recorded in a plan SUMMARY | VERIFIED | `304-07-SUMMARY.md` now records R1 to R7 and the two Python gates. Reproduced in part here (below). |

## Criterion 2

**Open: `coin_not_counted` (Phase 308).** The derive calls `_record_nav_mark_refusal` in `services/job_worker.py`, which stores the coin and answers whether it is new. Only then is the page sent, and its outcome is ignored. If Sentry refuses it, the next night finds the coin stored, so the admin is never told.

**Open: `process_key_audit` (Phase 306).** `_alert_audit_write_failed` in `routers/process_key.py` sets its hourly stamp before it sends, and ignores the outcome. A refused alert blocks the next one for an hour, although audit writes may go on failing.

**Same shape, read from the code and not judged: `daily_prices`.** `check_daily_prices` ignores the outcome, and a day on which sources disagree is reported only while it is not stored or is yesterday. A refused page for a day that was stored the same night is not sent again.

**Overridden for strategies.** Asked on 2026-12-30: "If you reject a strategy and the team sends it in again within the same hour, you may not get a second email. Is that fine? The planned alerts list in your admin overview will show it until you've reviewed it." The founder answered: "Yes, that's fine (Recommended)".

**Overridden for failed calculations.** `ops_alert.page(..., every_event=True)`, called by `services/job_failure_alert.py` and `routers/process_key.py`, answers a capture inside the rule's 60 minutes as delivered. The override covers the job-failure alert only. `test_every_event_inside_the_rule_interval_is_delivered_and_logs_no_not_delivered_line` pins that on purpose. A job-failure alert that Sentry refuses is logged and not sent again. The events themselves are in Sentry; what can be missing is the second email. That contradicts the criterion as worded. The founder was asked on 2026-12-30: "If several calculations fail within the same hour, you may get only one email for them. And if Sentry doesn't accept an alert, it isn't sent again. Is that fine? The planned alerts list in your admin overview is meant to show failures without relying on email." The founder answered: "Yes, that's fine (Recommended)".

**The alerts list does not do this yet.** It is planned and not live. Until it ships, such a failure can be missing from the mailbox, and a refused alert is only in the service's log.

## The goal sentence has been overtaken

The goal says Sentry is the only channel for founder alerts. On 2026-12-30 the founder decided that alerts appear in a list in the admin overview, and that Sentry emails only for serious faults. That belongs to Phase 311, whose alert list is built on an unmerged branch and whose narrower email rule is not built. Criteria 1 to 6 describe what 304 shipped and are judged as written. When 311 ships, its records should say that it replaces this sentence.

## Runs on origin/main, 2026-12-30

| Run | Result |
|---|---|
| `python3 -m pytest tests/test_ops_alert.py tests/test_sentry_ack.py tests/test_prober_cadence_alert.py tests/test_mt5_validation_liveness.py tests/test_job_failure_alert.py -q` | `204 passed` |
| Neuter: `_RECOVERY_REPEAT_WINDOW_S` back to `OPS_ALERT_WINDOW_S` in `services/ops_alert.py`; restored, `cmp` identical | RED, `1 failed, 52 passed` |
| vitest, the founder-alert helper, its callers and the email files, one worker | 12 files, `553 passed` |
| `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ops_staleness_check.sql` | `arms: 45/45/0`, `biting: 45`, R1 to R7 red on their own arm, no defects |

The vitest run used the main checkout's installed packages, which differ from main's lockfile. Not run: full suites, tsc, lint, mypy, the full mutation corpus, any Sentry or production read.

Not seen in any record: the scripted ops drill. No criterion asks for it.

## Checked again 2027-01-02, on main at `504018bec`

Criteria 1, 3, 4, 5 and 6 hold. Criterion 2 does not (above), so the phase is open again. New since the last report: the alert source `coin_not_counted` (Phase 308); one open deletion request per account, with the founder alert still sent for each new request; and a wording change in one mail to users (`email.ts`). No path emails the founder an alert. The admin alerts list is still not live.

## Open item: the missing test-lead mail

On 2026-12-22 a marked test lead was sent in. Sentry accepted the event and the rule fired, but no mail arrived. No re-test is recorded: on 2026-12-23 five test submissions each made a Sentry event and the rule fired, but nobody recorded whether the mails arrived. Criterion 2 does not ask for arrival in the inbox, but the goal does in substance. Left to do: send one more marked lead shortly after another founder alert, leave its issue unresolved, and confirm the mail.

## The report of 2026-12-22, kept as lineage

**Phase Goal:** Sentry is the only channel for alerts to the founder, and it cannot lose an alert quietly.
**Status:** gaps_found (4/6)
**Re-verification:** Yes, at `6a772e2c8` (v0.133.162.35), after #1574 (`da6192af7`) and #1578 (`8ed26bc3e`)

### Lineage

- 2026-12-22 14:08Z, at `4fe84abe2`: gaps_found, 5/6. SC2 open twice (`304-SFH-01`; the same-hour resubmission). Human items: CI, the Sentry rule, ops drill, marked test lead, event inspection.
- 2026-12-22 records notes (not re-verified): #1574 merged with 30 of 30 checks green on its head; the rule exists; the test lead was accepted by Sentry, arrival unconfirmed; `304-SFH-01` built.

### Success criteria

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | No path emails the founder an alert; each alert gives one tagged event, proven by a test | VERIFIED | The only Resend importers are `src/lib/email.ts` (mail to others) and the LP route (the report). No SMTP in the analytics service. All founder alerts go through `sendFounderAlert` or `ops_alert.page`; their tests pass. |
| 2 | An alert Sentry did not take is never recorded or answered as delivered; it is retried and logged; tests on both sides | FAILED (partial) | `304-SFH-01` is closed. One case remains: the same-hour resubmission. |
| 3 | No event carries a database error, name, email, message text, account number or secret | VERIFIED | `founder-alert.ts` unchanged since the last verdict; its real-SDK tests pass. The follow-up adds no field to any event. |
| 4 | Mail to others unchanged; CONTEXT inventories every sender | VERIFIED | `email.ts` unchanged since `da6192af7`. |
| 5 | Both TODOS entries and pointers gone; rules and delivery test listed | VERIFIED | Neither id, nor `304-SFH-01`, is in `TODOS.md`. Outside `.planning/` only CHANGELOG history names them. `304-07-SUMMARY.md` lists the rule and the test. |
| 6 | PROOF-01, recorded verbatim in the plan SUMMARY | FAILED (partial, records only) | Holds for the seven plans. Not recorded for the follow-up's gates. |

### SC2

**Closed: `304-SFH-01`.** Migration `20261222180000` makes `ops_staleness_check()` hold a refused `cohort_recovered` or `key_recovered` as owed and post it again. `ops_alert.py` shortens the recovery hold to 58 minutes, so the next hourly notice is not answered delivered without being sent. Verified here:

- The SQL gate on a throwaway cluster: 45 arms, 45 biting, R1 to R7 each red on its own neutered copy with its arm named first, no defects.
- With the hold put back to one hour, `test_a_second_recovery_one_hourly_tick_later_is_never_swallowed` fails.
- With a refused recovered page keeping its window, the `[recovered]` case of the cadence-route 503 test fails.

A refused recovery seen re-posted on PROD has not been reported. The criterion asks for tests, so that does not hold it open.

**Open: the same-hour resubmission.** An admin rejection sets the strategy back to `draft`; the owner can submit again. Inside the same UTC hour the fingerprint is the same, so the rule may send no second mail, and `markDelivered` records the row `sent`. That is the criterion's third case as worded. It is narrow (an admin made the rejection, and the strategy is in the admin queue), but only an override can waive it.

If the founder accepts it, this is the override to add (not recorded here):

```yaml
overrides:
  - must_have: "a capture inside the rule's action interval is never recorded as delivered"
    reason: "A strategy rejected and resubmitted inside one UTC hour shares one Sentry issue, so an owner cannot send mail at will."
    accepted_by: "<founder>"
    accepted_at: "<ISO timestamp>"
```

Read from the code, not counted as gaps:

- An ops outage that Sentry refused and that clears before the next reading is not sent again. It is not recorded as delivered. This is the known limit in the `ops_alert.py` docstring.
- `mt5_server_clock` / `reading_insert_failed` pages only on a job's final attempt, so a refusal is re-sent only if a later job fails the same way.
- Info: a new failing key tag that appears within 62 minutes of a delivered key-outage page is suppressed and answered delivered. It needs two `cron_sync` heartbeats that close together, and that sync is daily.

### SC6

No code change is needed. Add a SUMMARY record (for example `304-08-SUMMARY.md`) with edit, command, RED and GREEN for each follow-up gate:

- R1 to R7: the edits are the `RED-UNDER-M` objects in the gate; the command is `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ops_staleness_check.sql`. The runner prints only `RED (identity ok)`, so each `TEST FAILED` line must be captured from the neutered copy.
- Second recovery: edit `(now - at) < _RECOVERY_REPEAT_WINDOW_S` to `(now - at) < OPS_ALERT_WINDOW_S`; command `pytest tests/test_ops_alert.py -k second_recovery`; RED `E       assert True is False`, `1 failed, 48 deselected`.
- Cadence route: edit `_settle` to call `_release_window` only when `key[2] != "recovered"`; command `pytest tests/test_prober_cadence_alert.py -k answers_503_when_the_page_is_not_confirmed`; RED `E       AssertionError: assert 503 == 200`, `1 failed, 1 passed, 24 deselected`.
- GREEN for both, after `cp` back and `cmp` identical: `-k 'second_recovery or answers_503_when_the_page_is_not_confirmed'` on both files, `3 passed, 72 deselected`.

### Regressions since `da6192af7`

None found. No TypeScript alert file changed. The Python changes are the recovery hold and docstrings. Phase 303's `sanitize_user` deletes `notification_dispatches` rows by the erased user's email; founder-alert rows use `sentry` as recipient, so they are untouched.

### Production facts

Reported by the main session on 2026-12-22/23. None was read by this verification.

- Migration `20261222180000` is on PROD: new body confirmed, `authenticated` cannot execute it, the 17:40Z and 18:40Z ticks were ok with `owed: []`.
- The founder confirmed that the mail for `founder_alert=process_key_no_attempts` (event 15:00:22Z) arrived at 15:03Z. The new rule reaches the founder.
- The marked test lead (event 15:05:28Z, accepted, row `sent`, rule fired 15:05:37Z) did not arrive as a mail. Its issue was resolved 43 s after the event.
- Ops alerts arrived in both directions, including a recovered email at 22:26Z.
- The scripted ops drill and the inspection of the lead's event were not reported.

### Open items that gate no criterion

- **The missing test-lead mail.** The likely reason is that Sentry holds a second alert briefly and drops a resolved issue. This is an inference, not a measurement. No criterion asks for inbox arrival, so it does not hold the phase open. It does bear on the goal's wording: Sentry answered 2xx, the row says `sent`, no mail came, and nothing in the system noticed. Recommended: submit one more marked lead shortly after another founder alert, leave the issue unresolved, and confirm the mail. If it arrives, note in `docs/runbooks/sentry-triage.md` that a fresh founder-alert issue must not be resolved; the runbook does not say so now. If it does not arrive, the goal is not met and needs its own work.
- **Ops drill.** Not run. Real ops mails cover the path it would exercise.
- **Event inspection.** Not reported. SC3 is proven by test. The readable title of a live event stays unconfirmed.
- **LP report** (warning, older than the phase): a Resend `{ error }` answer, or a throw from the admin client or readiness check, raises no alert. The former needs a configured Resend key.

### Checks run

| Run | Result |
|-----|--------|
| pytest, 11 alert files, from `analytics-service/` | 383 passed |
| vitest, 14 alert, floor and ADR files | 688 passed |
| Mutation runner on the staleness gate (diagnostic mode, exits 2 by design) | `arms: 45/45/0`, `biting: 45`, no defects |
| Two Python neuters, byte backup, `cmp` | both red, then 3 passed |
| GitHub check runs on `8ed26bc3e` and on `6a772e2c8` | each 34 success, 3 skipped |

Not run here: full suites, coverage, mypy, tsc, lint, the full mutation corpus, the other SQL gates.

### Records update 2026-12-23 (after this report; status and score unchanged)

- **SC6:** the record this report asks for now exists, in `304-07-SUMMARY.md` under "Follow-up PR #1578: PROOF-01 record". R1 to R7 were re-run one lane each, all RED on their own arm, and GREEN on the unedited bytes. The verifier has not re-judged SC6.
- **SC2 stays open.** It needs the founder's answer on the same-hour resubmission, or a code change. Nothing else holds the phase.

---

_Verified: 2026-12-22T22:51:42Z (2026-12-23 SAST)_
_Verifier: Claude (gsd-verifier)_
