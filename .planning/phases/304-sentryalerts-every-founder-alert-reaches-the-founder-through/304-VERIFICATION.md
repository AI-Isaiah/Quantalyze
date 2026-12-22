---
phase: 304-sentryalerts-every-founder-alert-reaches-the-founder-through
verified: 2026-12-22T14:08:03Z
status: gaps_found
score: 5/6 must-haves verified
verified_at_sha: 4fe84abe2cf51c48d2d93f343e3a406ab3addfa8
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
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 5/6
  gaps_closed: []
  gaps_remaining:
    - "SC2: a recovery notice from ops_staleness_check() that Sentry did not take is never re-posted (304-SFH-01)"
    - "SC2: a strategy rejected and resubmitted inside one UTC hour shares a Sentry issue (accepted limit)"
  regressions: []
gaps:
  - truth: "SC2: an alert Sentry did not take stays unspent and is retried"
    status: partial
    reason: "304-SFH-01. A refused cohort_recovered or key_recovered notice is never posted again. It is older than the phase and outside this PR's code: the fix is a migration, which the phase's brief puts in its own PR. No override has been accepted."
    artifacts:
      - path: "supabase/migrations/20261202160000_ops_staleness_delivery_and_episodes.sql"
        issue: "ops_staleness_check() closes the episode on the tick it posts the recovery, and reads v_prev_failed for cohort_outage and key_outage only"
    missing:
      - "A migration PR that re-posts a failed cohort_recovered or key_recovered, or an override accepted by the founder"
  - truth: "SC2: an alert inside the rule's action interval is never recorded as delivered"
    status: partial
    reason: "A reject and resubmit inside one UTC hour shares a Sentry issue: the rule may send no second mail, and the row is marked sent. The coordinator accepted this limit so that an owner cannot send mail at will. It is not a founder ruling, and no override is recorded."
    artifacts:
      - path: "src/lib/founder-alert.ts"
        issue: "alertKey keys strategy_submitted on the strategy id and the UTC hour"
    missing:
      - "A founder override, or a key per real submission that an owner cannot mint at will"
human_verification:
  - test: "CI on the PR head SHA"
    expected: "Green with the expected check count, including founder-alert.test.ts and test_sentry_ack.py"
    why_human: "Local runs used @sentry/nextjs 11.8.0 (package.json: ^11.28.0) and sentry-sdk 2.71.0 (pinned 2.73.0)"
  - test: "Create the Sentry rule 'Founder alert (304)' before the merge"
    expected: "Rule exists with the fields listed under Human Verification Required"
    why_human: "Sentry configuration; no rule filters on founder_alert yet"
  - test: "Ops drill after the deploy"
    expected: "Route answers 200 and the mail from rule 1369443 arrives"
    why_human: "Real Sentry delivery"
  - test: "One marked test lead after the deploy"
    expected: "Mail arrives; the lead has notify_succeeded_at and no notify_error"
    why_human: "Real Sentry delivery from a deployed Vercel route"
  - test: "Open the lead's Sentry event"
    expected: "No request, user or breadcrumbs; readable issue title and mail subject"
    why_human: "The title of a logentry event is unproven"
---

# Phase 304: SENTRYALERTS Verification Report

**Phase Goal:** Sentry is the only channel for alerts to the founder, and it cannot lose an alert quietly.
**Status:** gaps_found
**Re-verification:** Yes, delta `149560252..4fe84abe2` (previous: gaps_found, 5/6)

## Goal Achievement

