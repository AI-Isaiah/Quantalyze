# Phase 304: SENTRYALERTS — Context

**Gathered:** 2026-12-22
**Status:** Ready for planning
**Mode:** Smart discuss, run by the phase agent. The founder was not asked anything in this session. The rulings below were given to the coordinating session and are quoted from it. Everything under "Agent decisions" is the phase agent's own choice inside those rulings.

<domain>
## Phase Boundary

Sentry becomes the only channel for alerts to the founder. The founder-alert email path is removed. Every founder alert becomes one deliberate, tagged Sentry event, and an alert Sentry did not take is retried and logged, never counted as delivered.

Out of scope: mail to allocators, managers and leads, the LP report's own content, Sentry rule changes (the main session does those), and anything that needs a migration. No migration is needed.
</domain>

<rulings>
## Founder rulings (verbatim)

- 2026-12-14: "I will not use resend".
- 2026-12-14, choice made: "Sentry is the channel (Recommended)": remove the founder-alert email path; each founder alert becomes one deliberate Sentry event with a Sentry alert rule that notifies the founder; to be booked as a v1.25 phase.
- 2026-12-22, asked which channel should replace email for alerts: "sentry".

### Two rulings on criterion 2, 2026-12-30 (quoted from the main session's decision log)

- 21:00Z: `304 "Yes, that's fine" (no 2nd mail on same-hour resubmission; override)`. Scope: a strategy that is rejected and sent in again within the same hour (D-03, the UTC-hour key) may bring no second email. Nothing else.
- 21:16Z: `304 one email for several failures in an hour + no resend of a refused Sentry alert = "Yes, that's fine"`. Scope: the question was about calculations that fail (`compute_job`, `services/job_failure_alert.py`). Several within an hour may bring one email, and a refused one is not sent again.

Neither ruling is read as covering `coin_not_counted` or `process_key_audit`: the founder was not asked about them (main session, 2027-01-02). The questions as they were put are in `304-VERIFICATION.md`.
</rulings>

<inventory>
## Mail inventory, measured at HEAD d32b86e25

### Founder alerts: become Sentry events

| # | Sender | Trigger | Becomes |
|---|---|---|---|
| A1 | `analytics-service/services/ops_alert.py` `page` → POST `/api/cron/ops-alert` | outage or recovery of an ops source | the Sentry capture `page` already makes; the POST and the route are deleted |
| A2 | `src/app/api/cron/flag-monitor/route.ts` `sendErrorRateAlert` | /process-key error rate over 0.5% | `founder_alert=process_key_error_rate`, level error |
| A3 | same file, WARN branch in `handle` | error rate over 0.25% | `founder_alert=process_key_error_rate_warn`, level warning |
| A4 | same file, `handleZeroDenominator` | no /process-key attempt for more than 2 windows | `founder_alert=process_key_no_attempts`, level warning |
| A5 | `src/app/api/cron/founder-lp-report/route.ts` `dualAlert` / `sendFailureAlert` | the monthly LP report failed | `founder_alert=lp_report_failed`, level error |
| A6 | `src/app/api/for-quants-lead/route.ts` | a request-a-call lead or a contact message | `founder_alert=lead_request_call` or `lead_contact_form`, level warning |
| A7 | `src/app/api/account/deletion-request/route.ts` | a user asks for account deletion | `founder_alert=deletion_request`, level warning |
| A8 | `src/app/api/strategies/finalize-wizard/route.ts` (composite arm) and `src/app/api/admin/notify-submission/route.ts` (`notifyFounderNewStrategy`) | a strategy is submitted for review | `founder_alert=strategy_submitted`, level warning. Two submission paths notify nobody today: the unified single-key arm of finalize-wizard and `src/app/api/strategies/csv-finalize/route.ts`. Both get the same alert when the strategy lands in `pending_review` (D-15) |
| A9 | `src/app/api/intro/route.ts` (`notifyFounderIntroRequest`) | an allocator asks for an introduction | `founder_alert=intro_request`, level warning |
| A10 | `supabase/functions/notify-admin/index.ts` | nothing calls it, and PROD has no edge function deployed (read 2026-12-22) | source deleted, no replacement (A8 and A9 cover both of its types) |

### Not founder alerts: unchanged

| Sender | Goes to |
|---|---|
| `notifyManagerIntroRequest`, `notifyManagerApproved`, `notifyManagerOfAdminIntro` | the manager (the last one copies the founder on a conversation the founder started) |
| `notifyUserSignupApproved` | the approved user |
| `notifyAllocatorIntroStatus`, `notifyAllocatorOfIntroRequest`, `notifyAllocatorOfAdminIntro` | the allocator (the last one copies the founder) |
| `sendAlertDigest` (`/api/alert-digest`) | the portfolio's owner |
| the LP report success email with the PDF | the founder, but it is a report and not an alert |

### Questions for the founder (reported, not decided here)

