---
phase: 294-keyremoval
plan: 11
subsystem: api
tags: [typescript, nextjs, supabase-rpc, rls, recompute, api-keys, vitest]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "plan 09: deleted_at and reconnected_at on the key rows the dashboard reads, and get_allocator_recompute_state in database.types.ts"
provides:
  - "DAILY_RECOMPUTE_CRON, DAILY_RECOMPUTE_TIME_UTC and nextDailyRecomputeDay, pinned to the PROD cron manifest"
  - "readRecomputeState and buildRecomputeNotes (src/lib/recompute-state.ts)"
  - "dashboard payload fields derivedRowComputedAt and recomputeNotes"
affects: [294-10, 294-12, 294-13]

actuals:
  tokens: 9100
  tasks: 3
  commits: 3
plan_head_before: 4b219319d8ded510228ec8bc276db81ddebfd3e6
plan_head_after: c321b97322c65e32bbb53641db2b3231e1f9f0dd
commits: 3

key-files:
  created:
    - src/lib/recompute-schedule.ts
    - src/lib/recompute-schedule.test.ts
    - src/__tests__/recompute-schedule-pin.test.ts
    - src/lib/recompute-state.ts
    - src/lib/recompute-state.test.ts
  modified:
    - src/lib/queries.ts
    - src/lib/queries.my-allocation.test.ts

key-decisions:
  - "The note's done-signal reuses the equity_curve row the dashboard already read, so the figures and the signal come from one read."
  - "The dashboard calls the status read only when some key carries a lifecycle stamp."

requirements-completed: ["KEY-01"]

coverage:
  - id: D1
    description: "The recompute schedule time and next run day come from one constant that equals the PROD-captured cron"
    requirement: "KEY-01"
    verification:
      - kind: unit
        ref: "src/lib/recompute-schedule.test.ts, src/__tests__/recompute-schedule-pin.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The reader and the pure rule say which removals are still being recomputed, which failed, and never read a failed lookup as nothing pending"
    requirement: "KEY-01"
    verification:
      - kind: unit
        ref: "src/lib/recompute-state.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The My allocation payload carries the raw derived computed_at and the recompute lines"
    requirement: "KEY-01"
    verification:
      - kind: unit
        ref: "src/lib/queries.my-allocation.test.ts#294 KEY-01 - derivedRowComputedAt and recomputeNotes"
        status: pass
    human_judgment: false

duration: "not measured: two sessions, the first one died during Task 3"
completed: 2026-12-22
---

# Phase 294 Plan 11: the pending-recompute note's server read Summary

**The My allocation payload now carries the raw time of the derived figures and one line per disconnected, deleted or reconnected key those figures do not include yet, with the next run time taken from a constant pinned to PROD's cron.**

Nothing renders these fields yet; the mounts are PR3's.

## How this plan ran

A first executor committed Tasks 1 and 2 and died with Task 3 written but uncommitted and unrun. A
second executor checked Tasks 1 and 2, verified and finished Task 3, and wrote this file. The first
session's RED output was lost. **Every RED below was re-captured at HEAD by removing or neutering the
code, so none of it shows that a test was written before its code.** Each edit was made over a byte
backup outside the tree and restored with `cmp` reporting identical.

## Task Commits

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 | `0e38c0bd0` | schedule constant, next run day, pin test |
| 2 | `cab19c56f` | `readRecomputeState`, `buildRecomputeNotes` |
| 3 | `c321b9732` | payload fields `derivedRowComputedAt`, `recomputeNotes` |

## Proofs

### Task 1

Module removed:

```
Tests  no tests
Error: Failed to resolve import "./recompute-schedule" from "src/lib/recompute-schedule.test.ts". Does the file exist?
```

Constant's minute changed from 40 to 41:

```
× DAILY_RECOMPUTE_CRON is the derive-allocator-key-dailies job's schedule
AssertionError: expected '40 0 * * *' to be '41 0 * * *'
     Tests  1 failed (1)
```

Restored (`cmp` identical). Green: `Test Files 2 passed (2)`, `Tests 7 passed (7)`.

### Task 2

Module removed:

```
Error: Failed to resolve import "./recompute-state" from "src/lib/recompute-state.test.ts". Does the file exist?
```

Watermark comparison flipped (`>= micros` to `< micros`):

```
× watermark rule: a watermark older than the change keeps the note even when computed_at is later
× watermark rule: a watermark at or after the change clears the note
     Tests  8 failed | 15 passed (23)
```

Restored (`cmp` identical). Failed rule's `job.updated_at` changed to `job.created_at`:

