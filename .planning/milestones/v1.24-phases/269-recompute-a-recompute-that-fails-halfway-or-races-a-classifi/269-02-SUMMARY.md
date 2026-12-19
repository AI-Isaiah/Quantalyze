---
phase: 269-recompute-a-recompute-that-fails-halfway-or-races-a-classifi
plan: 02
subsystem: api
tags: [csv-finalize, analytics-enqueue, clock-safety, after, next]

requires:
  - phase: 146.2
    provides: the never-classified fill arm and its clock-safety truth table
provides:
  - case 3 ('computing' all-null row) fills instead of refusing, on both arms
  - enqueueCsvAnalytics, awaited on the fill arm, with a loud 503 CSV_PERSIST_FAIL and no placeholder
  - enqueueCsvAnalyticsAfter kept as the after() wrapper for fresh create and plain echo
  - a re-worded unmeasured-computation_status refusal
affects: [269-05 worker post-done class check, 269-06 phase gate]

actuals:
  tokens: 21000
  tasks: 2
  commits: 2

tech-stack:
  added: []
  patterns:
    - "fill arm awaits an extracted enqueue helper; every other caller wraps the same helper in after()"

key-files:
  created: []
  modified:
    - src/app/api/strategies/csv-finalize/route.ts
    - src/__tests__/csv-finalize-cross-submission-merge.test.ts

key-decisions:
  - "No failed placeholder on the fill arm: a 'computing' row has a live job, and the placeholder would stomp it and rebuild data_quality_flags wholesale; the 503 already breaks the wizard out of polling"
  - "An unmeasured computation_status (not a string) stays a refusal with copy that does not claim a compute is running (research A4)"

requirements-completed: [DEBT-12]

duration: 25min
completed: 2026-12-10
status: complete
plan_head_before: b1d96285a3d4ddf491bbd9545df2c8bbac831712
plan_head_after: dafd5308149595988b267418c4492c4e380e1c57
---

# Phase 269 Plan 02: csv-finalize case-3 fill and awaited enqueue Summary

**A classification fill that arrives while an analytics job is computing is applied instead of refused, and the fill arm's recompute enqueue is awaited after the UPDATE, so a dropped enqueue is a 503 rather than silence.**

## Accomplishments

- Truth-table case 3 removed from the refusals: a never-classified row whose analytics read `computing` with every clock-safety KPI NULL now fills on the series-bearing arm and on the empty-series arm. Case 2 (a KPI present) still refuses, case 4 still fills.
- `enqueueCsvAnalytics` extracted from the `after()` body (40001 retry-once, every `console.warn`, both Sentry captures unchanged). It returns `{ ok: true } | { ok: false; lostRace; message }`.
- `enqueueCsvAnalyticsAfter` is now `after(async () => ...)` over that helper and writes the failed placeholder with the same copy selection as before. Fresh create and plain echo are unchanged.
- The fill arm awaits `enqueueCsvAnalytics` after the awaited classification UPDATE and before the response. On failure it answers 503 `CSV_PERSIST_FAIL` with `NO_STORE_HEADERS`, copy saying the classification was applied and the recalculation was not queued, and no placeholder.
- The unmeasured-status corner (`computation_status` did not come back as a string) stays a 409 refusal under a new reason and new copy ("could not confirm the current state of its analytics"), with no claim that a compute is running.
- Comment blocks corrected: the BL-02 paragraph gets a dated Phase 269 correction (route order is UPDATE then awaited enqueue; old sentences kept as lineage), the truth table lists case 3 as FILL with why it is now safe, and the "window is narrowed" paragraph became the one residual the founder ruling names (worker dying between its done-mark and the post-done class check while a fill lands), recorded and not swept.

## Task Commits

1. Task 1 (tracer): `bdbbd6024` feat(269-02): fill a case-3 'computing' row and await the fill arm's analytics enqueue
2. Task 2: `dafd53081` test(269-02): pin the loud 503, the refusals that stay, and correct the case-3 comments

## PROOF-01 transcripts

Backup of the route: `269-02-route.bak` in the session scratchpad; every restore was `cp` then `cmp` (empty output, exit 0).

