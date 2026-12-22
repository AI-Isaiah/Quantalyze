---
phase: 304-sentryalerts-every-founder-alert-reaches-the-founder-through
reviewed: 2026-12-22T11:58:00Z
depth: deep
round: 1
head: d692d2ce5f6efe74dca910c0650a463f2384ba50
files_reviewed: 76
files_reviewed_list:
  - .env.example
  - TODOS.md
  - analytics-service/routers/cron.py
  - analytics-service/sentry_init.py
  - analytics-service/services/mt5_outage_alert.py
  - analytics-service/services/mt5_validation_liveness.py
  - analytics-service/services/ops_alert.py
  - analytics-service/services/ops_alert_open.py
  - analytics-service/services/sentry_ack.py
  - analytics-service/tests/conftest.py
  - analytics-service/tests/test_alert_path_handlers_log_at_error.py
  - analytics-service/tests/test_mt5_outage_alert.py
  - analytics-service/tests/test_mt5_relaunch_debt_alert.py
  - analytics-service/tests/test_mt5_validation_liveness.py
  - analytics-service/tests/test_ops_alert.py
  - analytics-service/tests/test_ops_staleness_parity.py
  - analytics-service/tests/test_prober_cadence_alert.py
  - analytics-service/tests/test_raw_5xx_census.py
  - analytics-service/tests/test_readmit_ceiling_alert.py
  - analytics-service/tests/test_sentry_ack.py
  - analytics-service/tests/test_sentry_init.py
  - docs/architecture/adr-0008-cron-architecture.md
  - docs/demos/allocator-script.md
  - docs/runbooks/ops-staleness-go-live.md
  - docs/runbooks/seam-breaker.md
  - docs/runbooks/security-contact.md
  - docs/runbooks/sentry-triage.md
  - knip.json
  - scripts/unbounded-select-census/ledger-ts.txt
  - src/__tests__/adr-0008.test.ts
  - src/__tests__/audit-fanout-integration.test.ts
  - src/__tests__/contracts/ci-docs-path-filter.contract.test.ts
  - src/__tests__/csv-finalize-after-failloud.test.ts
  - src/__tests__/csv-finalize-cross-submission-merge.test.ts
  - src/__tests__/csv-validate-route.test.ts
  - src/__tests__/ops-alert-contract-parity.test.ts
  - src/__tests__/strategies-published-sole-writer-guard.test.ts
  - src/__tests__/vercel-cron-limits.test.ts
  - src/app/(dashboard)/strategies/new/wizard/steps/SubmitStep.tsx
  - src/app/(marketing)/for-quants/RequestCallModal.tsx
  - src/app/api/account/deletion-request/route.test.ts
  - src/app/api/account/deletion-request/route.ts
  - src/app/api/admin/notify-submission/route.test.ts
  - src/app/api/admin/notify-submission/route.ts
  - src/app/api/cron/flag-monitor/route.test.ts
  - src/app/api/cron/flag-monitor/route.ts
  - src/app/api/cron/founder-lp-report/route.test.ts
  - src/app/api/cron/founder-lp-report/route.ts
  - src/app/api/cron/ops-alert/route.test.ts
  - src/app/api/cron/ops-alert/route.ts
  - src/app/api/for-quants-lead/route.founder-skip.test.ts
  - src/app/api/for-quants-lead/route.gaps.test.ts
  - src/app/api/for-quants-lead/route.test.ts
  - src/app/api/for-quants-lead/route.ts
  - src/app/api/intro/route.test.ts
  - src/app/api/intro/route.ts
  - src/app/api/strategies/csv-finalize/route.test.ts
  - src/app/api/strategies/csv-finalize/route.ts
  - src/app/api/strategies/finalize-wizard/route.test.ts
  - src/app/api/strategies/finalize-wizard/route.ts
  - src/components/auth/DeleteAccountButton.tsx
  - src/lib/email-skip.ts
  - src/lib/email.test.ts
  - src/lib/email.ts
  - src/lib/for-quants-leads-admin.ts
  - src/lib/founder-alert.test.ts
  - src/lib/founder-alert.ts
  - src/lib/founder-lp/email-templates.test.ts
  - src/lib/founder-lp/email-templates.ts
  - src/lib/founder-lp/readiness.ts
  - src/lib/ops-alert-contract.ts
  - src/lib/wizardErrors.ts
  - supabase/functions/notify-admin/index.ts
  - supabase/tests/test_for_quants_leads_contact_dedupe.sql
  - tests/integration/cron-flag-monitor.test.ts
  - vitest.node-env.ts
