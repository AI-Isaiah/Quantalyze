---
phase: 304-sentryalerts-every-founder-alert-reaches-the-founder-through
plan: 01
subsystem: alerting
tags: [sentry, founder-alerts, notification_dispatches, deletion-request]
requires: []
provides:
  - "sendFounderAlert(alert): Promise<boolean>, true only on a Sentry 2xx"
  - "resendQueuedFounderAlerts(): Promise<void>, the retry sweep"
  - "FounderAlert, the closed union of the nine kinds"
affects: [304-02, 304-03, 304-04]
tech-stack:
  added: []
  patterns: ["store as queued, send, mark sent on a confirmed 2xx", "real Sentry SDK in tests with only the transport request stubbed"]
key-files:
  created:
    - src/lib/founder-alert.ts
    - src/lib/founder-alert.test.ts
  modified:
    - vitest.node-env.ts
    - src/app/api/account/deletion-request/route.ts
    - src/app/api/account/deletion-request/route.test.ts
    - src/__tests__/audit-fanout-integration.test.ts
key-decisions:
  - "correlation_id is validated as a uuid; any other value sends lp_report_failed as its kind alone"
  - "last_attempt_at must be an ISO datetime ending in Z (z.iso.datetime)"
  - "direct call and sweep share one deliver path; they differ only in the number of attempts (2 and 1)"
requirements-completed: []
duration: 22min
completed: 2026-12-22
status: complete
actuals:
  tokens: 10211
  tasks: 3
  commits: 5
commits: 5
plan_head_before: e4c45f56d63dba23e97fe775339455502301deb2
plan_head_after: f4796970c0ceb09f2d39b9c43a293fa08a2fc798
---

# Phase 304 Plan 01: the founder-alert helper, its sweep and the deletion request Summary

Founder alerts now have one TypeScript path: a row stored as `queued`, one tagged Sentry event sent with both scopes new, and the row marked `sent` only after Sentry answered 2xx for that event id. An account-deletion request uses it and sends no email.

## Task commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `3fa4146e2` | helper happy path, deletion-request route, tracer test |
| 2 | `3a6e82d85` | nine kinds, refusals, validation fallback, lead markers, once-per-key |
| 3 | `f4796970c` | `resendQueuedFounderAlerts` |

The measured `commits: 5` includes two commits of plan 304-05 (`ec2807835`, `aecd11176`), which ran on the same branch at the same time. This plan's code commits are the three above.

## Verification

- Task 1's five files at `f4796970c`: `Test Files  5 passed (5)`, `Tests  96 passed (96)`.
- `founder-alert.test.ts`, `audit-coverage.test.ts`, `for-quants-leads-projection.test.ts`: `Test Files  3 passed (3)`, `Tests  71 passed (71)`.
- `no-store-coverage.test.ts`, `limiter-ordering.test.ts` (both list the route): `Tests  8 passed (8)`.
- `tsc --noEmit -p .` exit 0. `eslint --no-cache` on the plan's files exit 0.
- `gitleaks git` over the plan's commit range: no leaks found.
- `grep -c notifyFounder` in the route: 0. `grep -c founder-alert.test.ts vitest.node-env.ts`: 1.
- Seen red first: the tracer (no envelope), Task 2 (`18 failed | 15 passed`), Task 3 (`9 failed | 33 passed`).

## PROOF-01

Each neuter: a script made a byte copy of `src/lib/founder-alert.ts` (Python `shutil.copy`, the same as `cp`), made the edit, ran, copied the backup back, ran `cmp` (silent all seven times) and ran again. All runs were inside one `lockf -k /tmp/quantalyze-heavy.lock` hold. Command for every run:

`npx vitest run --maxWorkers=2 --reporter=verbose src/lib/founder-alert.test.ts`

**1.** Edit: `logentry: { message },` to `message,`
```
 × |node| src/lib/founder-alert.test.ts > every kind > two identical sends in one process both reach the transport 13ms
AssertionError: expected false to be true // Object.is equality
 ✓ |node| src/lib/founder-alert.test.ts > every kind > two identical sends in one process both reach the transport 10ms
```

**2.** Edit: `Sentry.withIsolationScope(new Sentry.Scope(), () => {` to `Sentry.withIsolationScope(() => {`
```
 × |node| src/lib/founder-alert.test.ts > what never leaves > nothing of the request, user or breadcrumbs rides along 15ms
AssertionError: expected '{"event_id":"2204766c221a46c8a7ec90d9…' not to contain 'BODY-LEAK'
 ✓ |node| src/lib/founder-alert.test.ts > what never leaves > nothing of the request, user or breadcrumbs rides along 11ms
```

