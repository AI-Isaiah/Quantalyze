---
phase: 306-jobalerts-work-that-fails-for-good-in-production-is-reported
plan: 02
subsystem: alerting
tags: [sentry, founder-alerts, process-key, cron]
requires: []
provides:
  - "founder alert kind process_key_failed"
  - "postProcessKey alerts on a fault of ours or of a venue, after the response"
  - "flag-monitor answers ok:true on a window without attempts"
affects: []
tech-stack:
  added: []
  patterns: ["classify and send in after(), around an unchanged private function"]
key-files:
  created: []
  modified:
    - src/lib/founder-alert.ts
    - src/lib/founder-alert.test.ts
    - src/lib/process-key-client.ts
    - src/lib/process-key-client.test.ts
    - src/app/api/cron/flag-monitor/route.ts
    - src/app/api/cron/flag-monitor/route.test.ts
    - tests/integration/cron-flag-monitor.test.ts
    - docs/runbooks/sentry-triage.md
decisions:
  - "Every 401 alerts: the gate refuses our own token with a code, so 'without a code' would never match it"
requirements-completed: []
completed: 2026-12-23
status: complete
actuals:
  tokens: 13479
  tasks: 3
  commits: 6
plan_head_before: f17c93c2b25f9e3ed3ef4a15f46b4c0594b4d2f8
plan_head_after: e80246e11d4696c001c6f203190ed0a02a8c3083
---

# Phase 306 Plan 02: process-key failure alert Summary

A process-key attempt that fails through a fault of ours or of a venue raises one founder alert per flow, code and hour. The alert about a quiet period is gone.

## Commits

| Commit | Task |
|---|---|
| `b84cf24b3` | 1: the kind `process_key_failed` and the wrapper around the old function |
| `9dcaf96bc` | 2: the outcome table (tests, 5 rows red) |
| `5899a68eb` | 2: the full rule |
| `e80246e11` | 3: the quiet-period alert removed, runbook |

The measured count of 6 includes two planning commits (`d95fa793e`, `31f414490`) another agent made on this branch in between. They do not change this plan or D-20 to D-24.

## What changed

- `postProcessKey` keeps its signature and result. It wraps `requestProcessKey`, whose body is unchanged, reads the code from a clone and calls `after(() => sendFounderAlert(...))` only when there is something to send. An error there is logged once and the result is returned.
- Alerts: status 500 and above, 424, 401, a 403 without a code, `CSV_UPSTREAM_FAIL` in a 200 reply to the csv flow, and `recoverable: true` in an `ok: false` 200 reply to the other flows. Everything else is silent.
- `flag-monitor` answers `{ ok: true, errorRate: 0, errorCount, total: 0 }` on an empty window and reads no last attempt.
- The runbook says what raises the alert, what does not, what `UNREADABLE` means, and that a queued row of a removed kind arrives as `unreadable`.

## Deleted tests

| Test | Why its subject is gone |
|---|---|
| route.test 4a (third silent window alerts) | no streak alert |
| route.test 4b (two silent windows raise nothing) | no streak; covered by the empty-window test |
| route.test 4c (no attempt on record) | the last attempt is no longer read |
| route.test 4d (failed newest-attempt read) | that read no longer exists |
| route.test 4e (no feature_flags write) | no streak to store; the empty-window test still asserts no write |
| integration case 8 (streak of 3 alerts) | no streak alert |
| integration case 9 (streak resets) | no streak |
| founder-alert.test "process_key_no_attempts is sent once per last-attempt time", its "every kind" row and its free-text row | the kind is removed |

D2 and the OPS-07 control became the empty-window tests. The assertions of the denominator-read-failed and error-rate cases are unedited; only comments changed.

## PROOF-01

Each neuter was restored from a byte backup and `cmp` was clean.

1. Alert on every 4xx.
   - RED: `silent: 403 STRATEGY_NOT_OWNED (resync)`: `AssertionError: expected "vi.fn()" to not be called at all, but actually been called 1 times`, `Tests  8 failed | 85 passed (93)`
   - GREEN: `Tests  93 passed (93)`
2. Drop the 401 arm.
   - RED: `alerts: our service token refused, 401 (onboard)`: `AssertionError: expected [] to deeply equal [ [ { …(4) } ] ]`, `Tests  1 failed | 92 passed (93)`
   - GREEN: `Tests  93 passed (93)`
3. Await `sendFounderAlert` without `after()`.
   - RED: `the reply does not wait for a pending send`: `AssertionError: expected 'still waiting' to be 'the reply' // Object.is equality`, `Tests  2 failed | 91 passed (93)`
   - GREEN: `Tests  93 passed (93)`
4. Send an alert on an empty window.
   - RED: `an empty window answers ok:true with total 0 and sends nothing` (GET and POST): `AssertionError: expected "vi.fn()" to not be called at all, but actually been called 1 times`, `Tests  2 failed | 52 passed (54)`
   - GREEN: `Tests  54 passed (54)`

## Verification

- Task 2 list, 19 files: 864 passed. No source-reading gate moved.
- Task 3 files plus the four route tests of the callers (csv-validate, verify-strategy, keys/sync, finalize-wizard): 550 passed. `tsc --noEmit` and eslint exit 0.
- After those runs only one test comment and one runbook line changed, plus the neuter runs above.

## Deviations from Plan

- **401.** Every 401 alerts, also with a code, which differs from the first wording of D-22. The gate refuses our own token with `detail.code` UNAUTHENTICATED. The plan asked for this and D-22 was amended to match.
- **Extra test runs.** The four caller route tests were added to the Task 3 run because they reach this client.
- **Tests before code in Task 1.** The tests were written first but not run red on their own. Neuters 1 to 3 show that the alert tests in process-key-client.test.ts can fail; the new founder-alert.test.ts cases have no red run.

## For the ship step (D-23)

PROD held 0 queued rows of the removed kind when read on 2026-12-23 (reading supplied by the phase agent). The plan asks for the count again before the merge.

## Known Stubs

None.

## Self-Check: PASSED
