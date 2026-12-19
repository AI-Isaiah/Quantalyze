---
phase: 273-syncfaults-a-lost-seed-hold-mark-or-a-moved-mt5-terminal-nev
plan: 01
subsystem: database
tags: [postgres, plpgsql, security-definer, compute_jobs, seed-hold, sql-gate, mutation-runner]

requires:
  - phase: 257-seedhold
    provides: set_compute_job_seed_hold and the seed_hold_ms mark on compute_jobs.metadata
provides:
  - public.clear_compute_job_seed_hold(uuid, uuid, bigint) RETURNS integer, the fenced single-statement clear (plan 02 is the only caller)
  - a 14-arm SQL gate with a RED-UNDER-M twin on every arm
  - manual rollback, generated function snapshot, and every census the new function and gate file move
affects: [273-02-seedhold-reader-and-clear-call]

actuals:
  tokens: 105000
  tasks: 3
  commits: 3
plan_head_before: 208e3d6209ce7f3e7c5d78af02cfbdff0d453695
plan_head_after: f1f1768d28cc60d41ffef05ca0264dc6c549c171

tech-stack:
  added: []
  patterns:
    - "CTE `me` (caller fence) feeding an id-ordered `tgt` CTE with FOR UPDATE OF, then one UPDATE: single-statement fenced clear"
    - "per-scenario claim tokens in a SQL gate so a fence-dropping twin can only bite its own arm"

key-files:
  created:
    - supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql
    - supabase/migrations/down/20261210120000-rollback.sql
    - supabase/tests/test_clear_compute_job_seed_hold.sql
    - supabase/schema/functions/clear_compute_job_seed_hold.sql
  modified:
    - scripts/dump-sql-functions.ts
    - scripts/baseline-content-drift-check.mjs
    - scripts/mutation-floors.mjs
    - src/__tests__/gate-family-meta.test.ts
    - src/__tests__/lint-sql-gates.test.ts
    - src/__tests__/mutation-annotation-parser.test.ts
    - src/__tests__/mutation-runner-floors.test.ts

key-decisions:
  - "Return type integer (rows changed); the caller already knows it owns the strategy from its bound write."
  - "Malformed = what Python parse_seed_hold rejects: only a JSON number whose text is digits-only is a valid mark; everything else is cleared, behind a CASE guard."
  - "Caller fence uses IS NOT DISTINCT FROM beside the explicit NOT NULL term (the set_compute_job_progress shape), so the NOT NULL term is load-bearing and arm 6's twin can bite."
  - "Wrong-kind rows use compute_analytics (registered by the queue migration itself) instead of compute_analytics_from_csv, which would need three more migrations in the apply list."

requirements-completed: [TODO-02]

duration: ~75min
completed: 2026-12-10
status: complete
---

# Phase 273 Plan 01: clear_compute_job_seed_hold Summary

A fenced, single-statement, service-role-only RPC that removes the `seed_hold_ms` mark from every `sync_trades` row of the caller's strategy (any status) at or above the floor the caller just recorded, or malformed, keeping every other metadata key; proved by a 14-arm SQL gate where every arm has a biting RED-UNDER-M twin.

## What was built

- **Migration `20261210120000_clear_compute_job_seed_hold.sql`**: `public.clear_compute_job_seed_hold(p_job_id uuid, p_claim_token uuid, p_recorded_ms bigint) RETURNS integer`, plain `CREATE FUNCTION`, `SECURITY DEFINER`, `SET search_path = public, pg_catalog`, `REVOKE ALL ... FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE ... TO service_role`, COMMENT, and a catalogue-only verify block (no table read, so it applies on schema-only shared TEST). A `me` CTE is the caller fence (kind sync_trades, status running, claim token non-NULL and equal), a `tgt` CTE selects and locks the rows in one `ORDER BY j.id ... FOR UPDATE OF j` pass (waits, never skips, the `_fan_in_lock_rows` order), and one UPDATE strips the key. Header sections cover WHY, WHAT, malformed, the fence, why one statement is enough, lock order, why the unlocked caller read is safe, the `updated_at` bump, and what it does not do.
- **Gate `supabase/tests/test_clear_compute_job_seed_hold.sql`**: 14 arms, no completion sentinel notice (so `.github/workflows/ci.yml` is untouched).
- **Rollback `supabase/migrations/down/20261210120000-rollback.sql`** (manual, callers first, ledger row left in place with the `supabase migration repair` note).
- **Generated snapshot** `supabase/schema/functions/clear_compute_job_seed_hold.sql` via `npm run schema:functions` (header `source migration: 20261210120000_clear_compute_job_seed_hold.sql`).
- **Census updates**, each value measured from the gate's own output (table below).