### N1 (Task 1, on the UNMODIFIED route, new test already written)

Command: `npx vitest run src/__tests__/csv-finalize-cross-submission-merge.test.ts -t "269"`

First failing assertion, verbatim:

```
AssertionError: a classification fill arriving while a recompute is in flight was refused again (DEBT-12 acceptance (a): the fill is never refused): expected 409 to be 200 // Object.is equality
 ❯ src/__tests__/csv-finalize-cross-submission-merge.test.ts:2525:7
```

Tests line: `Tests  1 failed | 58 skipped (59)`. The red state was not committed.

### N2 (reinstate the 'computing' refusal)

Neuter: after the `computationStatusUnmeasured` block, inserted `if (storedKpis !== null && storedKpis.computation_status === "computing") { return refuse("NEUTER N2: computing refusal reinstated", "NEUTER N2"); }`.

RED (first line is the case-3 fill test):

```
 × [269 / DEBT-12] CASE 3: a 'computing' all-null row FILLS, and the fill's enqueue is awaited after the UPDATE 10ms
 × [269 / DEBT-12] CASE 3 on the EMPTY-SERIES arm too: it FILLS, and no enqueue is issued (there is no series to recompute) 1ms
 × [269 / DEBT-12] a FILL whose awaited enqueue FAILS is a loud 503 that says the classification WAS applied, and writes no placeholder 1ms
 × [269 / DEBT-12] a 40001 that loses its single retry on the FILL arm is also a 503 with no placeholder 1ms
AssertionError: a classification fill arriving while a recompute is in flight was refused again (DEBT-12 acceptance (a): the fill is never refused): expected 409 to be 200 // Object.is equality
 Tests  4 failed | 4 passed | 57 skipped (65)
```

Restore: `cp` backup over route, `cmp` printed nothing (`cmp_exit=0`). GREEN: `Test Files  1 passed (1)` / `Tests  8 passed | 57 skipped (65)`.

### N3 (fill branch back on after())

Neuter: the fill arm's condition `if (outcome.fillClassification) {` changed to `if (false as boolean) {`, so the fill took the `enqueueCsvAnalyticsAfter` branch.

RED:

```
 × [269 / DEBT-12] CASE 3: a 'computing' all-null row FILLS, and the fill's enqueue is awaited after the UPDATE 9ms
 × [269 / DEBT-12] a FILL whose awaited enqueue FAILS is a loud 503 that says the classification WAS applied, and writes no placeholder 2ms
 × [269 / DEBT-12] a 40001 that loses its single retry on the FILL arm is also a 503 with no placeholder 1ms
AssertionError: the fill arm's enqueue was not awaited: it is observable only after flushAfter(), so a dropped after() callback would be silent: expected "vi.fn()" to be called 1 times, but got 0 times
AssertionError: the 503 envelope must carry ok:false: expected true to be false // Object.is equality
 Tests  3 failed | 5 passed | 57 skipped (65)
```

Restore: `cmp` printed nothing (`cmp_exit=0`). GREEN: `Tests  8 passed | 57 skipped (65)`.

### N4 (placeholder written on the fill failure path)

Neuter: before the 503 return, added `await writeFailedStrategyAnalyticsPlaceholder(outcome.strategyId, "compute job enqueue failed: ...", {..., subcontext: "enqueue-error"})`.

RED:

```
 × [269 / DEBT-12] a FILL whose awaited enqueue FAILS is a loud 503 that says the classification WAS applied, and writes no placeholder 6ms
 × [269 / DEBT-12] a 40001 that loses its single retry on the FILL arm is also a 503 with no placeholder 1ms
AssertionError: a 'failed' placeholder was written over a row a live job may be computing, and rebuilt its data_quality_flags wholesale: expected "vi.fn()" to not be called at all, but actually been called 1 times
AssertionError: a placeholder was written on the fill arm: expected "vi.fn()" to not be called at all, but actually been called 1 times
 Tests  2 failed | 6 passed | 57 skipped (65)
```

