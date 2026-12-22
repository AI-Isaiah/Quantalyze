---
phase: 304-sentryalerts-every-founder-alert-reaches-the-founder-through
plan: 02
subsystem: alerting
tags: [sentry, founder-alerts, leads, intro, strategy-submission]
status: complete
requires:
  - "sendFounderAlert (304-01)"
provides:
  - "lead_request_call, lead_contact_form, intro_request and strategy_submitted (notify-submission) raised through Sentry"
affects: [304-07]
key-files:
  created: []
  modified:
    - src/app/api/for-quants-lead/route.ts
    - src/app/api/for-quants-lead/route.test.ts
    - src/app/api/for-quants-lead/route.gaps.test.ts
    - src/lib/for-quants-leads-admin.ts
    - src/app/api/intro/route.ts
    - src/app/api/intro/route.test.ts
    - src/app/api/admin/notify-submission/route.ts
    - src/app/api/admin/notify-submission/route.test.ts
    - src/__tests__/audit-fanout-integration.test.ts
  deleted:
    - src/app/api/for-quants-lead/route.founder-skip.test.ts
key-decisions:
  - "the lead route writes notify_attempted_at and, on a refusal only, the fixed notify_error; notify_succeeded_at stays the helper's"
requirements-completed: []
duration: 7min # from the first edit; the reading before it is not counted
completed: 2026-12-22
actuals:
  tokens: 17621
  tasks: 2
  commits: 4
commits: 4
plan_head_before: f874fec32464438cac9316bb872ce75466ec73c4
plan_head_after: 53506b4aef5643340fceadd0b5d79947f0c88016
---

# Phase 304 Plan 02: leads, introduction requests and submitted drafts Summary

A lead, a contact message, an introduction request and a draft sent through `notify-submission` now each raise one tagged Sentry alert and send no founder email. A refused lead alert shows as stuck in the CRM with the fixed reason "Sentry did not confirm the alert".

## Task commits

| Task | Commit | What |
|---|---|---|
| 1 | `e3671428b` | lead route, its tests, the marker comments; founder-skip test deleted |
| 2 | `53506b4ae` | intro route, notify-submission route, their tests, fanout mock |

The measured `commits: 4` includes two commits of plan 304-05 (`5c6d21516`, `05c5d2bf1`), which ran on the same branch at the same time.

## Verification

- Task 1 (`for-quants-lead`, `audit-coverage`, `no-email-in-copy`, `for-quants-leads-projection`): `Test Files  5 passed (5)`, `Tests  141 passed (141)`.
- Task 2's five files plus `check-admin-route-manifest.test.ts`, `admin-csrf-ratelimit-grep.test.ts` and `no-store-coverage.test.ts`: `Test Files  8 passed (8)`, `Tests  141 passed (141)`.
- `tsc --noEmit -p .` exit 0. `eslint --no-cache` on the plan's paths exit 0.
- `scripts/check-admin-route-manifest.ts`: `OK — 20 admin routes, all declared in manifest.`
- `grep -c ADMIN_EMAIL` and `grep -c @/lib/email` in the lead route: 0 and 0.
- `gitleaks git` on each of the two commits: no leaks found.
- `audit-emit-typed-dispatch.test.ts` and `ratelimit.test.ts`, which name the changed routes: `Test Files  2 passed (2)`, `Tests  67 passed (67)`.
- `scripts/check-route-contract.ts` and `scripts/check-planning-hygiene.ts`: exit 0.

## RED on the unchanged routes

Lead route, `route.test.ts -t "founder alert"`: `Tests  6 failed | 55 skipped (61)`.

```
 × ... a request-a-call lead raises lead_request_call with the lead's id
 × ... a contact message raises lead_contact_form with the lead's id
 × ... an unset ADMIN_EMAIL does not suppress the alert
 × ... a refused alert writes notify_attempted_at and the fixed notify_error, ...
 × ... an accepted alert writes notify_attempted_at and no notify_error
 × ... nothing the visitor typed is passed to the alert
AssertionError: expected [] to strictly equal [ [ { …(2) } ] ]
AssertionError: expected "vi.fn()" to be called 1 times, but got 0 times
```

Intro and notify-submission: `Tests  3 failed | 2 passed | 27 skipped (32)`.

