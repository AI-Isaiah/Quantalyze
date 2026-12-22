---
phase: 304-sentryalerts-every-founder-alert-reaches-the-founder-through
plan: 03
subsystem: alerting
tags: [sentry, founder-alerts, strategy-submission, finalize-wizard, csv-finalize]
status: complete
requires:
  - "sendFounderAlert (304-01)"
provides:
  - "strategy_submitted raised by the composite arm, the single-key arm and the CSV route"
affects: [304-07]
key-files:
  created: []
  modified:
    - src/app/api/strategies/finalize-wizard/route.ts
    - src/app/api/strategies/finalize-wizard/route.test.ts
    - src/app/api/strategies/csv-finalize/route.ts
    - src/app/api/strategies/csv-finalize/route.test.ts
    - src/__tests__/csv-finalize-after-failloud.test.ts
    - src/__tests__/csv-finalize-cross-submission-merge.test.ts
    - src/__tests__/csv-validate-route.test.ts
key-decisions:
  - "one module-private alertSubmission in finalize-wizard, called by both arms right after the finalize RPC succeeded"
  - "the CSV alert is scheduled right after the fold outcome, ahead of the metadata write"
requirements-completed: []
duration: 3min # from the first edit to the second commit's checks; the reading before it is not counted
completed: 2026-12-22
actuals:
  tokens: 8436
  tasks: 2
  commits: 2
commits: 2
plan_head_before: 7cafe79ad4a169f113861965cc2a6fd9ba71c012
plan_head_after: a58722010dc6499125ff11a5f6cb6d58dd3241cf
---

# Phase 304 Plan 03: a submitted strategy alerts the founder Summary

A submission that lands in `pending_review` now raises one `strategy_submitted` alert carrying the strategy's uuid only. A private contribution raises none. Two of the three paths, the single-key wizard arm and the CSV route, raised no founder notice at all before this plan; only the composite arm sent an email.

No response body, status, write order or error handling of either route changed.

## Task commits

| Task | Commit | What |
|---|---|---|
| 1 | `7594c469c` | both wizard arms; the founder email, the name lookup and the manager's name in the fan-out capture removed |
| 2 | `a58722010` | CSV route and its four test files |

## Verification

- Task 1's six files: `Test Files  6 passed (6)`, `Tests  423 passed (423)`.
- Task 2's eight files: `Test Files  8 passed (8)`, `Tests  299 passed (299)`.
- Extra source-reading tests that name these routes: `Test Files  16 passed (16)`, `Tests  412 passed (412)`.
- `tsc --noEmit -p .` exit 0. `eslint --no-cache` on the plan's paths exit 0.
- `grep -c "sendFounderAlert("`: 1 in each route. `grep -c manager_name` in the wizard route: 0.
- `gitleaks git` over the two commits: no leaks found.

## RED on the unchanged routes

In the lines below `...` stands for the runner's project, file and outer `describe` prefix; the test names and messages are verbatim.

Wizard, `route.test.ts -t "single-key submission"`: `Tests  2 failed | 172 skipped (174)`.

```
 × ... founder alert on a submission > a single-key submission raises strategy_submitted with the strategy's id
 × ... founder alert on a submission > a single-key submission still raises it when the dispatch after the promotion fails
AssertionError: expected [] to strictly equal [ Array(1) ]
AssertionError: expected [] to strictly equal [ Array(1) ]
```

CSV, `route.test.ts -t "304 D-15"`: `Tests  2 failed | 2 passed | 36 skipped (40)`.

```
 × ... a manager CSV submission raises strategy_submitted with the new strategy's id
 × ... the alert goes out even when the classification write after the fold answers 503
AssertionError: expected [] to strictly equal [ [ { …(2) } ] ]
AssertionError: expected [] to strictly equal [ [ { …(2) } ] ]
```

The two "raises none" cases pass on the unchanged route, which raises nothing. The neuters below show they can fail.

## PROOF-01

Each neuter ran as one script under a single `lockf -k /tmp/quantalyze-heavy.lock` hold: `cp` backup to the scratchpad, edit, run, `cp` back, `cmp`, run.

**1. Wizard.** Edit: delete `if (finalized.status !== "pending_review") return;` in `alertSubmission`.
Command: `npx vitest run --maxWorkers=2 --reporter=verbose src/app/api/strategies/finalize-wizard/route.test.ts -t "a contribution raises none"`

```
 × ... CONTRIB-02 private-by-default contribution > a contribution raises none (single-key), and the analytics enqueue is KEPT
 × ... CONTRIB-02 private-by-default contribution > a contribution raises none (composite), and the analytics enqueue is KEPT
AssertionError: expected [ Array(1) ] to strictly equal []
cmp: identical
 ✓ ... CONTRIB-02 private-by-default contribution > a contribution raises none (single-key), and the analytics enqueue is KEPT
 ✓ ... CONTRIB-02 private-by-default contribution > a contribution raises none (composite), and the analytics enqueue is KEPT
```

**2. CSV.** Edit: remove the `if (outcome.status === "pending_review")` wrapper around the `after(...)` in `unifiedCsvFinalizeHandler`.
Command: `npx vitest run --maxWorkers=2 --reporter=verbose src/app/api/strategies/csv-finalize/route.test.ts -t "a CSV contribution raises none"`

```
 × ... [304 D-15] the founder alert > a CSV contribution raises none
AssertionError: expected "vi.fn()" to not be called at all, but actually been called 1 times
cmp: identical
 ✓ ... [304 D-15] the founder alert > a CSV contribution raises none
```

## Tests changed with their subject

- The H-0331 describe (the founder email used the strategy name from the database row) is removed. Its subject, a name in the alert, no longer exists. "the alert names no strategy and no manager" pins the exact argument object in its place.
- The cases that counted founder emails (composite neutrality, H-0322, H-0330) now assert the alert.
- The contribution case now runs for both wizard arms.
- `runScheduledEnqueue` runs every scheduled callback and asserts the enqueue by its effect, where it required exactly one callback.

## Deviations from Plan

None in the routes. Two notes:

- The CSV "503 after the fold" case is built on the fresh arm's `raced` refusal, which needs a `category_id` in the submitted metadata.
- Commits were made on `phase-304-sentryalerts`, as the brief said.

## Known limit

When the same strategy is submitted again within the 60 minutes of the Sentry rule's frequency, the second alert is one more event on the same issue and the rule may send no second mail. The founder has already been told about that strategy. **Closed 2026-12-22, after verification:** the key of `strategy_submitted` now carries the UTC hour, so a resubmission in a later hour is its own issue. One inside the same hour still shares the issue (accepted limit).

## Left for later plans (not touched)

- `notifyFounderNewStrategy` and `resolveManagerName` have no caller left outside `src/lib/email.ts` (304-07).
- `SubmitStep.tsx` still has a comment that calls `notify-submission` an email.
- A comment in `csv-finalize-concurrent-never-classified.test.ts` lists the route's `after()` payloads without the alert.

## Not proven

- No real Sentry event was sent. Both routes are tested against a stubbed helper and an `after()` double.
- `csv-finalize-concurrent-never-classified.test.ts` imports the CSV route and runs only in the local-stack lane, so it was not run here. Its `after` is a no-op.
- Full suites and coverage run in CI only.

## Known Stubs

None.

## Self-Check: PASSED

- The seven modified files are present.
- `7594c469c` and `a58722010` are ancestors of HEAD.
