---
phase: 269-recompute-a-recompute-that-fails-halfway-or-races-a-classifi
plan: 01
subsystem: database
tags: [postgres, supabase-migration, security-definer, rls, sql-gate, mutation-runner, anti-skip-census]
requires: []
provides:
  - "public.strategy_refresh_snapshots side table (service-role-only, deny-all RLS)"
  - "public.capture_refresh_snapshot(uuid, uuid) -> 'captured' | 'kept'"
  - "public.restore_refresh_snapshot(uuid, uuid) -> 'restored' | 'no_snapshot'"
affects: [269-03, 269-04, 269-06]
tech-stack:
  added: []
  patterns:
    - "typed snapshot columns (SQL NULL stays SQL NULL), per-kind payload/computed_at CHECK"
    - "capture = one INSERT ... ON CONFLICT whose update arm fires only for a different chain id"
key-files:
  created:
    - supabase/migrations/20261209150000_refresh_snapshot.sql
    - supabase/migrations/down/20261209150000-rollback.sql
    - supabase/tests/test_refresh_snapshot_capture_restore.sql
    - scripts/pg-lane/fixtures/46-fixture-strategy-analytics-series-payload.sql
    - supabase/schema/functions/capture_refresh_snapshot.sql
    - supabase/schema/functions/restore_refresh_snapshot.sql
  modified:
    - scripts/dump-sql-functions.ts
    - scripts/baseline-content-drift-check.mjs
    - .github/workflows/ci.yml
    - src/__tests__/drift-check-scripts.test.ts
key-decisions:
  - "Snapshot is typed columns, not a jsonb blob; a NULL per-kind payload means the kind was absent at capture"
  - "Snapshot row is never deleted after a hop-2 success or a restore (overwritten by the next chain, cascades with the strategy)"
  - "Gate setup uses the RLS chain (fixture 10 + rls_policies migration) so the real unit_segments migration applies, instead of modelling the column in a fixture"
requirements-completed: []
duration: about 35 minutes by commit timestamps (base 01:12 to the SUMMARY commit 01:46, UTC+2); not otherwise timed
completed: 2026-12-10
status: complete
commits: 3
plan_head_before: b1d96285a3d4ddf491bbd9545df2c8bbac831712
plan_head_after: 9c545280375236f635d9130faef514955ca6b75f
actuals:
  tokens: 19300
  tasks: 3
  commits: 3
---

# Phase 269 Plan 01: refresh snapshot capture and restore (SQL half of DEBT-10) Summary

**A service-role-only snapshot table plus two SECURITY DEFINER functions: `capture_refresh_snapshot` (once per chain id, one statement) and `restore_refresh_snapshot` (chain-owned, four columns plus the three basis series kinds, `computed_at` preserved), proven by an 11-arm SQL gate in which every arm bites its own arm first.**

## Performance

- Duration: about 35 minutes by commit timestamps (not otherwise timed). Requirement DEBT-10: this plan is the SQL half only; nothing calls capture or restore until plans 03 and 04, so `requirements-completed` is left empty on purpose. Tasks: 3. Commits: 3 (measured from the persisted ledger, `rev-list` over base..HEAD before this SUMMARY commit).
- `actuals.tokens` is chars/4 over the added lines of the realized diff (77179 chars), not a harness count.

## What was built