Restore: `cmp` printed nothing (`cmp_exit=0`). GREEN: `Tests  8 passed | 57 skipped (65)`.

## Verification results

- `npx vitest run` over the plan's route-reading list: `Test Files  15 passed (15)`, `Tests  843 passed (843)`. The 16th named file, `csv-finalize-concurrent-never-classified.test.ts`, is a live local-stack-lane spec excluded from the default vitest run (`vitest.local-stack-files.ts`); it was NOT run (see Notes).
- `src/__tests__/csv-finalize-cross-submission-merge.test.ts` alone: 65 passed (was 59; +6 new 269 cases).
- `npx tsc --noEmit`: no output (clean).
- `npm run lint`: exit 0; 0 errors, 4 warnings, all in files this plan does not touch (`MetricsColumn.tsx`, `composite-read-path.ts`, `queries.stale-analytics-detail.test.ts`); every check script line printed OK.
- Acceptance greps: `async function enqueueCsvAnalytics(` 1, `await enqueueCsvAnalytics(` 2, `being computed right now` 0, `storedKpis.computation_status === "computing"` 0, `a compute job is in flight on a never-classified row` 0, `computeInFlight` 0, `Phase 269` in route 8, `269 / DEBT-12` in test 8.
- `node scripts/verify-plan-anchors.mjs` on the plan: OK, 8 claims.

## Decisions Made

- Resubmit after the 503: the fill has already landed, so `category_id` is no longer NULL and a resubmit of the same file takes the ALREADY-CLASSIFIED arm (b), a no-op echo that reaches the enqueue site through `enqueueCsvAnalyticsAfter`. That retry is `after()`-scheduled, not awaited, so the 503 copy's "submit the same file again shortly" is true but the retry itself can drop silently the way every non-fill enqueue can.
- No placeholder on the fill failure path (T-269-11): see key-decisions.
- A4 (surfaced for the phase handback): the unmeasured-`computation_status` corner stays a refusal. The column is `NOT NULL DEFAULT 'pending'`, so a non-string reading is schema drift or a projection fault, not case 3.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Stale scratchpad script run by mistake**
- **Found during:** Task 1
- **Issue:** A refused heredoc never wrote my edit script, and I then ran `edit1.py` already present in the scratchpad from an earlier session. It appended one line to `src/lib/queries.anon-read-errors.test.ts`.
- **Fix:** Reverted that single file with `git checkout -- src/lib/queries.anon-read-errors.test.ts` (an unintended change of mine, not uncommitted plan work). `git status` was clean afterwards; the file is in no commit.
- **Files modified:** none (reverted)

**2. [Plan wording] The Task 1 tests were broadened to keep the file green**
- The plan puts the empty-series rewrite in Task 2, but Task 1's verify runs the whole file, and the old empty-series case asserted the refusal. I rewrote it in Task 1's commit. Task 2 added the remaining cases.

No other deviations. No package installs.

## Known Stubs

None.

## Threat Flags

None. The new 503 envelope uses fixed copy, carries `strategy_id` only in `debug_context` as the existing envelopes do, and `no-email-in-copy` and `no-store-coverage` pass.

## Notes for the orchestrator

- `src/__tests__/csv-finalize-concurrent-never-classified.test.ts` (live local-stack lane, VAC-07) mocks `after()` as a no-op and drives real concurrent fills. A fill that wins the compare-and-set now awaits a REAL enqueue against the lane's admin client, where it previously did nothing. I did not boot the lane (Docker), so I have not measured it. It should pass if the lane's `enqueue_compute_job` succeeds for the seeded strategy, and the plan 06 phase gate or whoever runs the lane should confirm.
- CHANGELOG themes for the ship: a classification fill arriving while metrics compute is applied instead of refused (`### Changed`); the fill's enqueue is awaited and a failure is a 503 (`### Fixed`); the new route tests (`### Tests`).

## Self-Check: PASSED

- `src/app/api/strategies/csv-finalize/route.ts` and `src/__tests__/csv-finalize-cross-submission-merge.test.ts` exist and carry the changes above.
- Commits `bdbbd6024` and `dafd53081` are ancestors of HEAD.