findings:
  critical: 0
  warning: 0
  info: 7
  total: 7
  necessity: 0
status: issues_found
---

# Phase 304: Code Review Report

**Reviewed:** 2026-12-22, at `d692d2ce5`
**Depth:** deep (production files, callers and the tests that pin them; test and comment-only files by diff)
**Files Reviewed:** 76
**Status:** issues_found (LOW and Info only)

## Summary

No finding at MEDIUM or above. Seven LOW or Info items are listed below, one line each.

What was traced, and what it showed:

- **Mail to other people.** `send()` keeps its message text, retry and dispatch-row behaviour. No reader of `EmailSkippedError` or `throwOnSkip` is left. The intro route calls the manager and allocator mails with the same arguments.
- **Finalize routes.** No status code, body or write order changes on the wizard or CSV route. The alert is scheduled right after the promoting RPC, in its own `after()`, before every later return. The composite arm's side effects lose only the mail. A `private` contribution raises nothing on either arm.
- **Data that leaves.** zod drops every unlisted key, and each remaining field is a uuid, a number, an ISO time or a fixed token. The capture uses a new isolation scope and a new current scope. Logs carry an error code or class name only.
- **Accepted means 2xx.** Both sides key on their own event id. Both analytics entry points (`main.py`, `main_worker.py`) initialise Sentry through `init_sentry()`, the only caller of `sentry_sdk.init`, so no process runs without the acknowledging transport. `test_sentry_init.py` pins that wiring.
- **Scrub-row retry (D-16).** Warm, cold, cancelled-tick and late-confirmation orders were walked. The undelivered row is paged again and no row behind it is skipped.
- **Tests.** The helper's tests use the real SDK over a stub transport with a control event, and can fail. Six vitest files (402 tests) and four pytest files (160 tests) covering the core files pass at this head.

### Does the code rely on SDK behaviour that differs in `@sentry/nextjs` 11.28.0?

It relies on six behaviours. All were compared in the packed 11.28.0 sources (`core`, `node`, `nextjs`, `opentelemetry`, `server-utils`) against the local 11.8.0, by reading. The tests were not run on 11.28.0; CI is the first run.

| Relied on | 11.28.0 |
|---|---|
| `afterSendEvent` fires with the event and the transport response | Same |
| `statusCode` in the node transport; `{}` on a rate limit, full queue or network error | Same. A 413 now also updates rate limits, which does not matter here |
| `client.flush(ms)` waits for processing and then the transport | Same. Client reports are flushed slightly later |
| `withIsolationScope(scope, cb)` and `withScope(scope, cb)` use the scope given, without cloning | Same, in the OpenTelemetry strategy and in the AsyncLocalStorage one |
| Request data is read from the isolation scope's metadata only | Same for events |
| Dedupe ignores an event with no `message` and no exception | Same. Dedupe was rewritten to compare serialized strings, and `logentry` is still not compared |

`Scope`, `createTransport` and `withIsolationScope` are still exported. `init` still returns the active client, now unless that client is closed, so the test harness's client reset still works.

On the Python side the local venv has sentry-sdk 2.71.0 and `requirements.txt` pins 2.73.0. `_handle_response` was read on 2.71.0 only. `tests/test_sentry_ack.py` drives the real class, so CI proves 2.73.0.

## Info

None of these is user-facing or a data-integrity risk.