1. Migration `20261209150000_refresh_snapshot.sql`: table `strategy_refresh_snapshots` (typed columns, per-kind CHECKs, RLS enabled not forced, one deny-all policy, REVOKE ALL then SELECT to service_role), the two functions (no exception handler, `SET search_path = public, pg_catalog`), the ACL restated after the DDL, and a catalogue-only verify block. Header carries the founder ruling, the 8,192-byte metadata CHECK against the 18,054-byte series, the typed-columns reason, the once-per-chain rule, both named residuals and the deploy-order note.
2. Gate `test_refresh_snapshot_capture_restore.sql`, 11 arms in load-bearing order: RESTORE-ABSENT, RESTORE-PRESENT, RESTORE-COLUMNS, RESTORE-COMPUTED-AT, RESTORE-SCOPE, NEW-CHAIN, RETRY-KEEPS, NO-SNAPSHOT, ACL-CAPTURE, ACL-RESTORE, TABLE. One `ALL 11 ARMS EXECUTED` sentinel with an 11-name roster.
3. Fixture 46 adds `payload` to the pg-lane series stand-in (no primary key, on purpose).
4. Rollback (functions, then table), the two generated function snapshots, two `snapshot-only` NAME_SET_RATCHET rows, COMPARED_FLOOR 151 -> 153.
5. The sql-tests sentinel census: ci.yml table row, dated note, SENTINEL_FLOOR 41 -> 42, ARMS_FLOOR 643 -> 654 (sum comment extended), and the drift-check-scripts pin moved with a dated RAISED comment.

## Commits

| Commit | Subject |
| --- | --- |
| 671db1cda | feat(269-01): refresh snapshot table, capture and restore functions, tracer gate |
| d15445541 | test(269-01): once-per-chain, ownership, scope and ACL arms, sql-tests sentinel census |
| 9c5452803 | chore(269-01): rollback, generated function snapshots and the function-name ratchet rows |

## Timestamp check

`supabase/migrations` on this branch and on `origin/main` (fetched this session) both end at `20261207120000_prod_prober_dispatch.sql`, so `20261209150000` is strictly later than every file. No renumbering.

## DIAGNOSTIC mutation run (the 11-arm file, `--file`, verbatim)

```
  baseline  supabase/tests/test_refresh_snapshot_capture_restore.sql — exit 0 (1.0s)
  arm RESTORE-ABSENT           exit   3  RED (identity ok)  (1.2s)
  arm RESTORE-PRESENT          exit   3  RED (identity ok)  (2.0s)
  arm RESTORE-COLUMNS          exit   3  RED (identity ok)  (1.9s)
  arm RESTORE-COMPUTED-AT      exit   3  RED (identity ok)  (2.1s)
  arm RESTORE-SCOPE            exit   3  RED (identity ok)  (2.0s)
  arm NEW-CHAIN                exit   3  RED (identity ok)  (2.1s)
  arm RETRY-KEEPS              exit   3  RED (identity ok)  (2.1s)
  arm NO-SNAPSHOT              exit   3  RED (identity ok)  (1.9s)
  arm ACL-CAPTURE              exit   3  RED (identity ok)  (1.9s)
  arm ACL-RESTORE              exit   3  RED (identity ok)  (1.9s)
  arm TABLE                    exit   3  RED (identity ok)  (1.9s)
  restore   supabase/tests/test_refresh_snapshot_capture_restore.sql — exit 0 (1.9s)
arms: 11/11/0   (executed/annotated/waived)
biting: 11   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 11   (arm lanes actually spawned — tallied inside runLane, independent of the 11 the verdict loop counted; plus 1 baseline / 1 restore leg(s))
No defects in the narrowed scope.
```

The run exits 2 by design in DIAGNOSTIC mode.

## `--parse-only` coverage (plan 06 reads this)

With this plan's file in the corpus:

```
coverage: files 105/132
arms: 0/1191/0   (executed/annotated/waived)
  supabase/tests/test_refresh_snapshot_capture_restore.sql: 11 prose / 11 twin(s) / 0 waiver(s)
✅ No static defects. Every prose marker has a twin and every needle still matches.
```

Plan 06 therefore moves FILES_FLOOR 104 -> 105 and ARMS_FLOOR 1180 -> 1191 in `scripts/mutation-floors.mjs`. Measured at this tree (all red until plan 06, by design): `src/__tests__/mutation-runner-floors.test.ts` (FILES_FLOOR 104 vs 105, ARMS_FLOOR 1180 vs 1191, the naive-vs-parser count, and the IN-05 check), `src/__tests__/mutation-annotation-parser.test.ts` (corpus ratio 131 -> 132, twin count 1180 -> 1191, file-step count 1316 -> 1324), `src/__tests__/lint-sql-gates.test.ts` (`scanned 131 file` -> `scanned 132 file`). `node scripts/lint-sql-gates.mjs` itself reports `scanned 132 file(s); 0 finding(s)`.