## [BLOCKING] schema apply

The plan's schema-gate contribution asked for a `supabase db push` task. In this checkout that command targets PRODUCTION (CLAUDE.md), so it was NOT run; no `--linked`, `--project-ref` or `--db-url` command was run and nothing was written to TEST or PROD. The apply was done on a throwaway PostgreSQL 16 pg-lane (Task 1) and the gate ran against it. CI's local-stack lane replays the migration again (D-F replay set: `node scripts/check-baseline-currency.mjs --replay-set` printed `baseline-replay: 1 migration(s) newer than the dump: 20261210120000_clear_compute_job_seed_hold.sql`). The shared databases get it only at merge, through `supabase-migrate.yml` (`apply-test`, then PROD with no human stop). No Docker was started.

**Hand-over: migration-reviewer and rls-policy-auditor must report no MEDIUM+ before the merge (run by the orchestrator).**

## PROOF-01 (V-2) evidence, verbatim

### RED without the migration (arm 1 named)

Lane applied the full setup list minus the new migration, then the gate:

```
psql:supabase/tests/test_clear_compute_job_seed_hold.sql:580: ERROR:  P0001: TEST FAILED (1): public.clear_compute_job_seed_hold(uuid, uuid, bigint) does not exist - this gate has nothing to test and must not skip
CONTEXT:  PL/pgSQL function inline_code_block line 48 at RAISE
```

### GREEN with the migration (pg-lane, full setup list, exit 0)

```
Migration 20261210120000: clear_compute_job_seed_hold installed (catalogue verified: SECDEF, pinned search_path, service_role-only EXECUTE).
arm 1 OK: integer result, SECURITY DEFINER, pinned search_path, service_role-only EXECUTE.
arm 2 OK: running, done, failed_final and failed_retry marks at or above the floor are all cleared.
arm 3 OK: a mark below the floor is kept, one exactly at the floor is cleared.
arm 4 OK: every other metadata key survives the clear.
arm 5 OK: a stale token is a no-op.
arm 6 OK: a NULL token never matches.
arm 7 OK: done, pending, failed_retry, failed_final and wrong-kind callers clear nothing.
arm 8 OK: another strategy's marks are untouched.
arm 9 OK: a row of another kind carrying the key is untouched.
arm 10 OK: 7 malformed marks cleared in one call, the below-floor control kept.
arm 11 OK: SQL NULL, JSON null, array, scalar string and number metadata are untouched, no error.
arm 12 OK: NULL and negative floors raise 22023 and change nothing; 0 is accepted.
arm 13 OK: the definition is one UPDATE statement and reads nothing first.
arm 14 OK: an unknown id returns 0, even with a real token.
```

(No re-apply test: a plain CREATE FUNCTION fails loud on a second apply by design.)

### Twins: `node scripts/mutation-runner/run.mjs --file supabase/tests/test_clear_compute_job_seed_hold.sql` (DIAGNOSTIC, exit 2 by design)

