---
phase: 249-testlanes-every-live-db-lane-test-executes-a-fence-timeout-f
plan: 03
subsystem: database
tags: [sanitize_user, gdpr, gotrue, migration, pg-lane, proof-01, lane-01]
requires: []
provides:
  - "supabase/migrations/20261201150000_sanitize_user_finite_ban.sql: sanitize_user re-based on 20261124120700, banned_until = 9999-12-31 00:00:00+00, catalogue-only self-verify"
  - "supabase/migrations/down/20261201150000-rollback.sql: manual rollback to the 20261124120700 body"
  - "src/__tests__/sanitize-user-finite-ban.test.ts: S0..S4 finite-ban pin with calibrate twins"
affects: [249-testlanes]
tech-stack:
  added: []
  patterns: ["byte-copy re-base via sed -n range plus a one-line non-comment diff proof", "catalogue-only DO $verify$ block", "text pin resolves the latest definition by filename"]
key-files:
  created:
    - supabase/migrations/20261201150000_sanitize_user_finite_ban.sql
    - supabase/migrations/down/20261201150000-rollback.sql
    - src/__tests__/sanitize-user-finite-ban.test.ts
  modified:
    - supabase/schema/functions/sanitize_user.sql
key-decisions:
  - "Route C (CONTEXT ruling, relayed 2026-12-01): ONE migration re-bases sanitize_user and changes only the ban value to the finite 9999-12-31 00:00:00+00; nothing in vitest.livedb.* or sanitize-user-rpc.test.ts changes"
  - "The pin strips comments from the whole text before finding the definition, so a header that mentions the old value or the CREATE text cannot be mistaken for a definition or for executable text"
requirements-completed: [LANE-01]
status: complete
commits: 2
plan_head_before: cecd43b5889b2c7115543994276dddf17e93a345
plan_head_after: d8335d407c457ce0f83aa3c1c1109437b656da8d
actuals:
  tokens: 11800
  tasks: 3
  commits: 2
---

# Phase 249 Plan 03: LANE-01 sanitize_user bans an erased account until a finite instant Summary

`sanitize_user` is re-based byte for byte on its latest definition (20261124120700) and writes `banned_until = '9999-12-31 00:00:00+00'::timestamptz` instead of `'infinity'`; GoTrue can read the former and not the latter. A catalogue-only self-verify, a manual rollback and a five-arm text pin ship with it, and a real apply on the Docker-free pg-lane proves GREEN plus three REDs.

`commits: 2` is measured at SUMMARY write time (`git rev-list --count <plan_head_before>..HEAD`); the SUMMARY commit itself follows. Task 3 produced no tracked change (PROOF-01 only ever touched byte-backed files and a transient file that was removed), so it has no commit of its own.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 (tracer) | Pin written RED at HEAD, function statement re-based, snapshot regenerated, pin GREEN | 607e00fd4 |
| 2 | Self-verify, VAC-04 pragma, rollback, gates, pg-lane GREEN + three REDs | d8335d407 |
| 3 | PROOF-01 N1..N4, neighbours, typecheck, lint (verification only, no tracked change) | none |

## Verbatim readings

### Pin RED at HEAD (before the migration existed)

`3 failed | 2 passed (5)`: S2 (snapshot lacks the finite ban, assertion failure), S3 (`CALIBRATION infinite ban: the mutation produced an identical string, so the twin proves nothing`) and S1 failed by assertion; S0 and S4 passed.

### rebase-proof.txt (reproduces the four planning readings; the scratch path in the `wc` line is replaced by a label)