### Success criteria

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | No path emails the founder an alert; each alert A2 to A9 has its event and tag proven | VERIFIED | Only two Resend importers remain: `src/lib/email.ts` (mail to others) and the LP route (success report). The ops-alert route, founder notifiers, `notify-admin` and `email-skip.ts` are gone. No SQL or workflow file calls the removed route or sends mail. Each kind has a route test plus the helper's real-SDK "every kind" test; A7 is also end to end. A1 keeps `ops_alert_event`, the tag rule 1369443 filters on. |
| 2 | A refused alert is unspent, retried and logged, with tests on both sides | FAILED (partial) | Holds and is tested for no client, beforeSend drop, 500, 429 and transport failure (TS), and for no event id, 500, 429, network error, drop and inside-interval (Python). Two exceptions remain: `304-SFH-01`, and a resubmission inside the same UTC hour (accepted limit). |
| 3 | No event carries a database error, name, email, message text, account number or secret | VERIFIED | zod drops unlisted keys; both scopes are new; planted body, cookie, header, user, breadcrumb and free-text values are absent from the wire. Python detail builders use closed values; tests plant account number, server name, path and breadcrumb. |
| 4 | Mail to others is unchanged, and CONTEXT inventories every sender | VERIFIED | `send()` differs only by the removed `throwOnSkip`. Two audit-trail tests use another helper as the carrier with the same assertions; the removed tests covered removed founder code. All `email.ts` exports and the LP report are in the inventory. |
| 5 | Both TODOS entries and pointers are gone; rule and delivery test are listed | VERIFIED | Outside `.planning/` only historical CHANGELOG lines name them. The founder-ops item is rewritten. `304-07-SUMMARY.md` holds the rule and the delivery test. |
| 6 | PROOF-01 records | VERIFIED | `304-01-SUMMARY.md` records 8, 9 and the correction to 9 cover the later gates. `304-03-SUMMARY.md` says what its `...` prefixes stand for. The two informal checks in `304-05-SUMMARY.md` are marked as carrying no criterion. |

**Score:** 5/6

### Open: SC2, `304-SFH-01`

Criterion 2 as worded covers it. A recovery notice is one of the founder alerts the goal names ("ops outages and recoveries"), and the criterion says an alert Sentry did not take "stays unspent and is retried". Here the analytics route answers 503 and logs an error, so the notice is not answered as delivered, but the SQL function has already closed the episode and never posts the recovery again. Checked in the latest definition, migration `20261202160000`.

This is separate from the code in this PR: the gap is older than the phase, the fix needs a migration, and the phase's brief puts any migration in its own PR. It is booked in `TODOS.md`. No later phase in `ROADMAP.md` names it, so it is not marked deferred. It stays open until that PR ships or the founder accepts an override. No override is recorded.

Also noted, from `304-06-SUMMARY.md`: the `mt5_server_clock` / `reading_insert_failed` page ignores its outcome and is sent only on a job's final attempt, so a refusal is re-sent only if a later job fails the same way.

### Strategy resubmission

`alertKey` keys `strategy_submitted` on the strategy id plus the UTC hour. A resubmission in a later hour is its own Sentry issue and mails again. Repeated calls and replayed finalizes inside one hour share the issue.

**Accepted limit, open under SC2:** a reject and resubmit inside the same UTC hour share one issue, so the second mail may not be sent although the row is marked `sent`. The coordinator accepted this. It is not a founder ruling.

`notify-submission` now raises the alert only for an owned strategy in `pending_review`. No real submission path lost its alert:

- Its one caller is `StrategyActions.handleSubmitForReview`, which awaits the status write before it posts. A failed write leaves no submission and now raises nothing.
- Both wizard arms and the CSV route alert directly and do not use this route.
- The route tests raise for `pending_review` and raise none for `draft`, `published`, `archived`, `private` or a foreign strategy.

**PROOF-01, correction to record 9.** Both halves were re-run. With the status check widened to any status: `4 failed | 52 passed (56)` on the four named arms. With a key per call: `2 failed | 54 passed (56)` on the two named arms. Both restored from byte backups, `cmp` identical.

`304-SECURITY.md` observation O-1 describes `149560252` (one issue per submission, no status check) and is out of date at this commit.

### Advisory (New Scope, Unevidenced)

None.

### Artifacts and key links

`verify.artifacts` and `verify.key-links` pass for all seven PLANs (13/13 artifacts, 12/12 links). No PLAN declares prohibitions or `<human-check>` blocks.

### Data flow

The stored row's columns and `queued` / `sent` values fit `notification_dispatches` in `baseline.sql`. The sweep is reached from `/api/cron/flag-monitor`, scheduled `*/15` in `vercel.json`, ahead of every early return. The Python transport is wired by `transport=AckingHttpTransport` in `sentry_init.py`. No insert was run against a real database.

### Behavioral checks