```
  baseline  supabase/tests/test_clear_compute_job_seed_hold.sql — exit 0 (1.0s)
  arm 1                        exit   3  RED (identity ok)  (1.1s)
  arm 2                        exit   3  RED (identity ok)  (1.1s)
  arm 3                        exit   3  RED (identity ok)  (1.0s)
  arm 4                        exit   3  RED (identity ok)  (1.1s)
  arm 5                        exit   3  RED (identity ok)  (1.1s)
  arm 6                        exit   3  RED (identity ok)  (1.1s)
  arm 7                        exit   3  RED (identity ok)  (1.0s)
  arm 8                        exit   3  RED (identity ok)  (1.0s)
  arm 9                        exit   3  RED (identity ok)  (1.0s)
  arm 10                       exit   3  RED (identity ok)  (1.1s)
  arm 11                       exit   3  RED (identity ok)  (1.1s)
  arm 12                       exit   3  RED (identity ok)  (1.0s)
  arm 13                       exit   3  RED (identity ok)  (1.1s)
  arm 14                       exit   3  RED (identity ok)  (1.0s)
  restore   supabase/tests/test_clear_compute_job_seed_hold.sql — exit 0 (1.0s)
coverage: files 105/132
lane-blocked: 0 file(s) probe pg_extension for pg_cron and are not yet annotated — (none; ...)
arms: 14/14/0   (executed/annotated/waived)
biting: 14   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 14   (arm lanes actually spawned — tallied inside runLane, independent of the 14 the verdict loop counted; plus 1 baseline / 1 restore leg(s))
  file test_clear_compute_job_seed_hold.sql: sections 14 / judged 14 / annotated 14 / waived 0 / biting 14
No defects in the narrowed scope.
```

Every arm's twin bit its own arm first on the FIRST run; no waiver (`WAIVED_CEILING` stays 0). Arm 14 needed no layered neuter: every scenario draws its own claim token, so removing the id binding from the caller fence can only matter to arm 14, the one arm that pairs a real token with a foreign id.

### Manual neuter N-SQL-1, the claim-token fence

- Backup: `cp supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql <scratch>/migration.bak`, `cmp` exit 0.
- Edit: replaced `AND m.claim_token IS NOT DISTINCT FROM p_claim_token` with `AND TRUE`.
- Command: pg-lane with the full setup list and the gate (`neuter-fence.txt`), exit 3.
- RED line: `psql:supabase/tests/test_clear_compute_job_seed_hold.sql:580: ERROR:  P0001: TEST FAILED (5): a stale-token clear returned 2 (expected 0)`
- Restore: `cp <scratch>/migration.bak supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql`; `cmp` printed nothing, `cmp-exit=0`.

### Manual neuter N-SQL-2, the floor predicate

- Edit: replaced `THEN (j.metadata ->> 'seed_hold_ms')::numeric >= p_recorded_ms` with `THEN TRUE`.
- Command: same lane command (`neuter-floor.txt`), exit 3.
- RED line: `psql:supabase/tests/test_clear_compute_job_seed_hold.sql:580: ERROR:  P0001: TEST FAILED (3): a clear at floor 2000 returned 2 (expected 1: only the mark at the floor)`
- Restore: `cp` from the same backup; `cmp-exit=0`.

### GREEN after both neuters (restored byte-identical)

`gate-green-after-neuters.txt`: lane exit 0, 14 `arm N OK` lines, 0 `TEST FAILED` lines.

## Lints, each green (list read from the `sql-gate-lint` job's steps in `.github/workflows/ci.yml`)

