---
phase: 294-keyremoval
plan: 09
subsystem: api
tags: [typescript, zod, supabase-types, api-keys, sec-005, vitest]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "PR1 (#1563): migration 20261221120000 applied on PROD, with the deleted_at and reconnected_at column grants"
provides:
  - "deleted_at and reconnected_at in API_KEY_USER_COLUMNS_ARR, its literal type, ApiKey and the strict ApiKeyRowSchema"
  - "database.types.ts: tombstone columns, nullable api_key_encrypted, p_history_inclusion on disconnect and delete, get_allocator_recompute_state"
affects: [294-10, 294-11, 294-12, 294-13, 294-14, 294-15]

actuals:
  tokens: 2600
  tasks: 2
  commits: 2
plan_head_before: 3bf6546470d9436a6ae6cf21ec1e5b106227a422
plan_head_after: 164e965dfa7d79a0fc2dbc50da4ac2c1dc557d04
commits: 2

key-files:
  created: []
  modified:
    - src/lib/constants.ts
    - src/lib/types.ts
    - src/lib/database.types.ts
    - src/lib/sec-005-api-keys-projection.test.ts
    - src/__tests__/api-key-runtime-guard.test.ts

key-decisions:
  - "database.types.ts is hand-edited, not regenerated (its own header, Phase 224 DEAD-05). No Supabase CLI command was run."
  - "The two api_keys columns in database.types.ts went into the Task 1 commit: the typed client checks the select string, so Task 1 alone does not typecheck without them."

requirements-completed: ["KEY-02", "KEY-01"]

coverage:
  - id: D1
    description: "The user-scoped key lists read deleted_at and reconnected_at, the strict row schema accepts them, and no ciphertext column entered the projection"
    requirement: "KEY-02"
    verification:
      - kind: unit
        ref: "src/lib/sec-005-api-keys-projection.test.ts, src/__tests__/api-key-runtime-guard.test.ts, src/lib/signed-in-dollar-census.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "database.types.ts describes the applied PR1 surface"
    requirement: "KEY-01"
    verification:
      - kind: other
        ref: "npm run typecheck; src/__tests__/database-types-functions-have-schema-files.test.ts"
        status: pass
    human_judgment: false

duration: 20min
completed: 2026-12-21
---

# Phase 294 Plan 09: tombstone columns and types in the app Summary

**The app's key lists now select `deleted_at` and `reconnected_at`, and `database.types.ts` types the PR1 surface.**

## PROD precondition

Read by the orchestrator on 2026-12-21 through the Supabase MCP. The executor has no MCP and did not
re-read these.

- marker: "⛔ PRODUCTION — real customer data. No seeds, no fixtures, no DELETE without a scoped id."
- ledger: holds `20261221120000` (count 1) and it is the tip
- `authenticated` SELECT on `deleted_at` = true, on `reconnected_at` = true
- DELETE on `public.api_keys`: `authenticated` = false, `anon` = false
- `pg_proc` holds exactly one `delete_allocator_api_key(uuid,boolean,text)` and one `disconnect_allocator_api_key(uuid,text)`, both with `p_history_inclusion`
- `get_allocator_recompute_state()` returns `kind, api_key_id, status, created_at, updated_at`

Executor's own repo checks: `65c49ca2f` and `90cd312ce` are ancestors of HEAD, and
`supabase/schema/baseline.sql` carries `GRANT SELECT("deleted_at")` and `GRANT SELECT("reconnected_at")`
to `authenticated`.

## Tasks

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 | `84bfb9cb8` | columns in the list, literal type, `ApiKey`, `ApiKeyRowSchema`, the two `api_keys` type columns, pins |
| 2 | `164e965df` | nullable `api_key_encrypted`, `p_history_inclusion`, `get_allocator_recompute_state` |

## Proofs (RED first)

**Pins added before the code change**, run with
`npx vitest run src/lib/sec-005-api-keys-projection.test.ts src/__tests__/api-key-runtime-guard.test.ts src/lib/signed-in-dollar-census.test.ts`:

```
AssertionError: expected [ 'id', 'user_id', 'exchange', …(17) ] to include 'deleted_at'
AssertionError: expected [] to have a length of 1 but got +0      (runtime guard, "accepts a valid api_keys row" and 12 others)
      Tests  14 failed | 64 passed (78)
```

After the change: `Test Files 3 passed (3)`, `Tests 78 passed (78)`.

**Strict-schema pins** ("rejects rows missing deleted_at / reconnected_at") passed vacuously on the old
code, so they got their own neuter: both schema fields made `.optional()` in `src/lib/types.ts` (byte
backup outside the tree).

```
× rejects rows missing deleted_at (strict schema)
× rejects rows missing reconnected_at (strict schema)
AssertionError: expected [ { …(21) } ] to have a length of +0 but got 1
      Tests  2 failed | 31 passed (33)
```

Restored (`cmp` identical), then 78/78 green.

## Verify results

- `npm run typecheck`: exit 0 (after each task).
- The three pins: 78 passed.
- Types-to-snapshot test, the other readers of `database.types.ts`, `validate-and-encrypt/route.test.ts`
  and `StrategyForm.test.tsx`: `Test Files 14 passed | 1 skipped (15)`, `Tests 684 passed | 16 skipped (700)`.
  The skipped ones were not run here.
- Key-list consumers (queries, `ApiKeyManager`, `AllocatorExchangeManager`, accounttruth and
  holdings-reader censuses): 1114 passed, 1 failed on a 5000 ms timeout in
  `accounttruth-census.test.ts` under load average 35 to 65; that file alone: 54 passed.
- eslint on the five touched files: exit 0.
- `src/lib/sec-005-live-probe.test.ts` (live GRANT against the projection) was not run here: it needs a
  live database.

## Deviations from Plan

**1. [Rule 3 - Blocking] The `api_keys` type columns moved from Task 2 into Task 1.** With only the list
changed, `tsc` failed twice in `src/lib/queries.ts` (`SelectQueryError<"column 'deleted_at' does not
exist on 'api_keys'.">`).

**2. `src/lib/signed-in-dollar-census.test.ts` is unchanged** although the plan lists it. It imports
`API_KEY_USER_COLUMNS` and resolves it at run time, so it holds no copy of the old list. It passes.

**Note:** a docs commit that is not this plan's, `3bf654647` (plans 13 to 15 only), landed on the branch
while this plan ran. `plan_head_before` is that commit, so the two-commit count is this plan's alone.

No MT5 figure moves (P-12): projection and types only.

## Known Stubs

None.

## Self-Check: PASSED

- `84bfb9cb8` and `164e965df` are ancestors of HEAD.
- The five modified files exist and carry the changes (`git diff --stat 3bf654647..164e965df`: 5 files, 80 insertions, 6 deletions).
