---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
plan: 05
subsystem: testing
tags: [database-types, static-gate, DEAD-05, vitest]
requires: []
provides:
  - "DEAD-05 static gate: every function declared in src/lib/database.types.ts has a supabase/schema/functions/<name>.sql file"
affects: [224-08]
tech-stack:
  added: []
  patterns: ["static source-slice gate with liveness arms"]
key-files:
  created:
    - src/__tests__/database-types-functions-have-schema-files.test.ts
  modified:
    - src/lib/database.types.ts
    - src/__tests__/critical-regressions.test.ts
    - TODOS.md
key-decisions:
  - "database.types.ts is a hand-curated partial declaration, not a regeneration target; no workflow file grows (CONTEXT DEAD-05, 2026-11-28)"
requirements-completed: [DEAD-05]
status: complete
actuals:
  tokens: 6000
  tasks: 2
  commits: 2
plan_head_before: 6879a682a4a0c615dd0833a955e2f6ca8102b9e1
plan_head_after: 232d8218788202cd91e9a79a053292f7c6f01338
commits: 2
---

# Phase 224 Plan 05: DEAD-05 types gate Summary

A vitest gate fails, naming the function, whenever `src/lib/database.types.ts` declares a function with no `supabase/schema/functions/<name>.sql`; the one stale declaration (`create_allocator_connected_strategy`) is removed and the file's header records that it is hand-curated.

## Commits

- `e095f5cde` test(224-05): the gate plus removal of the stale declaration
- `232d82187` docs(224-05): header decision, critical-regressions header pin, TODOS entry deleted

## PROOF-01 evidence (verbatim)

### RED, pre-fix (declaration still present)

```
 FAIL  |jsdom| src/__tests__/database-types-functions-have-schema-files.test.ts > DEAD-05: database.types.ts functions have schema files > every declared function has supabase/schema/functions/<name>.sql
AssertionError: declared in database.types.ts with no supabase/schema/functions file: expected [ Array(1) ] to deeply equal []

- Expected
+ Received

- []
+ [
+   "create_allocator_connected_strategy",
+ ]

 Test Files  1 failed (1)
      Tests  1 failed | 2 passed (3)
```

### GREEN, after deleting the declaration (lines 4033-4051)

```
 Test Files  1 passed (1)
      Tests  3 passed (3)
```

### RED, neutered copy (`compute_similarity` renamed to `compute_similarity_probe` in place, byte backup in a mktemp dir)

```
AssertionError: declared in database.types.ts with no supabase/schema/functions file: expected [ 'compute_similarity_probe' ] to deeply equal []
+   "compute_similarity_probe",
      Tests  1 failed | 2 passed (3)
```

### Restore and GREEN

```
cp "$T/types.bak" src/lib/database.types.ts && cmp "$T/types.bak" src/lib/database.types.ts
CMP_OK

 Test Files  1 passed (1)
      Tests  3 passed (3)
```

Other checks: `npx tsc --noEmit -p tsconfig.json` clean (run after the declaration removal); `npx eslint` on the new test clean; `critical-regressions.test.ts` plus the new gate: 195 passed. `git diff --stat -- .github` empty (no workflow touched). `git grep '164.5-STALE-GENERATED-TYPES'` outside `.planning` and `CHANGELOG.md` prints nothing.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] critical-regressions.test.ts pinned the old header**
- **Found during:** Task 2
- **Issue:** `[#14] database.types.ts hand-patch integrity` asserted the string `GENERATED FILE — do not hand-edit`, which the plan's acceptance criteria require to be absent (count 0). The two could not both hold.
- **Fix:** the first `it` now asserts `hand-curated partial declaration` (the new header decision) and its comment follows. The HAND-PATCHED / migration-115 pins are untouched.
- **Files modified:** `src/__tests__/critical-regressions.test.ts`
- **Commit:** `232d82187`

## Notes for plan 08 (PR-2)

This gate forces plan 08 to remove the `get_admin_compute_jobs` declaration in the same change that deletes `supabase/schema/functions/get_admin_compute_jobs.sql`.

Out of scope, left alone: several scripts under `scripts/` mention `TODOS.md` in comments; none cites `164.5-STALE-GENERATED-TYPES`. The CHANGELOG entry naming the closed TODOS id is written at ship time.

## Known Stubs

None.

## Threat Flags

None.

## Self-Check: PASSED

- FOUND: src/__tests__/database-types-functions-have-schema-files.test.ts
- FOUND commits e095f5cde and 232d82187 (ancestors of HEAD)