| Command | Last line / result |
|---|---|
| `node scripts/lint-sql-gates.mjs --self-test` | `lint-sql-gates self-test OK: 7 rules, red+green each.` |
| `node scripts/lint-sql-gates.mjs` | `lint-sql-gates: scanned 132 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).` |
| `node scripts/lint-app-guc.mjs --self-test` | `lint-app-guc self-test OK: 4 finding kinds, red+green each (11 red, 2 green fixtures; 2 kind(s) vitest-covered by declaration).` |
| `node scripts/lint-app-guc.mjs` | `app-guc: findings 0` |
| `node scripts/lint-migration-role-switch.mjs --self-test` | `lint-migration-role-switch self-test OK (4 refusals, red+green each.)` |
| `node scripts/lint-migration-role-switch.mjs` | `... 0 refusal(s).` |
| `node scripts/lint-migration-data-dependence.mjs --self-test` | `lint-migration-data-dependence self-test OK (5 refusals, red+green each.)` |
| `node scripts/lint-migration-data-dependence.mjs` | `corpus 360 migration(s), 443 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.` |
| `node scripts/extract-reference-inserts.mjs --self-test` | `extract-reference-inserts self-test OK: 67 kinds, red+green each.` |
| `node scripts/extract-reference-inserts.mjs --audit` | `extract-reference-inserts audit C5 OK: ... 0 unaccounted.` |
| `node scripts/baseline-content-drift-check.mjs --self-test` | `baseline-content-drift self-test OK: 67 assertions (declared 67) ...` |
| `node scripts/baseline-content-drift-check.mjs` | `findings 0`, `awaiting-redump 1` (below) |

