---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
plan: 03
subsystem: frontend-queries
tags: [dead-code, api_keys, projection, PR-1]
requires: []
provides:
  - owner api_keys projection that names neither history_reconstructed_at nor history_reconstruct_attempts
  - getMyAllocationDashboard without the reconstruct note or its two link reads
affects:
  - PR-2 column drop (now safe on the read side)
tech-stack:
  added: []
  patterns: ["pin the projection against columns a later migration drops"]
key-files:
  created: []
  modified:
    - src/lib/constants.ts
    - src/lib/types.ts
    - src/lib/queries.ts
    - src/lib/queries.test.ts
    - src/lib/queries.my-allocation.test.ts
    - src/lib/sec-005-api-keys-projection.test.ts
    - src/__tests__/api-key-runtime-guard.test.ts
  deleted:
    - src/__tests__/history-reconstruct-cap-twins.test.ts
    - src/__tests__/history-reconstruct-note-predicate-twins.test.ts
    - src/app/(dashboard)/allocations/AllocationDashboardV2.history-reconstruct-failed.test.tsx
decisions:
  - "The two link reads phase151OwnStrategiesRes / phase151StrategyKeyLinksRes (and the local strategy_keys builder narrowing) are deleted with the note: re-grep showed no other reader."
  - "The three role_discriminator_read_failed degradation tests are replaced by one pin that the dashboard makes no strategies/strategy_keys read, because injecting an error on a table nothing reads cannot fail."
requirements: [DEAD-04]
status: complete
commits: 2
plan_head_before: 6879a682a4a0c615dd0833a955e2f6ca8102b9e1
plan_head_after: 083806c0baf4d93824c323add6bf8efd32d5c316
actuals:
  tokens: 15000
  tasks: 2
  commits: 2
---

# Phase 224 Plan 03: Reconstruct-note plumbing out of the TS read path Summary

The owner's `api_keys` read no longer selects the two reconstruct marker columns, and the inert "history could not be rebuilt" note plumbing is deleted from `getMyAllocationDashboard`, so PR-2's column drop cannot fail the whole key list.

## Tasks

| Task | Name | Commit | Files |
| ---- | ---- | ------ | ----- |
| 1 (tracer) | Owner key read: pin, projection, literal type, strict schema | 3609fdd5f | constants.ts, types.ts, sec-005 test, api-key-runtime-guard test |
| 2 | Note producers, constants, link reads, twin tests leave the dashboard | 083806c0b | queries.ts, constants.ts, queries.test.ts, queries.my-allocation.test.ts, 3 deleted test files |

## PROOF-01 (Task 1, byte-for-byte output)

Pre-fix RED (new pin `projects no api_keys column that the Phase 224 migration drops` against unchanged constants):

```
 ❯ |node| src/lib/sec-005-api-keys-projection.test.ts (7 tests | 1 failed) 253ms
   ❯ SEC-005: api_keys column projection (7)
     × projects no api_keys column that the Phase 224 migration drops 3ms

 FAIL  |node| src/lib/sec-005-api-keys-projection.test.ts > SEC-005: api_keys column projection > projects no api_keys column that the Phase 224 migration drops
AssertionError: history_reconstructed_at is dropped by the Phase 224 migration: a select of a dropped column fails the whole owner key list: expected [ 'id', 'user_id', 'exchange', …(19) ] to not include 'history_reconstructed_at'
 ❯ src/lib/sec-005-api-keys-projection.test.ts:177:13

 Test Files  1 failed (1)
      Tests  1 failed | 6 passed (7)
```

GREEN after the select list, literal type and strict schema lose both fields:

```
 Test Files  2 passed (2)
      Tests  36 passed (36)
```
(`src/lib/sec-005-api-keys-projection.test.ts` + `src/__tests__/api-key-runtime-guard.test.ts`)

Final Task 2 verification run (queries.test, queries.my-allocation.test, sec-005, api-key-runtime-guard, `src/app/(dashboard)/allocations`): `Test Files 195 passed (195)`, `Tests 3872 passed (3872)`. `npx tsc --noEmit -p tsconfig.json` exit 0. `npx eslint` on the touched source and test files: clean.

## Acceptance greps

- `grep -cE 'history_reconstruct(ed_at|_attempts)' src/lib/types.ts` = 0; `constants.ts` quoted-name count = 0.
- `queries.ts` reconstruct symbols and `history_reconstruct` = 0; the four constants in `constants.ts` = 0.
- `deriveStrategyLinkedKeyIds` count in `queries.ts` = 2 (kept; `deriveStrategylessKeys` still calls it).
- `history-reconstruct-note-predicate-twins.test.ts` is gone.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Extra test arms for the removed fields**
- **Found during:** Task 1
- **Issue:** `api-key-runtime-guard.test.ts` had, besides the capped-row `it` the plan named, an `it.each` of four "rejects a bad attempt count / marker" rows and an `it.each` "rejects rows missing <field> (strict schema)". With the fields gone the second fails and the first passes vacuously (strict schema rejects the unknown key, not the bad value).
- **Fix:** deleted all three; the base row fixture and its comment lose the two fields.
- **Commit:** 3609fdd5f

**2. [Rule 3 - Blocking] Degradation tests of the deleted link reads**
- **Found during:** Task 2
- **Issue:** three `getMyAllocationDashboard` arms (strategy_keys read error, strategies read error, healthy control) asserted the `role_discriminator_read_failed` Sentry capture and the "reconstruct note names nothing" log line; the reads they injected errors into no longer exist, so the assertions cannot hold.
- **Fix:** replaced by one pin asserting no `strategies` / `strategy_keys` read is made and that book membership equals the eligible set with both tables erroring. The non-vacuity is the audit assertion (a read that returns would fail it).
- **Commit:** 083806c0b

**3. [Rule 3 - Blocking] Local `strategy_keys` builder and `computeJobs` fixture state**
- `phase151StrategyKeysTable` / `StrategyKeyLinkRow` (the local cast in `getMyAllocationDashboard`) had no reader after the link read left, so were deleted; `state.computeJobs` and its `compute_jobs` mock case in `queries.my-allocation.test.ts` served only the removed in-flight read and were deleted. `deriveStrategyLinkedKeyIds`'s doc comment now names its single remaining caller.

## Known Stubs

None.

## Out-of-scope observations

`analytics-service/tests/test_history_reconstruct_cap_twins.py` and `analytics-service/services/equity_reconstruction.py` still cite the deleted TS twin, `HISTORY_RECONSTRUCT_ATTEMPT_CAP` and `RECONSTRUCT_JOB_KIND` by name. Those are the Python half owned by another plan of this phase; CHANGELOG.md and TODOS.md citations are lineage. Not touched here. `database.types.ts` keeps both columns until PR-2, as planned.

## Threat Flags

None. The change only removes columns from a projection and two owner-scoped reads; no new surface.

## Self-Check: PASSED

- Commits 3609fdd5f and 083806c0b are ancestors of HEAD on branch wt/224-p03.
- Deleted files confirmed absent; modified files present.