- **Q1, the LP report.** It can only be delivered by Resend, so it fails every month and will next fail on 1 January at 09:15Z. After this phase that failure is one founder alert. Recommendation: retire the cron.
- **Q2, mail to other people.** None of it is delivered while Resend is unset. Recommendation: decide separately whether those messages move in-app or are removed.
- **Q3, `process_key_no_attempts`.** With no clients, silence on /process-key is normal, so this fires once after every burst of use. Recommendation: remove it until there is traffic.
</inventory>

<decisions>
## Agent decisions

- **D-01: One TypeScript helper.** A new `src/lib/founder-alert.ts` exports one async function that sends one founder alert and returns whether Sentry accepted it. The kinds are a closed union. It sets the tag `founder_alert=<kind>`, a fixed message per kind, a fingerprint, and only typed safe fields (uuids, numbers, a fixed reason token, an admin path). Free text cannot be passed by type, and values are also checked at run time.
- **D-02: Accepted means Sentry answered 2xx.** An event id proves nothing: it is returned even with no client. The helper registers `client.on('afterSendEvent')`, captures, awaits `client.flush(2000)`, and accepts only its own event id with a 2xx `statusCode`. It uses `captureEvent({ logentry: { message } })`, never `captureMessage`, because the SDK's default Dedupe drops a repeated message from the same call site (304-RESEARCH.md Q1). It retries once inside the call unless the answer was a rate limit, then logs at error level. It never throws. Tests use the real SDK with a stubbed transport, because a mocked SDK cannot see Dedupe, scopes or rate limits.
- **D-03: One-shot alerts get their own Sentry issue.** A6 to A9 fingerprint on the row's uuid, so no earlier alert's action interval can swallow them. A8 adds the UTC hour, because one strategy can be rejected and submitted again; a key per call would let an owner send mail at will (amended 2026-12-22 after verification and the coordinator's review). Accepted limit: a reject and resubmit inside the same UTC hour share one issue.
- **D-04: Alerts are stored before they are sent.** For every kind the helper inserts one `notification_dispatches` row first: `notification_type='founder_alert'`, `status='queued'`, `recipient_email='sentry'`, `subject='<kind>:<key>'`, the kind and safe fields in `metadata`. It then sends and marks the row `sent` only after a 2xx. If the insert fails it still sends, and logs at error if Sentry does not take the event either. The 15-minute flag-monitor cron re-sends `queued` founder_alert rows older than 5 minutes (bounded batch, oldest first), stops at the first one Sentry does not take, and never lets a malformed row block the batch. `queued` and not `failed`, because the retention cron deletes non-`queued` rows after 180 days. The update is guarded on `status='queued'`: two overlapping runs may send twice, neither can lose one. The sweep runs after the auth check and before every early return, in its own try/catch. No migration.
- **D-05: Every kind is stored, and repeated readings alert once.** A2 to A9 all use the D-04 row, so a refused alert is retried even after its condition has cleared. The three process_key kinds are re-read every 15 minutes, so each sends only when no row with the same `subject` exists: A2 and A3 key on the UTC hour (one alert per kind and hour while the condition holds), A4 on the last attempt's time (or `never`, one alert per silent episode). No capture can then fall inside the rule's action interval. When an A2 or A3 alert is not yet accepted, the route answers 503. A5 keys on the UTC month plus the correlation id. (Amended 2026-12-22 after the plan check: A2 and A3 stored no row before, so a refused alert was lost once the error rate recovered.)
- **D-06: Python: remove the email half of `page`, keep its contract.** `_post_founder_email`, `_schedule_founder_email`, `_resolve_ops_alert_url` and their constants go. The done-callback structure stays: the background task that used to post the email now confirms the Sentry send. The rule for "delivered" is: an event id, outside the rule's action interval, and confirmed sent. `page` never raises and never makes its caller wait on the network. `await_delivery` keeps its meaning.
- **D-07: Python send confirmation is a per-event acknowledgement.** A small `HttpTransport` subclass records the event id of every envelope answered 2xx (bounded), set through `transport=` in `sentry_init.py`. The background task polls for its own id for at most 10 s. Everything that is not a 2xx never appears, so every loss path reads as not delivered. `flush` is not used: its callback fires after 100 ms and reports slow sends as pending. The credit stamp `_sentry_credited_at` and the `delivered` outcome both move to the confirmation. A test drives the real class so an SDK bump that renames `_handle_response` goes red.
- **D-08: The action interval stays modelled.** `SENTRY_RULE_ACTION_INTERVAL_S` stays 3600 because the live rule 1369443 still has frequency 60 (read 2026-12-22). A capture inside the interval stays unspent and is retried on the next reading, as today. The two error lines behind QUANTALYZE-36 and QUANTALYZE-37 become one line that says the page is not delivered and will be retried, and it no longer mentions an email.
- **D-09: The contract file goes.** With the route gone, `src/lib/ops-alert-contract.ts` and `src/__tests__/ops-alert-contract-parity.test.ts` have no reader and are deleted. The Python source set, event set and cause pattern stay.
- **D-10: Dead email code goes with it.** `notifyFounderNewStrategy`, `notifyFounderIntroRequest`, `notifyFounderGeneric`, the `throwOnSkip` option if nothing uses it, the `founder_*` notification types, `renderFailureAlertHtml` if nothing uses it, and the env names nothing reads any more (`RESEND_ALERT_FROM`, `OPS_ALERT_APP_URL`). `ADMIN_EMAIL` stays: admin observation and the intro copies still read it.
- **D-11: Lead markers keep their meaning.** `notify_attempted_at`, `notify_succeeded_at` and `notify_error` on `for_quants_leads` now describe the Sentry alert. `notify_succeeded_at` is written only after an accepted alert, including one accepted later by the sweep. `notify_error` holds a fixed reason, never an SDK or database message.
- **D-12: No context leaks.** Events from the helper carry no request body, cookies, headers, user or breadcrumbs from the request being served: both the isolation scope and the current scope must be new (`withIsolationScope(callback)` alone clones). On the Python side `page` captures inside an isolation scope with its breadcrumbs cleared, because earlier log lines ride along today.
- **D-13: Ledger.** The ship deletes `[164.6.8-OPS-ALERT-EMAIL-UNCONFIGURED]` and `164.6.8-SFH-D16-01-SENTRY-ID-IS-QUEUED-NOT-SENT` from `TODOS.md`, corrects item 1 about `RESEND_API_KEY` under "FOUNDER OPS", and fixes every pointer to them outside `.planning/`.
- **D-14: One PR, no migration.** Version is picked from origin/main right before the push.

- **D-15: The two silent submission paths alert too.** The single-key arm lost its founder notice in Phase 106 and CSV never had one, so converting the existing senders alone would leave the most common submission unannounced and fail this phase's goal. Each gets one call, only for `pending_review`, never for a private contribution. This adds an alert that no email covered before, and the final report says so.
- **D-16: The scrub-row outage page is retried.** `mt5_validation_liveness._send_scrub_page` ignores the outcome of an outage page. It must await it, clear `last_paged_identity` when the page is not delivered or the wait is cancelled, and hold the cursor.
- **D-17: Lead alerts do not depend on `ADMIN_EMAIL`.** The early return on an unset `ADMIN_EMAIL` goes.

### The agent's discretion
Names, file layout inside `src/lib`, timeouts and retry counts.
</decisions>

<sentry_state>
## Sentry rules read on 2026-12-22 (read-only)

The rule to create: "Founder alert (304)"; first seen, regression or every event; filter tag `founder_alert` is set; environment production; frequency 60; email issue owners with fallthrough to active members. The design is correct at any frequency because D-03 to D-05 give each notifiable alert its own issue.

- 1369443 "Ops alert: outage (164.6.8)", frequency 60: any of first seen, regression, every event; filter `ops_alert_event` equals `outage`, or `recovered`; emails issue owners with fallthrough to active members.
- 587552 "Send a notification for high priority issues", frequency 0: new or existing high priority issue, or regression; no filter. A `level: error` founder alert may therefore notify twice.
- 1636713 "FX refresh failed (290)", frequency 60: filter `route` equals `cron.refresh-fx`. The model for the new rule.
- No rule filters on `founder_alert` yet. The phase must list the rule to create and must not create it.
</sentry_state>

<constraints>
## Constraints

- Work only in this worktree. `node_modules` is a symlink; never install into it.
- Every vitest, pytest, mypy, tsc, lint or build command runs as `lockf -k /tmp/quantalyze-heavy.lock <command>`, vitest with `--maxWorkers=2`, on touched files only. Full suites run in CI. No new worktrees and no Docker.
- PROOF-01: neuter from a byte backup (`cp`, `cmp`), never `git checkout`, `restore` or `stash`.
- No change to a Sentry rule and no production alert may be triggered.
- No AI-attribution lines in commits, and never write a CI skip token anywhere.
- Tests that assert the removed email behaviour are rewritten to assert the Sentry behaviour or deleted with the code. None is weakened to pass.
</constraints>

<canonical_refs>
## Canonical references

- `analytics-service/services/ops_alert.py`, `ops_alert_open.py`, `mt5_outage_alert.py`, `readmit_ceiling_alert.py`, `mt5_validation_liveness.py`, `mt5_session_monitor.py`, `analytics-service/routers/cron.py` (prober cadence), `analytics-service/sentry_init.py`
- `src/lib/email.ts`, `src/lib/email-skip.ts`, `src/lib/sentry-capture.ts`, `src/lib/sentry-scrub.ts`, `src/instrumentation.ts`, `src/lib/for-quants-leads-admin.ts`
- `docs/architecture/adr-0008-cron-architecture.md`, `docs/runbooks/compute-queue.md`, `docs/runbooks/seam-breaker.md`, `.env.example`, `src/__tests__/contracts/env-manifest.test.ts`
- `TODOS.md` lines naming `164.6.8-OPS-ALERT-EMAIL-UNCONFIGURED`
</canonical_refs>

<deferred>
## Deferred

None booked. Q1 to Q3 above go to the founder through the coordinating session.
</deferred>