Note: a first pass ran these in one `for` loop piped to `tee` and the self-tests exited 1 with a Node stack tail; run standalone with output redirected to a file, every one of them passed (the loop's pipe is the difference, not the code; not investigated further).

## `updated_at` reader finding (Task 1 step 3)

`grep -l -a "updated_at" supabase/schema/functions/*.sql` gave 11 files; those that also name `compute_jobs`: `enqueue_poll_positions_for_all_strategies`, `update_allocator_mandates`, `set_strategy_fills_reread_bound`, `user_notes_set_updated_at`, `positions_set_updated_at`, `compute_jobs_set_updated_at`, `get_user_compute_jobs`, `sync_strategy_analytics_status`. Read each; the analytics worker and the app were grepped too. Result: nothing treats a bumped `updated_at` on a done, failed_final, failed_retry or running `sync_trades` row as a fact a bump could corrupt.
- `enqueue_poll_positions_for_all_strategies` asks whether a done `sync_trades` row was updated within 30 days. A bump only moves that window later, and only for a strategy whose worker is syncing right now. Not a harm.
- `get_user_compute_jobs` and the admin compute-jobs pages only display the timestamp (cosmetic).
- `okx_archive_fills_chain` reads `updated_at` of its own job kind (`CHAIN_KIND`), not `sync_trades`.
- `sync_strategy_analytics_status` names it only in a comment (it keys on the immutable `created_at`); `set_strategy_fills_reread_bound`, `update_allocator_mandates`, the two `*_set_updated_at` triggers touch other tables.
The finding is named in the migration header ("THE updated_at BUMP").

## NAME_SET_RATCHET branch taken

`npx tsx scripts/dump-sql-functions.ts --check` (after `npm run schema:functions`) exited 1 with `snapshot-only: clear_compute_job_seed_hold`, so the **row WAS added**: one dated `snapshot-only` row (`capturedAt: "2026-12-10"`, `clearedBy: "a re-dump of supabase/schema/baseline.sql taken after its migration applied to PROD"`, reason naming Phase 273 and migration 20261210120000), in the shape of the Phase 280 row (`git show 17ed34853`). Re-run: exit 0, `SQL function snapshot is current (150 functions).` and `DRIFT-05 gate (a): baseline 149 name(s) vs migration-replay 150 name(s) — agree, with 1 ratcheted disagreement(s) carried.` `npm run schema:functions` changed exactly one file under `supabase/schema` (the new snapshot); `git status --porcelain supabase/schema` is empty after the commit.

## Census values, before and after (each read off the named output)

| Constant / pin | Before | After | Read from |
|---|---|---|---|
| `COMPARED_FLOOR` (`scripts/baseline-content-drift-check.mjs`) | 151 | 152 | `baseline-content-drift: functions compared 152 — MATCH 148, DRIFT 3, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `findings 0`; `awaiting-redump 1` (the one awaiting row is `clear_compute_job_seed_hold/3`); dated MOVED note added |
| `FILES_FLOOR` (`scripts/mutation-floors.mjs`) | 104 | 105 | `--parse-only`: `coverage: files 105/132` |
| `ARMS_FLOOR` | 1180 | 1194 | `--parse-only`: `arms: 0/1194/0   (executed/annotated/waived)` |
| `WAIVED_CEILING` | 0 | 0 | unchanged |
| `gate-family-meta.test.ts` keys | `FILES_FLOOR=104`, `ARMS_FLOOR=1180` | `FILES_FLOOR=105`, `ARMS_FLOOR=1194` | same lines |
| `lint-sql-gates.test.ts` `scanned N file` | 131 | 132 | `lint-sql-gates: scanned 132 file(s); 0 finding(s), ...` |
| `mutation-annotation-parser.test.ts` `armsSeen` | 1180 | 1194 | `--parse-only` and failing assertion |
| same, `needles.length` | 1316 | 1329 | failing assertion `expected 1329 to be 1316` (13 `edit` steps) |
| same, `stepsSeen` | 1316 | 1329 | failing assertion `expected 1329 to be 1330` after a first guess of 1330 (arm 1's `sql` step is not a file step) |
| same, both `filesTotal` | 131 | 132 | `coverage: files 105/132` |
| same, `filesAnnotated` and `annotatedFiles` length | 104 | 105 | same; name list gained `test_clear_compute_job_seed_hold.sql` |
| `mutation-runner-floors.test.ts` `totalAnchored` | 1180 | 1194 | `--parse-only` |
| same, GREEN_LOG lines and derived expectations | 1180/104/131 | 1194/105/132 | arms, biting, lane-invocations, scope, coverage, concurrency, mean lines, 1179/1181 offsets, SUBSET 2/105 and 3/105, plus the new per-file row `file test_clear_compute_job_seed_hold.sql: sections 14 / judged 14 / annotated 14 / waived 0 / biting 14` |

`baseline-carried-migrations.txt` and `baseline.sql` are untouched (the post-PROD-apply re-dump moves them). `node scripts/check-baseline-currency.mjs --replay-set`: `baseline-currency: carried=359 replay=1 marker-sha=match defects=0`.

## Verification runs

- `npx vitest run src/__tests__/baseline-content-drift-allowlist.test.ts src/__tests__/drift-check-scripts.test.ts`: 2 files, 1017 tests passed (no flake recurred).
- `npx vitest run src/__tests__/mutation-runner-floors.test.ts src/__tests__/mutation-annotation-parser.test.ts src/__tests__/lint-sql-gates.test.ts src/__tests__/gate-family-meta.test.ts src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts`: green after the census edits (the first run failed 35 tests on the old counts, each failure naming a count this plan moved).
- Directory-reading sweep (`grep -a -l -E "supabase/(migrations|tests|schema)" src/__tests__/*.ts src/__tests__/contracts/*.ts`, 57 files, 56 collected, 1 skipped by design): 54 files passed, 2981 tests passed, 47 skipped, 1 failed: `src/__tests__/check-planning-hygiene.test.ts > the live repository > has zero violations at HEAD` with `Test timed out in 5000ms` (it runs a full-tree scan, and it ran beside 55 other files on a loaded machine). That is unrelated to this plan's change (a timeout, no violation list); re-run ALONE it passed, 71 of 71. Not fixed or edited. Files in `vitest.local-stack-files.ts` are excluded from the default run by design; no local-stack file was run (no Docker started).

## Deviations from Plan

1. **[Rule 3 - blocking, minor] Wrong-kind rows use `compute_analytics`, not `compute_analytics_from_csv`.** Task 1 arm 7/9 said to use `compute_analytics_from_csv`. That kind is registered by migrations 20260522111858 and 20260525074649, which the gate's apply list does not carry. `compute_analytics` is registered by the queue migration itself and passes the kind/target coherence check, and what the arms prove (a kind other than `sync_trades` is fenced out) is the same. Recorded in the gate header.
2. **[Design, within the plan's own words] Caller fence spells the token term as `IS NOT DISTINCT FROM` beside `IS NOT NULL`.** The plan's prose said "token non-NULL and equal"; the 257 function and `set_compute_job_progress` use this pair. With a plain `=` the NOT NULL term is redundant and arm 6's twin (drop the term) could not bite. Behaviour is identical.
3. **[Hook/branch] The pre-commit allow-list for `agent-*` branch names was not applied.** This worktree's branch is `wt/273-p01` (assigned by the orchestrator, a manual plan worktree); the check that HEAD is not detached and not a protected branch passed.
4. `RED-UNDER-SETUP` needed no extra fixture beyond the 257 gate's list; no run aborted for a missing relation or column.

Otherwise none. No auth gates. No Rule 4 stop.

## Known limits (unmeasured / not proved)

- Concurrency is not exercised: one session cannot interleave two statements. Arm 13 pins the single-statement shape; the id-ordered wait-not-skip lock order is argued in the migration header for migration-reviewer, not measured.
- The behaviour on PROD's own Postgres image (`17.6.1.104`) is unmeasured; the gate ran on a local PostgreSQL 16 pg-lane. CI's local-stack lane replays the migration on the pinned `17.6.1.113` image.
- The sweep and census suites ran against this checkout's symlinked `node_modules` (older lockfile than the branch); no node tool failed for a version reason.

## Timestamp re-pick list

`20261210120000` sorts after the PROD ledger tip `20261207120000` and after open PR #1508's `20261209150000`. It is re-picked against origin/main and every open PR immediately before the ship's single CI run. A re-pick renames, and nothing under `analytics-service/`:
- the two filenames (`supabase/migrations/<ts>_clear_compute_job_seed_hold.sql`, `supabase/migrations/down/<ts>-rollback.sql`);
- the gate's `RED-UNDER-SETUP` entry and all 13 `edit` twins' `"file"` values in `supabase/tests/test_clear_compute_job_seed_hold.sql`;
- the rollback's banner text and verify messages;
- the snapshot's `-- source migration:` header (regenerate with `npm run schema:functions`);
- the dated notes naming the file in `scripts/dump-sql-functions.ts` (the new `NAME_SET_RATCHET` row's reason and comment), `scripts/baseline-content-drift-check.mjs` (MOVED note), and the migration's own header and verify messages.
Find every hit with `grep -rl -a 20261210120000 supabase scripts src`.

## Threat Flags

None beyond the plan's `<threat_model>`: the new surface is the one SECURITY DEFINER function, covered by T-273-01 (ACL: catalogue verify block plus arm 1 and its post-apply GRANT twin), T-273-02 (fence: arms 5, 6, 7, 14), T-273-03 (floor: arm 3), T-273-04 (cast guard: arms 10, 11), T-273-05 (lock order), T-273-06 (catalogue-only verify), T-273-07 (pinned search_path). No stubs.

## Self-Check

PASSED. All four created files exist (migration, rollback, gate, generated snapshot). Task commits `541d10003`, `9ce5ec893`, `f1f1768d2` are all ancestors of HEAD. `git diff --stat` against the merge base is empty for `20261128120000_compute_job_seed_hold.sql`, `test_compute_job_seed_hold.sql` and `set_compute_job_seed_hold.sql`; `git diff --name-only` against the merge base over `.github` and `analytics-service` lists nothing; STATE.md and ROADMAP.md untouched. Acceptance greps: `CREATE FUNCTION public.clear_compute_job_seed_hold` 1, `OR REPLACE` 0, `FROM PUBLIC, anon, authenticated` 1, `TO service_role` 1, line-start `-- RED-UNDER-M:` 14, `ARMS EXECUTED` 0, migration timestamp in no file under `analytics-service/`.

## Commits

- `541d10003` feat(273-01): clear_compute_job_seed_hold, the fenced seed-hold clear RPC, and its SQL gate
- `9ce5ec893` chore(273-01): rollback file, generated function snapshot, function census for clear_compute_job_seed_hold
- `f1f1768d2` chore(273-01): mutation and lint census for test_clear_compute_job_seed_hold.sql
- (this SUMMARY: a fourth, docs commit)

## Review fix (migration-reviewer MEDIUM and LOW)

**MEDIUM.** The header claimed "lock_timeout below bounds the wait", but the migration's `SET LOCAL lock_timeout` is scoped to the migration transaction only, so the function's id-ordered wait-never-skip `FOR UPDATE` pass was bounded only by the caller's statement_timeout. Fixed:
- `SET lock_timeout = '3s'` added as a function attribute after `SET search_path` (precedent: `delete_allocator_api_key`, 20260602183000).
- The STEP 3 verify block (still catalogue-only) now asserts `'lock_timeout=3s' = ANY(proconfig)`.
- The header describes the attribute, labels the migration-level `SET LOCAL` as migration-DDL-only, and states that a 55P03 lock timeout rolls the statement back and clears nothing.
- New gate arm 15 asserts the `lock_timeout=3s` proconfig entry. Its RED-UNDER-M twin is a post-apply `sql` step (`ALTER FUNCTION ... RESET lock_timeout`), because an `edit` removing the attribute would trip the migration's own verify block during the apply and the gate would never run.

**LOW.** The header now says the lock pass is "ascending id", equal to the fan-in order of `_fan_in_lock_rows` (which sorts by depth, then id) whenever no sync_trades row has parents.

**Plan 02 contract:** the caller must treat a 55P03 lock timeout from this RPC as a FAILED CLEAR: log it, let the run continue, and accept the over-fetch on the next run.

Evidence (all on the pg-lane, scratch outputs):
- GREEN, full setup list, exit 0: 15 `arm N OK` lines, ending `arm 15 OK: lock_timeout=3s is pinned as a function attribute.` The migration notice now reads `... (catalogue verified: SECDEF, pinned search_path, pinned lock_timeout, service_role-only EXECUTE).`
- `node scripts/mutation-runner/run.mjs --file supabase/tests/test_clear_compute_job_seed_hold.sql`: `arm 15 exit 3 RED (identity ok)`, `arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, `file test_clear_compute_job_seed_hold.sql: sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`, `No defects in the narrowed scope.` Arms 1 to 14 still bite.
- Verify-block neuter (byte backup, `cp` and `cmp`): removing the function attribute from the migration aborts the apply with `ERROR:  P0001: Migration 20261210120000: clear_compute_job_seed_hold missing SET lock_timeout = 3s (its id-ordered lock wait would be unbounded)`, lane exit 3. Restored with `cp`, `cmp-exit=0`, then GREEN again (15 arms).
- `npm run schema:functions` regenerated `supabase/schema/functions/clear_compute_job_seed_hold.sql` (only that snapshot changed). `npx tsx scripts/dump-sql-functions.ts --check`: `SQL function snapshot is current (150 functions).`
- `node scripts/baseline-content-drift-check.mjs`: `functions compared 152`, `findings 0`, `awaiting-redump 1`. `COMPARED_FLOOR` stays 152.
- Censuses re-measured: `--parse-only` `arms: 0/1195/0`, `coverage: files 105/132`, so `ARMS_FLOOR` 1194 -> 1195 (FILES_FLOOR stays 105, WAIVED_CEILING 0), `gate-family-meta` key `ARMS_FLOOR=1195`, parser `armsSeen` 1195 (needles and steps stay 1329: arm 15's twin is a `sql` step), runner-floors `totalAnchored` 1195 plus the GREEN_LOG and offset lines and the per-file row (15/15/15/0/15). `lint-sql-gates` still `scanned 132 file(s); 0 finding(s)`.
- Vitest: `mutation-runner-floors`, `mutation-annotation-parser`, `lint-sql-gates`, `gate-family-meta`, `ci-anti-skip-gate.contract` green (5 files, 369 tests).