- **IN-01 (LOW)** `src/app/api/cron/founder-lp-report/route.ts:374-375,457`: the docblock says every failure raises an alert, but a Resend answer of `{ error }` is not read (the run answers 200) and a throw from the admin client or readiness check sits outside the inner `try`; both predate the phase and are unreachable while Resend is unset. Fix: read `result.error`, and widen the `try`.
- **IN-02 (LOW)** `src/app/api/strategies/finalize-wizard/route.ts:2720`, `src/app/api/strategies/csv-finalize/route.ts:2780`: a replay (`replayed: true`, `fresh: false`) alerts again, so a retry more than 60 minutes later can mail the founder twice for one strategy; this also covers a first run that died before its `after()`, so it may be wanted.
- **IN-03 (LOW, predates the phase)** `src/app/api/admin/notify-submission/route.ts:81`: the strategy's status is not checked, and `StrategyActions.handleSubmitForReview` posts even when its status write failed, so the alert can name a strategy that is still a draft.
- **IN-04 (LOW)** `src/lib/founder-alert.ts:191-195`: an answer that arrives after the 2 s flush is discarded, so a slow but accepted send is sent again, now and by the sweep; same issue, so the rule throttles the mail.
- **IN-05 (LOW)** `src/lib/founder-alert.ts:249,350`: a lead whose stamp write keeps failing stays `queued` and is re-sent every 15 minutes, and five such rows fill the oldest-first batch of five and hold back every other retry; it needs a lasting write fault on `for_quants_leads` alone.
- **IN-06 (Info)** `src/lib/founder-alert.ts:329`: the row is stored inside `after()`, so an instance that dies between the response and the callback leaves no row to retry; the source row (deletion request, lead, strategy, intro) still shows in the admin pages.
- **IN-07 (Info)** `supabase/schema/baseline.sql:16039,16043`: the database comments on `notify_succeeded_at` and `notify_error` still describe `notifyFounderGeneric` and `ADMIN_EMAIL`; correcting them needs a migration, which this phase excludes.

## Silent-failure hunter, round 1

No CRITICAL or HIGH. Two MEDIUM.

- **SFH-01 (MEDIUM, confidence 8, not user-facing)** `ops_staleness_check()` never posts a refused `cohort_recovered` or `key_recovered` again. It predates the phase and needs a migration. Checked in `supabase/schema/baseline.sql` by the phase agent and booked in `TODOS.md` as `304-SFH-01-STALENESS-RECOVERY-NOT-REPOSTED`.
- **SFH-02 (MEDIUM, confidence 4, data-integrity)** a 2xx outside production marked a stored alert `sent`, although the Sentry rule notifies on production events only. Fixed: `markDelivered` in `src/lib/founder-alert.ts` writes nothing unless `VERCEL_ENV` is `production`, so the row stays queued for the production sweep. Test: "a 2xx outside production leaves the row queued".

Recorded by the phase agent, not fixed: a same-cause ops incident that opens, recovers and reopens within the 10 s confirmation can be credited although Sentry may throttle it (LOW; readings are minutes apart).

## After the review

- IN-03 is closed: `notify-submission` now raises the alert only for `pending_review`. The caller awaits the status write before it posts.
- IN-02 is narrowed: a replayed finalize inside the same UTC hour joins the same Sentry issue.

---

_Reviewed: 2026-12-22_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Follow-up PR for `304-SFH-01` (2026-12-22, migration 20261222180000)

Four reviews: migration, RLS and definer, code, silent failures. No CRITICAL or HIGH. Two MEDIUMs, both fixed in the PR and re-reviewed: a second recovery just under an hour after a delivered one was answered "delivered" without being sent (`ops_alert.py`), and no arm failed when an owed recovery was sent after one failed run (arm R5). LOW and Info, recorded here only:

- A notice sent again while another episode is open shows that episode's start.
- A tick that only holds an owed notice can write status `ok`; `metadata.owed` shows it.
- A refusal whose answer pg_net pruned (no tick for six hours) reads `unknown` and is not sent again.
- A lost answer, or an MT5 record that will not close for about 58 minutes, can cause one duplicate RECOVERED mail.
- The module docstring of `ops_alert.py` says one capture per `OPS_ALERT_WINDOW_S`; a recovered notice can be captured again after 58 minutes.
