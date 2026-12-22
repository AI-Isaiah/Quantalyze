---
phase: 304-sentryalerts-every-founder-alert-reaches-the-founder-through
plan: 04
subsystem: alerting
tags: [sentry, founder-alerts, cron, flag-monitor, founder-lp-report]
requires:
  - "304-01: sendFounderAlert and resendQueuedFounderAlerts"
provides:
  - "flag-monitor re-sends pending founder alerts on every authorised run"
  - "A2 to A4 and A5 raised as tagged Sentry alerts, no founder-alert mail in either cron"
  - "flag-monitor answers 503 alert_not_accepted when Sentry has not taken an error-rate alert"
affects: [304-07]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - src/app/api/cron/flag-monitor/route.ts
    - src/app/api/cron/flag-monitor/route.test.ts
    - tests/integration/cron-flag-monitor.test.ts
    - src/app/api/cron/founder-lp-report/route.ts
    - src/app/api/cron/founder-lp-report/route.test.ts
    - src/lib/founder-lp/email-templates.ts
    - src/lib/founder-lp/email-templates.test.ts
    - src/lib/founder-lp/readiness.ts
    - src/__tests__/contracts/ci-docs-path-filter.contract.test.ts
key-decisions:
  - "A non-uuid inbound correlation id is replaced once at the top of the LP route, so log, response and alert agree"
  - "Both error-rate bands share one function, raiseErrorRateAlert"
requirements-completed: []
duration: 20min
completed: 2026-12-22
status: complete
actuals:
  tokens: 24900
  tasks: 2
  commits: 3
commits: 3
plan_head_before: a12905448bf8e26362c2ad7253098f5055340b62
plan_head_after: b38c976cedcce977df1d231cf1c83afdd91b29fc
---

# Phase 304 Plan 04: the two crons alert through Sentry Summary

The flag monitor now re-sends every pending founder alert on each authorised run and raises its own three through the helper, and a failed LP report raises one `lp_report_failed` alert with a fixed reason and sends no mail.

## Task commits

| Task | Commit | What |
|---|---|---|
| 1 | `7cd0f9de4` | flag-monitor: sweep, three alerts, Resend removed |
| 2 | `b38c976ce` | LP report: one alert per failure, failure mail template removed |

The measured `commits: 3` includes `54bf31245` of plan 304-06, which ran on the same branch at the same time. `actuals.tokens` is chars/4 over this plan's two commits only.

## Verification

- Task 1: flag-monitor's two test files, the path-filter contract and `audit-coverage`: `Test Files  4 passed (4)`, `Tests  189 passed (189)`.
- Task 2: LP route, templates, readiness and the path-filter contract: `Test Files  4 passed (4)`, `Tests  109 passed (109)`.
- `audit-coverage.test.ts` and `env-manifest.test.ts` after Task 2: `Test Files  2 passed (2)`, `Tests  30 passed (30)`.
- The other tests that name these routes, plus `vercel-cron-limits`, `adr-0008` and `unbounded-select-census`: `Test Files  13 passed | 2 skipped (15)`, `Tests  355 passed | 20 skipped (375)`. The two skipped files are the `mig-128` and `mig-129` concurrency tests.
- `tsc --noEmit -p .` exit 0. `eslint --no-cache` on the two cron folders, `src/lib/founder-lp`, the contract test and the integration test exit 0.
- `gitleaks git` over `a12905448..HEAD`: no leaks found.
- Acceptance greps: `resend(` in flag-monitor 0, `FOUNDER_LP_REPORT_TO` in flag-monitor 0, `@sentry/nextjs` in the LP route 0, `emails.send` in the LP route 1.

## RED before the route edits

Rewritten tests run on the unchanged routes. flag-monitor: `Tests  26 failed | 68 passed (94)`. LP route: `Tests  18 failed | 12 passed (30)`.

```
FAIL  |node| src/app/api/cron/founder-lp-report/route.test.ts > GET /api/cron/founder-lp-report > a config error raises lp_report_failed with the run's correlation id and ConfigError
AssertionError: expected [] to strictly equal [ [ { …(3) } ] ]
FAIL  |node| src/app/api/cron/founder-lp-report/route.test.ts > GET /api/cron/founder-lp-report > a failed fetch raises lp_report_failed with the run's correlation id and UnknownError
AssertionError: expected [] to strictly equal [ [ { …(3) } ] ]
FAIL  |node| src/app/api/cron/founder-lp-report/route.test.ts > GET /api/cron/founder-lp-report > a database message in the failure never reaches the alert
AssertionError: expected [] to strictly equal [ [ { …(3) } ] ]
```

