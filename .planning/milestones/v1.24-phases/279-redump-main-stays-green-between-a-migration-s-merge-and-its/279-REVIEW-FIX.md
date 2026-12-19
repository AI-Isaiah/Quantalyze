---
phase: 279-redump-main-stays-green-between-a-migration-s-merge-and-its
fixed_at: 2026-12-09
review_path: .planning/phases/279-redump-main-stays-green-between-a-migration-s-merge-and-its/279-REVIEW.md
iteration: 1
findings_in_scope: 3
fixed: 3
skipped: 0
status: all_fixed
---

# Phase 279: Code Review Fix Report

## Fixer A

Scope: WR-01, WR-02, WR-03 (minimal fix, no new abstractions). Verification ran in the pinned worktree
`.claude/worktrees/279-fixA`, on the branch `worktree-agent-279-fixA`, against base `780c8b7c1`.
Every neuter was restored from a byte backup with `cp` and confirmed with `cmp`.

| Finding | Commit | Files |
|---|---|---|
| WR-01 | f6affc48f | `scripts/baseline-content-drift-check.mjs` |
| WR-02 | 016e44bb2 | `scripts/baseline-content-drift-check.mjs` |
| WR-03 | 7bdc23129 | `scripts/baseline-content-drift-check.mjs`, `scripts/baseline-redump.mjs` |

Declared counts: drift gate `EXPECTED_ASSERTIONS` 61 -> 67 (WR-01 +1, WR-02 +2, WR-03 +3). Redump stays 216
(only a fixture argument changed, no arm added or removed).

### WR-01: charset refusal in a headered chain segment

**Fix:** `buildChainSql` wraps `extractFunctionDefs` in a try/catch that skips the segment on `err.charsetRefusal` (and
rethrows anything else), so `diffFunctionBodies` inside `checkContentDrift` reports it as the named MEASURE_FAIL.

**Arm:** `WR-01` (headered chain file defining `public.fú()` driven through the real `checkRepo` and `report()`).

- Neuter: the arm was written BEFORE the fix (the fix was absent).
- Command: `node scripts/baseline-content-drift-check.mjs --self-test`
- RED: `SELF-TEST FAIL: WR-01: a headered chain file with a non-ASCII identifier is the named charset-refusal MEASURE_FAIL and report() exits 1, never an uncaught throw` (exit 1; the run also printed the 62-vs-61 declared-count line because the count was bumped with the fix)
- GREEN (after the fix): `baseline-content-drift self-test OK: 62 assertions (declared 62) ...`

### WR-02: two untested fail-closed branches

**Fix:** two arms, no production change.

**Arm WR-02a** (ambiguous source): two chain files define `alpha/0` under different headers; asserts no source and the DRIFT stays a `content-drift` finding with no awaiting row.

- Neuter edit: `for (const key of ambiguous) sources.delete(key);` commented out (line 781 at the time).
- Command: `node scripts/baseline-content-drift-check.mjs --self-test`
- RED: `SELF-TEST FAIL: WR-02: a function two chain files attribute to different sources gets no source, and its DRIFT stays a content-drift finding` (exit 1)
- Restore: `cp drift.pre-neuter` back, `cmp` clean. GREEN: `baseline-content-drift self-test OK: 64 assertions (declared 64)`.

**Arm WR-02b** (multi-definition header segment): one header followed by `alpha` and `beta`; asserts neither gets a source and the DRIFT stays a finding.

- Neuter edit: `if (defs.length !== 1) continue;` -> `if (defs.length === 0) continue;`
- Command: `node scripts/baseline-content-drift-check.mjs --self-test`
- RED: `SELF-TEST FAIL: WR-02: a header segment with two definitions gives neither a source, and the DRIFT stays a content-drift finding` (exit 1)
- Restore: `cp` then `cmp` clean. GREEN: `baseline-content-drift self-test OK: 64 assertions (declared 64)`.

### WR-03: awaiting only when the source migration exists in the tree