**3.** Edit: `return status !== undefined && status >= 200 && status < 300;` to `return status !== undefined;`
```
 × |node| src/lib/founder-alert.test.ts > a refused send > a refused send is not accepted: HTTP 500 11ms
 × |node| src/lib/founder-alert.test.ts > a refused send > a refused send is not accepted: HTTP 429 10ms
AssertionError: expected true to be false // Object.is equality
 ✓ |node| src/lib/founder-alert.test.ts > a refused send > a refused send is not accepted: HTTP 500 11ms
 ✓ |node| src/lib/founder-alert.test.ts > a refused send > a refused send is not accepted: HTTP 429 10ms
```

**4.** Edit: the insert's `status: "queued",` to `status: "failed",`
```
 × |node| src/lib/founder-alert.test.ts > a refused send > a pending alert is stored as queued, never failed 14ms
AssertionError: expected 'failed' to be 'queued' // Object.is equality
 ✓ |node| src/lib/founder-alert.test.ts > a refused send > a pending alert is stored as queued, never failed 14ms
```

**5.** Edit: add `await markDelivered(alert.fields, rowId);` above `if (!isAccepted(status)) {` in `deliver`
```
 × |node| src/lib/founder-alert.test.ts > the retry sweep > the sweep stops at the first row Sentry does not take: HTTP 500 10ms
 × |node| src/lib/founder-alert.test.ts > the retry sweep > the sweep stops at the first row Sentry does not take: HTTP 429 10ms
AssertionError: expected [ 'sent', 'queued' ] to deeply equal [ 'queued', 'queued' ]
 ✓ |node| src/lib/founder-alert.test.ts > the retry sweep > the sweep stops at the first row Sentry does not take: HTTP 500 9ms
 ✓ |node| src/lib/founder-alert.test.ts > the retry sweep > the sweep stops at the first row Sentry does not take: HTTP 429 8ms
```

**6.** Edit: `const rowId = await storeAlert(` to `const rowId = fields?.kind.startsWith("process_key_error") ? null : await storeAlert(`
```
 × |node| src/lib/founder-alert.test.ts > the retry sweep > a refused error-rate alert is re-sent by the sweep after the rate has recovered 10ms
AssertionError: expected [] to have a length of 1 but got +0
 ✓ |node| src/lib/founder-alert.test.ts > the retry sweep > a refused error-rate alert is re-sent by the sweep after the rate has recovered 11ms
```

**7.** Edit: `if (status !== null) return status === "sent";` to `void status;`
```
 × |node| src/lib/founder-alert.test.ts > repeated readings > one error-rate alert per kind and hour 12ms
AssertionError: expected [ { …(2) }, { …(2) } ] to have a length of 1 but got 2
 ✓ |node| src/lib/founder-alert.test.ts > repeated readings > one error-rate alert per kind and hour 13ms
```

## Deviations from Plan

**1. [Rule 3 - wrong premise] A second `Sentry.init` in one process does nothing.** `@sentry/nextjs` returns the active client, so "a new init per test" made no new client: the 429 rate limit and Dedupe state leaked between tests, and the `beforeSend returns null` arm passed for the wrong reason. The harness now drops the client before each init and throws if no new one appears. Commit `3a6e82d85`.

**2. [Rule 3] Two more harness details.** `console.error` is spied after init, because the SDK's console instrumentation wraps an earlier spy. Four process-hook integrations are filtered out of the test init to stop listeners piling up; Dedupe and the request-data integration stay. Some `beforeExit` listener warnings still print.

**3. [Wrong premise] `audit-fanout-integration.test.ts` has no deletion-request case.** It never imports that route, so no `@/lib/founder-alert` mock was added. Only `notifyFounderGeneric` left the email mock; `escapeHtml` stays because `alerts/ack` uses it.

**4. One commit per task,** as the executor brief asked, so there are no separate RED commits.

## For plans 304-03 and 304-04

- `correlation_id` must be a uuid. `getCorrelationId()` passes through a non-uuid inbound `X-Correlation-Id`; then the alert goes out as its kind alone, with no reason.
- `last_attempt_at` must be UTC with `Z` (`new Date(x).toISOString()`). A database string ending in `+00:00` fails validation, and the alert then gets a random key, so once-per-episode is lost and every run sends a new alert.