| Run | Result |
|-----|--------|
| vitest, 15 named files | 566 passed |
| pytest, 11 named files | 381 passed at `4818580c8`; no Python file changed since |

Full suites, coverage, mypy, tsc, lint and the SQL gates were not run here.

### Probe execution

No probe is declared for this phase.

### Requirements coverage

The phase has no requirement IDs.

### Anti-patterns

No debt marker on any added line. The one `TBD` in a modified file (`csv-validate-route.test.ts`) is a test value in a comment, not a marker.

| File | Finding | Severity |
|------|---------|----------|
| `founder-lp-report/route.ts` | A Resend `{ error }` answer, or a throw from the admin client or readiness check, raises no alert (predates the phase; `{ error }` needs a configured Resend key) | Warning |
| `founder-alert.test.ts` | No committed test pins the sweep's split at the first colon: with `lastIndexOf` the committed helper tests stayed green at `149560252`; no sweep test has changed since | Info |
| `304-REVIEW.md` IN-02 to IN-07 | LOW and Info, recorded there | Info |

## Human Verification Required

1. **CI on the head SHA.** Green with the expected check count. It is the first run on the pinned Sentry SDK versions.
2. **Create the rule before the merge.** An accepted alert with no rule is never repeated.
   - Name: `Founder alert (304)`
   - Triggers, any of: first seen, regression, every event
   - Filter, all of: tag `founder_alert` is set
   - Environment: production. Frequency: 60 minutes
   - Action: email to issue owners, fallthrough to active members
   - Source: the same project issue stream as rule 1636713. No existing rule changes.
3. **Ops drill after the deploy.** `POST /api/prober-cadence-alert` on the analytics service, with its service key, body `{"cron_name":"drill","gap_minutes":1,"ceiling":"00:00:00","detected_at":"<now, ISO>"}`. Expected: 200, the mail from rule 1369443, and no "the page is not delivered" line in the analytics log. A 503 means Sentry did not confirm it.
4. **Marked test lead.** Submit one through `/for-quants`. Expected: a mail titled "New request-a-call lead"; the lead has `notify_succeeded_at` set and `notify_error` empty; its `notification_dispatches` row is `sent`.
5. **Open that event.** No request, user or breadcrumbs.

The founder questions Q1 to Q3 in `304-07-SUMMARY.md` are open and do not affect this verdict.

## Records update 2026-12-22 (after this report; status unchanged)

- #1574 merged on 2026-12-22 as v0.133.162.28 (`da6192af7`), with 30 of 30 checks green on its head. Human item 1 is met.
- Item 2: the Sentry rule "Founder alert (304)" exists.
- Item 4, partly: a marked test lead was submitted on production at 15:05Z. Sentry accepted the event in under a second, the `notification_dispatches` row went to `sent`, and the rule fired at 15:05:37Z. The main session took these readings; they were not repeated here. **Arrival of the mail in the founder's inbox is not confirmed.**
- Item 3, the ops drill through `/api/prober-cadence-alert`, was not run. No result is recorded for item 5.
- Both SC2 gaps stay open, so the status stays `gaps_found`. `304-SFH-01-STALENESS-RECOVERY-NOT-REPOSTED` is in `TODOS.md` and needs a migration in its own PR.

## Records update 2026-12-22, second (`304-SFH-01` built; status unchanged)

- Migration `20261222180000_ops_staleness_recovery_repost.sql` makes `ops_staleness_check()` post a refused `cohort_recovered` or `key_recovered` notice again until one is delivered. An accepted notice is not repeated, and a new outage pages as before. Arms R1 to R7 of `supabase/tests/test_ops_staleness_check.sql` hold this; R1 is RED on the definition before it.
- The `TODOS.md` entry `304-SFH-01-STALENESS-RECOVERY-NOT-REPOSTED` is deleted in the same PR.
- **Not claimed here:** the migration's PROD apply, and a refused recovery seen re-posted on PROD. Neither was read when this note was written.
- The other SC2 gap (a reject and resubmit inside one UTC hour share a Sentry issue) and the open human items are unchanged, so the status stays `gaps_found`. The phase was not re-verified.

---

_Verified: 2026-12-22T14:08:03Z_
_Verifier: Claude (gsd-verifier)_