```
## latest definition
supabase/migrations/20261124120700_sanitize_user_attempt_failures.sql
## later mentions
supabase/migrations/20261125151936_commit_scenario_batch_venue_server_identity.sql:92:-- (enqueue_compute_job / mark_compute_job_done / sanitize_user). pg_temp
supabase/migrations/20261126150000_strategy_fills_reread_bound.sql:74:  'The api key whose history this bound names. A bound for another key is replaced or deleted by the writer, never carried across
supabase/migrations/20261127120100_insert_api_key_rpc_and_user_id_immutable.sql:59:-- NO sanitize_in_progress EXEMPTION. Neither object fires on DELETE, and sanitize_user
supabase/migrations/20261127220100_api_keys_insert_fence.sql:45:-- INSERT-only trigger and sanitize_user only deletes.
## drift check
baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0
baseline-content-drift: findings 0
sanitize_user lines: 0
## diff snapshot vs predecessor stmt
240 (extracted predecessor statement, lines)
diff empty
```

Every later hit is a `--` comment or the text of a `COMMENT ON` another object. The newest migration at start was `20261201090000_okx_legacy_fill_fee_sign.sql` locally and on `origin/main`, so the planned timestamp `20261201150000` was free and is used unchanged.

### rebase-diff.txt

```
1 differing non-comment line(s)
line 154
  old:     banned_until        = 'infinity'::timestamptz,
  new:     banned_until        = '9999-12-31 00:00:00+00'::timestamptz,
```

The statement was copied with the `sed -n` range, not retyped. Besides the ban value, the only other edits are comment lines: four new `--` lines above the value, and the one `strategy_shares` comment line that described the old value. The `PERFORM set_config('quantalyze.sanitize_in_progress', 'on', true);` line is byte-identical. The snapshot's regenerated statement and the migration's statement `diff` empty.

### VAC-04 row and pragma

`git show origin/main:supabase/schema/functions/sanitize_user.sql` carries `-- source migration: 20261124120700_sanitize_user_attempt_failures.sql`, so main had not re-based the function.

```
DRIFT	sanitize_user	1	404f0f4c8d5c6f7f82a355f6d283695bc8345ce2375087e33d8bb7bce935ba9e	74620c9c3c019ee782ac4c59df81056c13ac670918c4499b11ff494735b199ec	2
```

The `live` column equals the planning value, so the pragma used is:

```
-- prod-body-ack: 74620c9c3c019ee782ac4c59df81056c13ac670918c4499b11ff494735b199ec
```

It is origin/main's body standing in for PROD, and is earned only if VAC-04 on the PR reports the same hash. The row reports 2 differing lines (the plan did not state that count): the ban line and one more normalized line. The new body hash is `404f0f4c8d5c6f7f82a355f6d283695bc8345ce2375087e33d8bb7bce935ba9e`.

### Gate lines (task 2 step 4)

```
schema-check exit=0     SQL function snapshot is current (148 functions).
mig-dd-selftest exit=0  lint-migration-data-dependence self-test OK (5 refusals, red+green each.)
mig-dd exit=0           lint-migration-data-dependence: corpus 355 migration(s), 437 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.
gdpr exit=0             [check-gdpr-export-coverage] OK - manifest covers all 26 declared user-owned tables (manifest size 41).
guc-selftest exit=0     lint-app-guc self-test OK: 4 finding kinds, red+green each (11 red, 2 green fixtures; 2 kind(s) vitest-covered by declaration).
guc exit=0              app-guc: findings 0
currency exit=0         baseline-currency: carried=352 replay=3 marker-sha=match defects=0
                        baseline-replay: 3 migration(s) newer than the dump: 20261129090000_okx_legacy_fill_quantity.sql 20261201090000_okx_legacy_fill_fee_sign.sql 20261201150000_sanitize_user_finite_ban.sql
                        baseline-replay: excluded 0 reference-data allowlist line(s) naming replayed migrations: (none)
drift exit=1 (EXPECTED)
  content-drift — DRIFT sanitize_user/1 snapshot=74620c9c3c019ee782ac4c59df81056c13ac670918c4499b11ff494735b199ec chain=404f0f4c8d5c6f7f82a355f6d283695bc8345ce2375087e33d8bb7bce935ba9e differing-lines=2
  baseline-content-drift: functions compared 150 — MATCH 146, DRIFT 4, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0
  baseline-content-drift: findings 1
```