```
× R2-02: a reused old job that ends failed_final after the change is failed, whatever its created_at
× failed_retry, and a failed_final written before the change, are pending
     Tests  2 failed | 21 passed (23)
```

Restored (`cmp` identical). Green: `Tests 23 passed (23)`.

### Task 3 (each neuter is in `src/lib/queries.ts`, run with `-t '294 KEY-01'`, 8 tests)

| Neuter | Tests seen RED |
| ------ | -------------- |
| `derivedRowComputedAt` dropped from the no-portfolio return | fresh allocator: a refusal row still exposes its raw computed_at |
| `derivedRowComputedAt` dropped from the portfolio return | with a portfolio: a refusal row ...; a failed derived read ... |
| the rule handed `keys: []` | both "one pending line" rows |
| a failed state yields `[]` instead of null | a failed status read ...; a failed derived read ... |
| the watermark forced to year 2000 | a watermark that covers the change yields no line |
| the status read made unconditional | no key with a lifecycle stamp: no line and no status read |
| a failed curve read passed on as "no row" | a failed derived read ... (only after the test fix below) |
| the reader left to read the curve a second time | both "one pending line" rows |

Sample RED lines: `expected undefined to be '2026-12-20T11:00:00+00:00'`, `expected [] to be null`.
Restored (`cmp` identical). Green with the Task 2 file: `Test Files 2 passed (2)`, `Tests 279 passed (279)`.

## Checks

- `npm run typecheck`: exit 0.
- eslint on the seven touched files: exit 0.
- Acceptance greps: time literals in non-test `.tsx` = 0; `derivedCurveComputedAt` in `recompute-state.ts` = 0; `R2-02` and `R2-L1` in the test = 1 each; `buildRecomputeNotes` in `queries.ts` = 2.
- RLS read: `allocator_equity_derived` gives `authenticated` an owner-only SELECT policy, which the reader relies on.
- The wide run (`src/lib src/__tests__ src/app`) was stopped before it finished, on the coordinator's
  laptop-load rule. It gave no result; the full suite runs in CI on the PR.
- Instead, the phase agent ran every test naming `lib/queries.ts` plus this plan's own files (27 files):
  802 passed, 1 failed, `computed-at-reader-census.test.ts` (`classified plumbing at 21 but the walk found 22`).
  Fixed by moving that row and adding one for `recompute-state.ts` (6 sites); that file then: `Tests 18 passed (18)`.

## Deviations from Plan

**1. [Rule 1 - Bug in a test] "a failed derived read gives recomputeNotes null" could not fail.**
- **Found during:** Task 3 neuters. With a failed curve read passed on as "no row", all 8 tests stayed green.
- **Cause:** the test failed the whole `allocator_equity_derived` table, so the reader's `key_inputs` read failed too and returned null whatever the curve failure did.
- **Fix:** the fake client can now fail the `equity_curve` row read alone, and the test uses that. Seen RED (`expected [] to be null`), then green.
- **Commit:** `c321b9732`

**2. `RecomputeState` has no `watermarkPresent` field**, which the plan's return shape names. 294-01's
contract writes `lifecycle_watermark` only when it has a value and omits the key otherwise, so
`watermark: null` already means "key absent".

**3. `readRecomputeState` also takes `opts.curve`**, so the dashboard hands in the row it already read.

**4. The `key_inputs` read takes every `key_inputs:%` row** (limit 500), not only those of reconnected keys.

**5. The dashboard skips the status read when no key has a stamp** and returns `[]`, also when the
derived read failed, since there is no change to report.

No architectural change. No package installed. No database was contacted. No MT5 figure moves (P-12):
stamps and job states only.

## Assumption recorded (flagged by the planner)

When the derived row has no `computed_at` (a book never composed), no line is built. Plan 13 renders
nothing for it. A line there would be a copy decision for the UI-SPEC owner.

## Open

- **A narrow case the contract does not cover.** A book's first ever removal that commits between the
  worker's last lifecycle re-read and its save (the window CONTEXT [C1] accepts) leaves a payload with
  no `lifecycle_watermark`. The reader treats that as legacy, and the later `computed_at` clears the note
  over figures that still omit the change. 294-01 says absence on a new worker's payload means there is no
  change to decide, which does not hold in that window. Closing it means the worker (plan 10) marking its
  payload even when no key has a stamp. Not changed here.
- A malformed `lifecycle_watermark` is reported with `writtenAtMicros`'s "holdings updated_at" wording (LOW).

## Known Stubs

None. `derivedRowComputedAt` and `recomputeNotes` have no renderer until PR3 by design.

## Self-Check: PASSED

The three task commits and the census commit are on the branch; the created files exist.