**Fix:** `checkContentDrift` takes a lazy `migrations` option (a Set or a thunk, default "not supplied" = null), loaded at most
once and only for an uncarried source. A row is awaiting only if `onDisk.has(source)`. A null listing is ONE MEASURE_FAIL and the
rows stay findings. `checkRepo` resolves it lazily from the top-level `*.sql` of `opts.migrationsDir` (default
`supabase/migrations`), so the headerless synthetic `checkRepo` vitest arms never read it. The drift-gate header's FAIL-CLOSED
paragraph states the predicate.

**Ripple:** `scripts/baseline-redump.mjs`'s contract arm ("the drift gate's REAL report() on an uncarried redefinition ...")
went red (`FAIL` on that line) because its synthetic corpus passed no listing. Fixture-only fix: `migrations: new Set([dSrc])`.
The predicate is not weakened. Redump self-test back to `216 assertion(s)`.

**Arms** (RED-first: written before the code, the option was ignored so the missing-file rows read awaiting):

- Command: `node scripts/baseline-content-drift-check.mjs --self-test`
- RED before the fix:
  ```
  SELF-TEST FAIL: E2E-FILES: a header naming a migration that does not exist on disk stays one content-drift finding, never awaiting
  SELF-TEST FAIL: WR-03: an uncarried source absent from the migrations listing stays a content-drift finding, never awaiting
  SELF-TEST FAIL: WR-03: an unreadable migrations listing is one MEASURE_FAIL and the row stays a finding
  exit 1
  ```
- GREEN after the fix: `baseline-content-drift self-test OK: 67 assertions (declared 67)`.
- Neuter on the finished code: `if (onDisk?.has(source)) {` -> `if (true || onDisk?.has(source)) { // NEUTER`. Same three
  `SELF-TEST FAIL` lines, exit 1. Restored with `cp` and `cmp`; GREEN again at 67/67.

### Six-tree historical replay (plan 01 Task 3, with the migrations directory added)

Each tree extracted with `git archive <sha> supabase/schema/baseline.sql supabase/schema/baseline-carried-migrations.txt supabase/schema/functions supabase/migrations`
and run through `checkRepo({ snapshotFile, chainDir, markerFile, migrationsDir })` by a scratch probe (not committed):

```
416a2efb6 ok true findings 0 measureFails 0 awaiting ["enforce_api_keys_insert_writer_fence/0 SNAPSHOT_MISSING 20261127220100_api_keys_insert_fence.sql"]
9a6e30391 ok true findings 0 measureFails 0 awaiting ["set_compute_job_seed_hold/3 SNAPSHOT_MISSING 20261128120000_compute_job_seed_hold.sql"]
07fd2c9c1 ok true findings 0 measureFails 0 awaiting ["first_hop_enqueue_sweep/0 DRIFT 20261128210000_deadleftovers_drop.sql"]
dc3d3dd7c ok true findings 0 measureFails 0 awaiting ["sanitize_user/1 DRIFT 20261201150000_sanitize_user_finite_ban.sql"]
d96d15669 ok true findings 0 measureFails 0 awaiting ["ops_staleness_check/0 DRIFT 20261202160000_ops_staleness_delivery_and_episodes.sql"]
7b26ee804 ok true findings 0 measureFails 0 awaiting ["enqueue_ledger_refresh_for_strategies/0 DRIFT 20261206103400_ledger_fanout_key_ahead_releases_cap.sql"]
```

All six green, each with exactly the attributed function awaiting.

### Final verification tails (HEAD at the WR-03 commit)

```
node scripts/baseline-content-drift-check.mjs --self-test  -> baseline-content-drift self-test OK: 67 assertions (declared 67) ...
node scripts/baseline-content-drift-check.mjs              -> functions compared 150 ... / findings 0 / awaiting-redump 0
node scripts/baseline-redump.mjs --self-test               -> baseline-redump self-test OK: 216 assertion(s)
node scripts/check-baseline-currency.mjs --self-test       -> === SELF-TEST PASSED: 49/49 declared assertions ...
npx vitest run src/__tests__/baseline-content-drift-allowlist.test.ts src/__tests__/baseline-redump-wiring.test.ts
                                                           -> Test Files 2 passed (2), Tests 37 passed (37)
```