The corpus scan of `lint-migration-data-dependence` does not name the new file (0 NEW). The one drift finding is the committed baseline lagging until the post-apply re-dump (Phase 243 plan 05 precedent); no allowlist row was added. `lint-sql-gates --self-test`: `7 rules, red+green each.` The `baseline-replay:` line names the new migration, which is what plan 04's lane boot applies.

### pg-lane (real PostgreSQL 16, no Docker, no shared database)

The apply list is the `apply` array of `test_compute_job_attempt_failures.sql`'s trailing `RED-UNDER-SETUP:` line (47 files, through 20261124120700), then the migration under test, then the scratch gate (scratch only, never tracked): behaviour first (seed an `auth.users` + `profiles` row, call `sanitize_user`, read `banned_until`), then the catalogue check.

```
PL-GREEN exit=0
PL-RED-GATE exit=3
PL-RED-SV-A exit=3
PL-RED-SV-C exit=3
```

PL-GREEN printed both NOTICEs (server notices do print under the lane's psql):

```
psql:supabase/migrations/20261201150000_sanitize_user_finite_ban.sql:328: NOTICE:  00000: Migration 20261201150000: sanitize_user verified (SECURITY DEFINER, search_path pinned, finite ban until 9999-12-31, no infinite ban, sanitize_in_progress signal kept, earlier erasure arms intact).
psql:finite-ban-gate.sql:31: NOTICE:  00000: finite-ban gate: OK
```

PL-RED-GATE (same chain without the new migration; the predecessor writes the infinite ban and the row-level read fails first):

```
psql:finite-ban-gate.sql:31: ERROR:  P0001: finite-ban gate: FAILED (behaviour) sanitize_user returned t, banned_until = infinity, isfinite = f
```

PL-RED-SV-A (scratch copy whose ban line carries `'infinity'::timestamptz`):

```
psql:neutered-infinite.sql:328: ERROR:  P0001: Migration 20261201150000: sanitize_user writes an infinite ban again; GoTrue cannot read such a row, so every admin user read of an erased account fails
```

PL-RED-SV-C (scratch copy whose exemption names `quantalyze.sanitize_in_progresz`):

```
psql:neutered-exemption.sql:328: ERROR:  P0001: Migration 20261201150000: sanitize_user lost the quantalyze.sanitize_in_progress signal, so the deletion-cascade guards refuse the erasure
```

After all four runs `cmp` of the tracked migration against its byte backup was silent (the neuters only touched scratch copies), and no postgres process from the runs survived (each run's data directory is removed by the lane's EXIT trap).

### PROOF-01 on the pin (N1..N4)

Counts: `RED_MISSING|GREEN_MISSING` 0; `RED_OK` 7; `GREEN_OK` 4; `restore cmp exit=0` 4. Each neuter was applied to a byte-backed file (checked with `cmp` first), restored with `cp`, and `cmp`-checked; N3's temp file was removed with `rm` and `test ! -e` held.

- N1, migration: finite literal on the ban line becomes `'infinity'::timestamptz` (line 248).
  RED: `Tests  2 failed | 3 passed (5)`: `RED_OK N1 S1`, `RED_OK N1 S3`. `restore cmp exit=0`. `GREEN_OK N1`.
- N2, snapshot: same swap on its ban line (line 253).
  RED: `Tests  1 failed | 4 passed (5)`: `RED_OK N2 S2`. `restore cmp exit=0`. `GREEN_OK N2`.
- N3, a transient `supabase/migrations/20991231235959_zz_neuter_sanitize_user.sql` as a byte copy of the 20261124120700 migration (a future migration that re-bases onto the infinite ban).
  RED: `Tests  3 failed | 2 passed (5)`: `RED_OK N3 S1`, `RED_OK N3 S2`, `RED_OK N3 S3`. `restore cmp exit=0` (file removed; `git status --porcelain -- supabase/migrations` shows 0 `20991231235959` entries). `GREEN_OK N3`.
- N4, migration: `'quantalyze.sanitize_in_progress'` on the exemption line becomes `'quantalyze.sanitize_in_progresz'` (line 58).
  RED: `Tests  1 failed | 4 passed (5)`: `RED_OK N4 S4`. `restore cmp exit=0`. `GREEN_OK N4`.

### Neighbours, typecheck, lint

```
npx vitest run <pin> jobledger-migrations-schedule-nothing gdpr-export-coverage-hook baseline-content-drift-allowlist
 Test Files  4 passed (4)
      Tests  87 passed (87)
npm run typecheck        exit=0
npx eslint --no-cache src/__tests__/sanitize-user-finite-ban.test.ts   exit=0
npm run schema:functions:check   SQL function snapshot is current (148 functions).
vac04-reader-guards, baseline-redump-wiring, baseline-wiring-claim, sanitize-user (extra neighbours)
 Test Files  4 passed (4)   Tests  40 passed | 9 skipped (49)
```

The 9 skipped are in those extra neighbour files, unrelated to this change. Final state: migration and snapshot `cmp`-identical to their post-implementation backups; pin 5 passed; `git diff --name-only <plan base> -- supabase src/__tests__` lists exactly the four planned files; the N3 temp file is gone.

## Deviations from Plan

None. The plan executed as written. Two notes, neither a deviation: (1) the pin strips `--` comments from the whole text before locating the definition (the plan stripped after extracting the body), a robustness choice so a header naming the CREATE text cannot be taken for a definition; the plan's `functionBody` contract and arm names are unchanged. (2) Task 3 has no commit because it changes no tracked file.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or trust boundary beyond the plan's threat register.

## Ship duties for the orchestrator

- migration-reviewer and rls-policy-auditor must both report no MEDIUM+ finding on this migration and its rollback BEFORE merge (ROADMAP criterion 5); the executor did not spawn them. Record both verdicts in the phase REVIEW.md.
- No `supabase db push` was run and nothing touched TEST or PROD. On merge `supabase-migrate.yml` applies to TEST (`apply-test`) and then PROD with no human gate, through the one serial migration lane; the post-apply baseline re-dump is pre-authorized and regenerates `baseline-carried-migrations.txt`.
- The migration-policy check compares the timestamp with PROD's ledger tip at PR time; if a later migration lands first, re-stamp (file, rollback, header and messages, snapshot) and re-run this plan's verify commands.
- VAC-04 on the PR must report the same `live` hash as the pragma (`74620c9c...b199ec`), or the difference is folded into the migration and the pragma re-derived.
- `baseline-content-drift` is expected red with exactly the one `DRIFT sanitize_user/1` finding until the re-dump (stale-baseline drift counts as green); VAC-08 in `test-db-drift` sees the new body only after apply-on-merge.
- The new migration is loaded by no existing gate's RED-UNDER-SETUP list, so a push to main runs `sql-mutation` FULL with the reason printed ("a migration no gate loads"); accepted and named.
- The first apply on the local-stack lane is plan 04's boot; the P916 arm's GoTrue read there is this fix's behavioural proof. The P916 arm in `src/__tests__/sanitize-user-rpc.test.ts` is byte-unchanged.
- TODOS.md, CHANGELOG.md, VERSION and package.json were not edited (ship step owns the CHANGELOG entry).

## Self-Check: PASSED

- FOUND: supabase/migrations/20261201150000_sanitize_user_finite_ban.sql
- FOUND: supabase/migrations/down/20261201150000-rollback.sql
- FOUND: supabase/schema/functions/sanitize_user.sql (source line names the new migration)
- FOUND: src/__tests__/sanitize-user-finite-ban.test.ts
- FOUND commits: 607e00fd4, d8335d407