## RED-UNDER-SETUP as finally measured

```
scripts/pg-lane/fixtures/01-fixture-core.sql
scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql
scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql
scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql
scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql
supabase/migrations/20260405061912_rls_policies.sql
scripts/pg-lane/fixtures/45-fixture-strategy-analytics-by-basis.sql
scripts/pg-lane/fixtures/46-fixture-strategy-analytics-series-payload.sql
supabase/migrations/20260803150000_strategy_analytics_series_completeness.sql
supabase/migrations/20261127200000_strategy_analytics_unit_segments.sql
supabase/migrations/20261209150000_refresh_snapshot.sql
```

Added beyond the plan's list, each measured: fixture 07 (bootstrap default privileges, so the migration's REVOKE actually bites on the lane), and fixture 10 plus `20260405061912_rls_policies.sql` (the `unit_segments` migration's own verify block demands three strategy_analytics RLS policies; the chain is the one `test_strategy_analytics_unit_segments.sql` already uses). Without them the unit_segments migration fails to apply on the lane (`strategy_analytics lost RLS policy(ies) analytics_read, analytics_insert_deny, analytics_update_deny`).

## PROOF-01 transcripts

### Manual neuter of the migration (byte backup)

- Backup: `cp supabase/migrations/20261209150000_refresh_snapshot.sql <scratch>/migration.bak`.
- Edit: deleted the restore's `DELETE FROM public.strategy_analytics_series WHERE ... AND kind IN (...)` statement (three lines) from the working file.
- Command: `bash scripts/pg-lane/run.sh --workdir <scratch>/lane3 --apply <the 11 setup files above> --gate supabase/tests/test_refresh_snapshot_capture_restore.sql`.
- RED, first failure line verbatim: `psql:supabase/tests/test_refresh_snapshot_capture_restore.sql:482: ERROR:  P0001: TEST FAILED (RESTORE-ABSENT): 1 smoothed_mtm_daily_returns row(s) remain after the restore, but the kind was absent at capture (expected 0)`
- Restore: `cp <scratch>/migration.bak supabase/migrations/20261209150000_refresh_snapshot.sql`, then `cmp <scratch>/migration.bak supabase/migrations/20261209150000_refresh_snapshot.sql` printed nothing (exit 0).
- GREEN, same command: `psql:supabase/tests/test_refresh_snapshot_capture_restore.sql:482: NOTICE:  00000: ALL 11 ARMS EXECUTED (RESTORE-ABSENT, RESTORE-PRESENT, RESTORE-COLUMNS, RESTORE-COMPUTED-AT, RESTORE-SCOPE, NEW-CHAIN, RETRY-KEEPS, NO-SNAPSHOT, ACL-CAPTURE, ACL-RESTORE, TABLE): ...`
- Honest note: the first restore attempt was refused by the worktree guard before its `cp` ran, so one more gate run happened against the still-neutered file (same RED line). The `cp`, the empty `cmp` and the GREEN run above came after that, in separate commands.

### Sentinel census (the anti-skip gate counts the file)

- Measured sentinel line: `grep -a -o -m1 'ALL [0-9]* ARMS EXECUTED' supabase/tests/test_refresh_snapshot_capture_restore.sql` -> `ALL 11 ARMS EXECUTED`.
- Floor moves: SENTINEL_FLOOR 41 -> 42, ARMS_FLOOR 643 -> 654 (643 + 11, the table's own sum). Both are re-derived from the corpus by `ci-anti-skip-gate.contract.test.ts`; the pin in `drift-check-scripts.test.ts` moved with them. Both files pass: `Test Files 2 passed (2)`, `Tests 1024 passed (1024)`.
- Backup: `cp supabase/tests/test_refresh_snapshot_capture_restore.sql <scratch>/gate.bak`.
- Edit: deleted the final `RAISE NOTICE 'ALL 11 ARMS EXECUTED ...'` line (`grep -a -c "ARMS EXECUTED"` then printed 0).
- Command: `npx vitest run src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts`.
- RED, verbatim: `AssertionError: the set of files declaring an 'ALL N ARMS EXECUTED' sentinel no longer matches ci.yml's derivation table. A file gained or lost its sentinel, was renamed, or a new one appeared (which is how the floors get retired by inflation) — update the table AND the floors.: expected [ …(41) ] to deeply equal [ …(42) ]` (5 tests failed in that run).
- Restore: `cp <scratch>/gate.bak supabase/tests/test_refresh_snapshot_capture_restore.sql`; `cmp <scratch>/gate.bak supabase/tests/test_refresh_snapshot_capture_restore.sql` printed nothing (exit 0).
- GREEN: `Test Files  1 passed (1)`, `Tests  33 passed (33)`.

## Other measurements

- `node scripts/baseline-content-drift-check.mjs`: `baseline-content-drift: functions compared 153 — MATCH 148, DRIFT 3, SNAPSHOT_MISSING 2, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `allowlisted rows 3`, `findings 2`. The two findings are exactly `SNAPSHOT_MISSING capture_refresh_snapshot/2` and `restore_refresh_snapshot/2`, the expected pre-apply state (Phase 280 precedent); no allowlist row added. It exits non-zero until the post-apply re-dump, by construction.
- `npm run schema:functions:check`: `SQL function snapshot is current (151 functions).`, gate (a) agrees with 2 ratcheted disagreements carried.
- `npx vitest run src/__tests__/baseline-content-drift-allowlist.test.ts`: 18 passed.
- `node scripts/lint-sql-gates.mjs --self-test` and the corpus run: clean (7 rules; 0 findings). `node scripts/lint-app-guc.mjs --self-test` and corpus: clean (0 findings). `node scripts/lint-migration-data-dependence.mjs`: `83 refusal(s), 83 allowlisted, 0 NEW`. `node scripts/lint-migration-role-switch.mjs`: 0 refusals. `node scripts/verify-plan-anchors.mjs` on the plan: OK.
- Rollback exercised on the pg-lane after the migration: `Rollback 20261209150000: capture_refresh_snapshot, restore_refresh_snapshot and strategy_refresh_snapshots dropped.`

## Deviations from Plan

None requiring a rule. Three plan-permitted adjustments, recorded:

1. RED-UNDER-SETUP gained fixtures 07 and 10 and `20260405061912_rls_policies.sql` (see above). A first attempt modelled `unit_segments` in fixture 46; it was reverted to payload-only after the unit_segments gate's own setup chain was found to apply cleanly, which keeps the real object CHECK on the lane.
2. Restore's UPDATE lists `metrics_json_by_basis` before `series_completeness` and `unit_segments` (column order inside the SET list only), so the RESTORE-COLUMNS twin deletes one whole line without a dangling comma.
3. The RESTORE-ABSENT twin turns the DELETE into `PERFORM 1 FROM ...` (a read-only statement of the same shape) rather than deleting the statement text across lines.

## Full vitest run (measured after the three task commits)

`npx vitest run` over the whole tree: `Test Files 10 failed | 1310 passed | 20 skipped`, `Tests 17 failed | 28837 passed`. Sorted:

- Owned by plan 06, red by design (8 tests, 3 files plus the lint-sql-gates scan count): `mutation-runner-floors.test.ts` (3), `mutation-annotation-parser.test.ts` (4), `lint-sql-gates.test.ts` (1).
- Owned by THIS plan and fixed in a fourth commit: `computed-at-reader-census.test.ts` demanded a SQL CENSUS row for each new function (both name `strategy_analytics_series.computed_at`, class `other-table`). Passes after the fix (17 passed).
- Not touching this plan's files, not fixed, reported: `scripts/factsheet-census/count.test.tsx`, `src/lib/return-stats.single-source.test.ts` (2), `src/app/factsheet/[id]/v2/FactsheetView.window-kpis.test.tsx`, `src/lib/factsheet/compute.conventions.test.ts` (2) and `src/__tests__/test-restore-workflow-wiring.test.ts` (1). Re-run in isolation, `compute.conventions` (2) and `test-restore-workflow-wiring` (1) still fail while the rest pass, so the rest are full-run flakes. None of the six names a file this plan changed; I did not run them at the base commit, so "pre-existing" is an inference, not a measurement.
- `src/__tests__/check-planning-hygiene.test.ts` failed once in the full run and passed in isolation; `npx tsx scripts/check-planning-hygiene.ts` is clean, and `npx eslint` on the one `.ts` test file edited is clean.

## Not measured (stated so nothing is claimed that was not seen)

- The local-stack (`sql-tests`) run of the gate against the real catalogue was NOT executed here (no Docker stack was booted). Read instead: `supabase/schema/baseline.sql` shows exactly three BEFORE UPDATE triggers on `strategy_analytics` (none INSERT, none AFTER), no trigger on `strategy_analytics_series`, no FORCE ROW LEVEL SECURITY on either table, and other gates seed `strategy_analytics` with a bare INSERT of `strategy_id`, so the seeds and the RESTORE-SCOPE arm have no known conflict. The CI `sql-tests` job is what measures it.
- `migration-reviewer` and `rls-policy-auditor` have not run on this migration; V-3 puts them at the orchestrator's review stage before merge.

## Named residuals (founder ruling 2026-12-09, as the ruling words them)

1. A hop-2 job that ends `failed_final` through reclaim exhaustion never runs its handler, so nothing restores it.
2. Hop 1's key-level writes (`csv_daily_returns`, `allocator_equity_derived`, the `api_keys` unit stamp, MT5 clock readings) are not snapshotted.

Both are stated in the migration header. Deploy-order note (also in the header): until this migration is on a database, the worker's capture call fails there and a protected refresh's hop 1 fails TRANSIENT and retries.

## Issues / follow-ups for the orchestrator

- Plan 06: move FILES_FLOOR 104 -> 105, ARMS_FLOOR 1180 -> 1191 and the pins listed under `--parse-only` coverage.
- After the migration applies to PROD: re-dump `supabase/schema/baseline.sql`, delete the two `snapshot-only` rows in `scripts/dump-sql-functions.ts`, and the two SNAPSHOT_MISSING findings clear.
- CHANGELOG themes: `### Added` (a hop-2 failure on a protected refresh can restore hop 1's writes from a server-side snapshot), `### Tests` (the new SQL gate and the sql-tests census), `### Notes` (the two named residuals).

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model; every `mitigate` row is implemented and pinned: T-269-01 and T-269-02 by the ACL-CAPTURE and ACL-RESTORE arms and the verify block, T-269-03 by the TABLE arm, T-269-04 by NO-SNAPSHOT, T-269-05 by RETRY-KEEPS and NEW-CHAIN, T-269-06 by RESTORE-SCOPE, T-269-07 by `SET LOCAL lock_timeout` and new-objects-only DDL.

## Self-Check: PASSED

- Files: `ls` of the rollback and both generated snapshots succeeded, and the migration, gate and fixture 46 were each run on the pg-lane (so they exist). Commits 671db1cda, d15445541, 9c5452803 and the SUMMARY commit appear in `git log -5` on HEAD.
- origin/main (fetched this session) carries no `46-` fixture, still ends its migrations at `20261207120000`, and declares SENTINEL_FLOOR=41, ARMS_FLOOR=643 and COMPARED_FLOOR=151, the same bases this plan moved from. If main moves before merge, re-derive the floors from the corpus rather than adding the moves.