```
 × ... a submitted draft raises strategy_submitted with the owned strategy's id
 × ... an introduction request raises intro_request with the request row's id
 × ... the alert goes out even when the strategy row is not found
 ✓ ... the manager and the allocator mails keep their arguments
AssertionError: expected [] to strictly equal [ [ { kind: 'intro_request', …(1) } ] ]
AssertionError: expected [] to strictly equal [ [ { …(2) } ] ]
```

The second pass is "a strategy the caller does not own raises none", which cannot fail on a route that raises nothing.

## PROOF-01

Each neuter ran as one script under a single `lockf -k /tmp/quantalyze-heavy.lock` hold: `cp` backup to the scratchpad, edit, run, `cp` back, `cmp`, run.

**1.** Edit in `for-quants-lead/route.ts`: `if (accepted) return;` to `if (accepted || true) return;`
Command: `npx vitest run --maxWorkers=2 --reporter=verbose src/app/api/for-quants-lead/route.test.ts -t "a refused alert writes"`

```
 × |jsdom| src/app/api/for-quants-lead/route.test.ts > POST /api/for-quants-lead > founder alert (D-11, D-17) > a refused alert writes notify_attempted_at and the fixed notify_error, never notify_succeeded_at, and the answer is still stored 126ms
AssertionError: expected [] to deeply equal [ Array(1) ]
cmp: identical
 ✓ |jsdom| src/app/api/for-quants-lead/route.test.ts > POST /api/for-quants-lead > founder alert (D-11, D-17) > a refused alert writes notify_attempted_at and the fixed notify_error, never notify_succeeded_at, and the answer is still stored 83ms
```

**2.** Edit in `intro/route.ts`, the `notifyAllocatorOfIntroRequest` call: the `strategy.name,` argument to `strategy.id,`
Command: `npx vitest run --maxWorkers=2 --reporter=verbose src/app/api/intro/route.test.ts -t "keep their arguments"`

```
 × |jsdom| src/app/api/intro/route.test.ts > POST /api/intro — the notices an introduction request sends > the manager and the allocator mails keep their arguments 143ms
AssertionError: expected [ [ 'alloc@test.sec', …(3) ] ] to strictly equal [ [ 'alloc@test.sec', …(3) ] ]
cmp: identical
 ✓ |jsdom| src/app/api/intro/route.test.ts > POST /api/intro — the notices an introduction request sends > the manager and the allocator mails keep their arguments 127ms
```

## Tests removed with their subject

- `route.founder-skip.test.ts` (whole file): the email skip and rejection paths. Its rule, a refused notice is never recorded as delivered, is the refused-alert test.
- `route.test.ts`: the email subject and HTML-escaping cases, the `founder_notify` capture case, the two "email helper throws" resilience cases, the `founder_email_unset` cases (capture, marker, once-per-process) and the two email marker cases. The six new alert tests replace them.
- The marker response-error test no longer expects a `notify_succeeded_at` write from the route.

## Deviations from Plan

**1. [Rule 3 - wrong premise] The intro test could not reach the mails.** Its admin double answered `null` to every read, so the route returned before any mail. It now answers by table and id (empty by default), and `loadManagerIdentity` is controllable.

**2. [Rule 3 - wrong premise] `audit-fanout-integration.test.ts` has no `@/lib/founder-alert` mock** and imports neither changed route. Only the two leftover email-mock names were dropped.

**3. [Rule 1] Test order in `notify-submission/route.test.ts`.** The rate-limit cases' `vi.doMock` outlives `vi.resetModules()`, so the new cases got 429 when placed after them. They now sit above that block, with a comment.

**4.** Commits were made on `phase-304-sentryalerts`, as the brief said; the executor protocol's `agent-*` branch allow-list does not describe this shared phase worktree.

## Left for later plans (not touched)

- `src/app/api/strategies/finalize-wizard/route.ts` still imports `notifyFounderNewStrategy` and `resolveManagerName`.
- `SubmitStep.tsx` still has a comment that calls `notify-submission` an email.

## Not proven

- No real Sentry event was sent. The routes are tested against a stubbed helper and an `after()` double.
- The lead marker writes were not run against a real database.
- Full suites and coverage run in CI only.

## Known Stubs

None.

## Self-Check: PASSED

- The nine modified files are present; `route.founder-skip.test.ts` is absent.
- `e3671428b` and `53506b4ae` are ancestors of HEAD.