## PROOF-01

Each neuter: `cp` of `src/app/api/cron/flag-monitor/route.ts`, the edit, a check that the file differs from the backup, the run, `cp` back, `cmp` (identical both times), the run again. All inside one `lockf -k /tmp/quantalyze-heavy.lock` hold. Command for every run:

`npx vitest run --maxWorkers=2 --reporter=verbose src/app/api/cron/flag-monitor/route.test.ts`

A first pass of the neuter script never wrote its edit to disk, so it stayed green. Those four runs prove nothing and were discarded; the file-differs check was added before the runs below.

**1.** Edit: `await resendQueuedFounderAlerts();` moved from after the auth check to just above `const admin = createAdminClient();`, below the credentials check.
```
 × |jsdom| src/app/api/cron/flag-monitor/route.test.ts > GET /api/cron/flag-monitor (M-0999) > an authorised run sweeps pending alerts also when SENTRY_ORG_SLUG is missing 5ms
AssertionError: expected "vi.fn()" to be called 1 times, but got 0 times
      Tests  4 failed | 58 passed (62)
 ✓ |jsdom| src/app/api/cron/flag-monitor/route.test.ts > GET /api/cron/flag-monitor (M-0999) > an authorised run sweeps pending alerts also when SENTRY_ORG_SLUG is missing 1ms
      Tests  62 passed (62)
```

**2.** Edit: `if (!accepted) {` to `if (!accepted && false) {`
```
 × |jsdom| src/app/api/cron/flag-monitor/route.test.ts > GET /api/cron/flag-monitor (M-0999) > a refused error-rate alert answers 503 alert_not_accepted, never alerted 7ms
AssertionError: expected 200 to be 503 // Object.is equality
      Tests  4 failed | 58 passed (62)
 ✓ |jsdom| src/app/api/cron/flag-monitor/route.test.ts > GET /api/cron/flag-monitor (M-0999) > a refused error-rate alert answers 503 alert_not_accepted, never alerted 2ms
      Tests  62 passed (62)
```

## Deviations from Plan

**1. [Rule 2] The LP route replaces a non-uuid correlation id.** `getCorrelationId()` passes any well-formed inbound `X-Correlation-Id` through, and the alert accepts a uuid only; without this a manual run with such a header would send the kind alone, with no reason. The replacement id is also the one in the log, the response and the factsheet fetch. Cron runs carry no header and are unaffected. One test.

**2. [Premise] One assertion was cut from a success-mail test.** The D-12 `from` test also read the failure mail's `from` in its second half. That mail is gone, so only that assertion went. The happy path and the D-11 success-mail case are unedited.

**3. Tests deleted with their subject.** flag-monitor: the "D-12 alert sender" describe and I-T6 (missing Resend key). LP route: the failure alert's month label, W7 (the capture that throws), B4 (double failure), S2 (alert mail escaping). Templates: the `renderFailureAlertHtml` describe. The D-12 config-error case no longer asserts the skipped-mail warning.

**4. Small extras.** The `negative` and `negative50` colour tokens had no other user and were removed. `tests/integration/cron-flag-monitor.test.ts` also asserts the exact `Z` form from a `+00:00` database value.

**5. One commit per task,** as the executor brief asked, so there are no separate RED commits.

## Not proven

- No real Sentry event was sent. Both routes are tested with the helper stubbed; the helper's own behaviour is 304-01's tests.
- `maxDuration = 120` on the LP cron has no test, and no deployed run has been observed.
- The Task 2 RED lines show that the unchanged route raised no alert. They do not show a leak being caught; the planted-message test pins the exact argument object.
- Full suites and coverage run in CI only.

## For plan 304-07

`RESEND_ALERT_FROM` has no reader left under `src`, `tests` or `scripts`; `.env.example` line 83 still declares it, commented out. `env-manifest.test.ts` passes as it stands; removing the name (D-10) is 304-07's.

## Known Stubs

None.

## Self-Check: PASSED

- The nine modified files: present.
- `7cd0f9de4`, `b38c976ce`: ancestors of HEAD.