## Not proven

- No real Sentry event was sent. Delivery from a deployed Vercel route and the issue title for a `logentry` event are still to be checked.
- "No second attempt after a 429" has no test that can go red: the SDK drops the second send locally, so the transport sees one request either way.
- The insert was never run against a real database. `baseline.sql` shows only the `status` check and the primary key on `notification_dispatches`, and no trigger.
- Full suites and coverage run in CI only.

## PROOF-01 for the two gates added after review and verification

Command for both: `npx vitest run --maxWorkers=2 --reporter=verbose src/lib/founder-alert.test.ts`

**8. An alert sent outside production stays queued** (commit `47e79d4c7`, review finding SFH-02). Edit: delete `if (process.env.VERCEL_ENV !== "production") return;` from `markDelivered`. Run by the verifier.

```
 × |node| src/lib/founder-alert.test.ts > a refused send > a 2xx outside production leaves the row queued: VERCEL_ENV preview 13ms
 × |node| src/lib/founder-alert.test.ts > a refused send > a 2xx outside production leaves the row queued: VERCEL_ENV undefined 11ms
AssertionError: expected 'sent' to be 'queued' // Object.is equality
      Tests  2 failed | 42 passed (44)
```

Restored from a byte backup, `cmp` identical. GREEN: `Tests  44 passed (44)`

**9. Each strategy submission is its own Sentry issue** (verification gap 1). RED on the code before the fix: `alertKey` had no `strategy_submitted` case.

```
 × |node| src/lib/founder-alert.test.ts > every kind > every kind sends one event with its tag, level, message and fingerprint: warning Strategy submitted for review 13ms
 × |node| src/lib/founder-alert.test.ts > every kind > a resubmitted strategy is its own Sentry issue, so its mail is not throttled 13ms
AssertionError: expected [ 'founder_alert', …(2) ] to not deeply equal [ 'founder_alert', …(2) ]
      Tests  2 failed | 43 passed (45)
```

After the fix, GREEN: `Tests  45 passed (45)`

**Correction to record 9, 2026-12-22.** A key per submission let a signed-in owner open a new Sentry issue, and so a new mail, on every call to `notify-submission`. The key is now the strategy id plus the UTC hour, and that route raises the alert only for a strategy in `pending_review`. The test of record 9 was replaced by "a submission shares one Sentry issue per strategy and hour, and the next hour opens a new one". Accepted limit: a reject and resubmit inside the same UTC hour share one issue and may send one mail.

Command: `npx vitest run --maxWorkers=2 --reporter=verbose src/lib/founder-alert.test.ts src/app/api/admin/notify-submission/route.test.ts`. RED on the code before the correction:

```
 × |node| src/app/api/admin/notify-submission/route.test.ts > POST /api/admin/notify-submission > founder alert > an owned strategy that is not waiting for review raises none: draft 27ms
 × |node| src/app/api/admin/notify-submission/route.test.ts > POST /api/admin/notify-submission > founder alert > an owned strategy that is not waiting for review raises none: published 13ms
 × |node| src/app/api/admin/notify-submission/route.test.ts > POST /api/admin/notify-submission > founder alert > an owned strategy that is not waiting for review raises none: archived 16ms
 × |node| src/app/api/admin/notify-submission/route.test.ts > POST /api/admin/notify-submission > founder alert > an owned strategy that is not waiting for review raises none: private 16ms
 × |node| src/lib/founder-alert.test.ts > every kind > every kind sends one event with its tag, level, message and fingerprint: warning Strategy submitted for review 21ms
 × |node| src/lib/founder-alert.test.ts > every kind > a submission shares one Sentry issue per strategy and hour, and the next hour opens a new one 21ms
AssertionError: expected [ 'founder_alert', …(2) ] to deeply equal [ 'founder_alert', …(2) ]
AssertionError: expected [ 'founder_alert', …(2) ] to deeply equal [ 'founder_alert', …(2) ]
AssertionError: expected "vi.fn()" to not be called at all, but actually been called 1 times
      Tests  6 failed | 50 passed (56)
```

GREEN: `Tests  56 passed (56)`

## Known Stubs

None.

## Self-Check: PASSED

- `src/lib/founder-alert.ts`, `src/lib/founder-alert.test.ts`: present.
- `3fa4146e2`, `3a6e82d85`, `f4796970c`: ancestors of HEAD.