WR-04 and the Info findings were out of scope for this round and are untouched.

## Fixer B

### WR-04: `tolerateBaselineDrift` tolerated exactly the real-drift reds Phase 279 leaves behind

**Status:** fixed (retired at its only production call site; the option itself is left in `classify-changed-paths.mjs`, uncalled by production code).

**Decision (orchestrator):** after Phase 279 a migration awaiting its re-dump is a green `awaiting-redump` verdict, so every DRIFT / SNAPSHOT_MISSING `##[error]` row left is real drift. The tolerance would have accepted real drift as a proven-green predecessor. A predecessor red for real drift now runs FULL, the fail-safe direction.

**Files modified:**
- `scripts/sql-gate-subset.mjs`: `derivePush` calls `predecessorVerdict(pushRange.sha, fetchPredecessor)`, the same strict two-argument form as the docs-only path. The now-unused `fetchJobLog` parameter and the `readJobLog` import are dropped. The call-site comment says why. Three self-test arms exercised the tolerated path through `sql-gate-subset` (narrows on drift, cancelled `sql-mutation`, five-row reason cap); they became one arm pinning that a drift-only red predecessor stays FULL naming the red `sql-gate-lint`, with the job log never read. `FIVE_ROWS` removed; `EXPECTED_ASSERTIONS` 99 to 94 (31 rows to 29), deliberate.
- `scripts/classify-changed-paths.mjs`: `predecessorVerdict` docblock only (no production caller passes the opt-in any more). `toleratedDriftVerdict` and the option are untouched, so its own self-test arms still cover them.
- `src/__tests__/contracts/ci-docs-path-filter.contract.test.ts`: the D-04 arm used to REQUIRE the opt-in (`optIns.length === 1`). It now pins that the one production call (`pushRange.sha`) has exactly the arguments `["pushRange.sha", "fetchPredecessor"]`, with a vacuity fence on the call count and a message naming Phase 279 and the reason.

### PROOF-01

**Neuter:** the unfixed contract arm was run against the unchanged code (opt-in present), then the fixed `scripts/sql-gate-subset.mjs` had the opt-in re-added with `sed` (backup in the scratchpad, restored with `cp` then `cmp`, which printed `RESTORED`).

**Command:** `npx vitest run src/__tests__/contracts/ci-docs-path-filter.contract.test.ts -t 'WR-04'`

**RED (neuter re-adds `{ tolerateBaselineDrift: true, fetchJobLog: undefined }`):**
```
 × D-04 + Phase 279 WR-04: no caller opts into the tolerance; both `classifyPushRange` and `sql-gate-subset.mjs` call predecessorVerdict with exactly two arguments 5ms
+   "{ tolerateBaselineDrift: true, fetchJobLog: undefined }",
      Tests  1 failed | 66 skipped (67)
```
(Before the code change, against the original opt-in `{ tolerateBaselineDrift: true, fetchJobLog }`, the same arm printed `+   "{ tolerateBaselineDrift: true, fetchJobLog }",` and `Tests  1 failed | 66 skipped (67)`.)

**GREEN (restored fix, whole file):**
```
 Test Files  1 passed (1)
      Tests  67 passed (67)
```

**Other gates:**
- `npx vitest run lint-migration-role-switch mutation-runner-floors sql-mutation-scope-step pushed-migration-files`: `Test Files  4 passed (4)`, `Tests  180 passed (180)`.
- `node scripts/sql-gate-subset.mjs --self-test`: `=== SELF-TEST PASSED: 29/29 rows, 94/94 assertions ===`.
- `node scripts/classify-changed-paths.mjs --self-test`: `=== SELF-TEST PASSED: 25/25, every verdict fired on its own input ===`.

**Verification ran in:** the isolated fixer worktree (branch `worktree-agent-279-fixB`), `node_modules` symlinked to the shared install.
