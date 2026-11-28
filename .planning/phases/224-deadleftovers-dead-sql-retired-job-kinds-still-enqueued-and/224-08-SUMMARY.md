---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
plan: 08
subsystem: database-migration
tags: [dead-leftovers, migration, pr-2, first-hop-sweep, int-01, rollback, vac-04]
requires: ["224-01", "224-02", "224-03", "224-04", "224-05", "224-06", "224-07"]
provides:
  - "20261128210000_deadleftovers_drop.sql: drops get_admin_compute_jobs, the history-reconstruct backfill, both trade-read tables and both api_keys marker columns; blocks compute_analytics at both compute_jobs CHECKs (registry row stays); redefines first_hop_enqueue_sweep with the contact-form sentence and rewrites rows holding the old one"
  - "down/20261128210000-rollback.sql, proven on the pg-lane"
  - "test_deadleftovers_drop.sql: 11 arms (D1-D5, K1-K4, C1, C2), every arm biting under the mutation runner"
affects: [224-09, 224-10]
tech-stack:
  added: []
  patterns: ["one-raise-per-arm when another arm's twin must neuter it", "prod-body-ack bound to the PROD-side normalized hash"]
key-files:
  created:
    - supabase/migrations/20261128210000_deadleftovers_drop.sql
    - supabase/migrations/down/20261128210000-rollback.sql
    - supabase/tests/test_deadleftovers_drop.sql
  modified:
    - supabase/schema/functions/first_hop_enqueue_sweep.sql
    - supabase/tests/test_first_hop_enqueue_sweep.sql
    - scripts/dump-sql-functions.ts
    - scripts/baseline-content-drift-check.mjs
    - src/lib/database.types.ts
    - src/__tests__/audit-coverage.test.ts
    - src/__tests__/compute-jobs-kind-check-csv-2026-05-25.test.ts
    - src/__tests__/status-bridge-side-kinds-drift.test.ts
    - src/app/api/admin/compute-jobs/route.ts
    - src/lib/compute-state.ts
    - src/lib/compute-state.test.ts
    - src/lib/display-labels.ts
    - src/app/factsheet-share/[token]/page.test.tsx
    - analytics-service/tests/test_resync_draft_dedup.py
    - docs/runbooks/compute-queue.md
  deleted:
    - supabase/schema/functions/get_admin_compute_jobs.sql
    - supabase/schema/functions/backfill_api_keys_history_reconstructed_at.sql
decisions:
  - "Migration timestamp 20261128210000: later than the PROD and TEST ledger tip 20261128120000 (census Q7), the newest migration on origin/main (20261128120000) and every open PR branch (1432 and 1431 carry no migration)"
  - "One RED-UNDER-SETUP list for the whole gate, built as the union of the three source gates' lists plus 20260412094449 and the sweep chain; it applies on the bare lane with no stub fixture"
  - "K1 and K2 each carry exactly one RAISE (a CASE builds the reason), because a neuter replaces an arm's first RAISE only and K3's twin must neuter both"
  - "No DELETE on compute_job_kinds, no cascading modifier, the sweep COMMENT is not re-issued"
status: complete
commits: 5
plan_head_before: 1599124390a81cdd9f28dd57883f8bce515b32dd
plan_head_after: 4bc4409585065e2dcec6835550ba5e90cc15c830
actuals:
  tokens: 35600
  tasks: 4
  commits: 5
---

# Phase 224 Plan 08: the PR-2 migration Summary

One migration drops the dead SQL leftovers (DEAD-01, DEAD-04), blocks the retired `compute_analytics` kind at both `compute_jobs` CHECKs while its registry row stays (DEAD-02, founder ruling), and makes the first-hop sweep tell the user to use the contact form (INT-01); an 11-arm gate, a lane-proven rollback and the schema-side census moves ship with it.

## Commits

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | 1d29c70ad | DEAD-01: migration drops `get_admin_compute_jobs`; gate arm D1; snapshot, ratchet row, `COMPARED_FLOOR` 152 to 151, types entry, audit example, route comment |
| 2 | 295d111df | DEAD-02: both CHECKs re-declared without the kind; arms K1-K4; TS kind lists, display label, drift floor 10 to 9, resync pin, runbook |
| 3 | 5c815fc96 | DEAD-04: backfill, two trade-read tables, two marker columns; arms D2-D5; rollback file; second ratchet row, floor 151 to 150; types |
| 4 | 2e7d8ccd5 | INT-01: sweep redefined, exact-match UPDATE, arms C1/C2, sweep gate H2/H3 narrowed to the stem, rollback extended, snapshot, `prod-body-ack`, runbook |

The fifth commit (`fix(224-08)`, the `compute-jobs-kind-check-csv-2026-05-25.test.ts` guard, see Deviations) and this SUMMARY follow. Frontmatter `commits: 5` is the measured count (git rev-list from the recorded base) including that fix; this SUMMARY's own commit is not counted.

## Timestamp candidates compared

PROD and TEST ledger tip (census Q7) `20261128120000`; newest `supabase/migrations/*.sql` on origin/main `20261128120000_compute_job_seed_hold.sql`; open PR branches `ship/262-pr2` (1432) and `ship/259-okx-tsgaps` (1431) carry no migration (`gh pr diff --name-only`). Chosen: `20261128210000`.

## PROOF-01, verbatim

### Census (`224-PR2-CENSUS.md`, written by the orchestrator, pasted whole)

```
# Phase 224 PR-2 census (orchestrator, Supabase MCP, 2026-11-28)

Marker query first on each database. Names and counts only: no host, project ref, key, cron command text or view definition.
Regex for Q2-Q4: `\m(get_admin_compute_jobs|backfill_api_keys_history_reconstructed_at|allocator_trade_reads|allocator_trade_read_windows|history_reconstructed_at|history_reconstruct_attempts|compute_analytics)\M`, over the FULL text.

| Query | TEST | PROD |
|---|---|---|
| marker | names TEST | names PRODUCTION |
| Q1 `pg_proc` overloads in `public` | `backfill_api_keys_history_reconstructed_at()`; `get_admin_compute_jobs(p_limit integer, p_offset integer, p_status text, p_kind text, p_exchange text)` | same two, same signatures |
| Q2 `cron.job` hits (jobid, jobname) | none | none |
| Q3 `pg_proc.prosrc` hits in `public` | `_enqueue_compute_job_internal` (both overloads: the expected Phase 106 `compute_analytics` guard); `backfill_api_keys_history_reconstructed_at` (dropped in PR-2) | same |
| Q4 `pg_views` hits | none | none |
| Q5 `compute_jobs` kind `compute_analytics` | total 0, non-terminal 0, days with a created row in the last 90: 0 | total 0, non-terminal 0, days in last 90: 0 |
| Q6 trade-read tables | `allocator_trade_reads` 0, `allocator_trade_read_windows` 0 | 0, 0 |
| Q7 ledger tip `max(version)` | 20261128120000 | 20261128120000 |
| Q8 (INT-01) `strategy_analytics.computation_error ILIKE '%contact support%'` | 0 rows | 0 rows |

Verdict: no HALT condition (Q1 shows only the expected signatures, Q2/Q4 no hits, Q3 only the expected guard and the function PR-2 drops, Q5 no row). Q5 and Q8 are re-taken immediately before PR-2 merges. PR-2's migration timestamp must sort after 20261128120000 and after every migration on open PR branches at that time.
```

The orchestrator re-takes Q5 and Q8 immediately before merge (the migration carries no data-reading guard, by repo lint).

### Gate setup

Every lane command below applies the gate's file-level `RED-UNDER-SETUP` list (59 entries, the new migration last). The list is the union of `test_api_keys_history_reconstruct_marker.sql`, `test_okx_archive_rebuild.sql` and `test_allocator_trade_reads.sql`, plus `20260412094449_compute_jobs_admin_and_defer.sql` for the function and every entry of `test_first_hop_enqueue_sweep.sql`'s list (a set check printed `missing from mine: []`). It applied on the bare lane on the first try; no stub fixture under `scripts/pg-lane/fixtures/` was added. A lane run is `bash scripts/pg-lane/run.sh --workdir <mktemp -d> --apply <list> --gate supabase/tests/test_deadleftovers_drop.sql`, driven through a scratch wrapper that reads the list out of the gate. Because D1 sits first, "RED without the migration" would always name D1; for Tasks 2 to 4 the RED runs therefore use the migration as it stood at the previous task (git HEAD of that task), which is the pre-fix state the new arms must catch.

### Task 1: DEAD-01

```
### T1 lane RED
psql:supabase/tests/test_deadleftovers_drop.sql:53: ERROR:  P0001: TEST FAILED (D1): 1 overload(s) of public.get_admin_compute_jobs still exist; PR-2 drops the function (DEAD-01), its only caller is gone since PR-1.
### T1 lane GREEN
BEGIN
DO
ROLLBACK
### T1 runner
  file test_deadleftovers_drop.sql: sections 1 / judged 1 / annotated 1 / waived 0 / biting 1
No defects in the narrowed scope.
```

### Task 2: DEAD-02

Fixture census, `git grep -nE "'compute_analytics'|\"compute_analytics\"" -- supabase/tests src analytics-service/tests`, on the rebased tree: every hit was one of the expected set: `test_sync_status_analytics_scope.sql` (G1, plan 09), `test_compute_analytics_kind_retired.sql` and `test_enqueue_internal_destrict.sql` (guard assertions), `test_okx_archive_rebuild.sql` (arm-0 twin), the TS lists this task edits, `analytics-service/tests/test_dark_path_deleted.py` (pins the literal ABSENT), plus two comment-only mentions (`test_cron_router.py`, a `src/__tests__/compute-jobs-kind-check-csv-2026-05-25.test.ts` historical list, which needed a fix, see Deviations). No fixture landed after plan 06.

```
### T2 lane RED (migration at its Task-1 state: no CHECK re-declaration)
psql:supabase/tests/test_deadleftovers_drop.sql:91: ERROR:  P0001: TEST FAILED (K1): compute_jobs_kind_check still admits the retired compute_analytics kind (Phase 224 DEAD-02), so a retired-kind job can still be inserted.
### T2 lane GREEN (full list)
BEGIN
DO
DO
DO
DO
DO
ROLLBACK
### T2 runner
  arm D1                       exit   3  RED (identity ok)  (1.9s)
  arm K1                       exit   3  RED (identity ok)  (1.9s)
  arm K2                       exit   3  RED (identity ok)  (1.9s)
  arm K3                       exit   3  RED (identity ok)  (1.9s)
  arm K4                       exit   3  RED (identity ok)  (2.0s)
  file test_deadleftovers_drop.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5
No defects in the narrowed scope.
```

K3 measured: an INSERT of a `compute_analytics` job with a strategy target is refused `sqlstate=23514 constraint=compute_jobs_kind_check`. Vitest on the four TS files: 4 files, 193 tests passed. `extract-reference-inserts --audit`: `audit OK` and `audit C5 OK` (0 unaccounted). `pytest tests/test_resync_draft_dedup.py`: 40 passed.

### Task 3: DEAD-04 and the rollback

```
### T3 lane RED (migration at its Task-2 state: no backfill/table/column drops)
psql:supabase/tests/test_deadleftovers_drop.sql:76: ERROR:  P0001: TEST FAILED (D2): 1 overload(s) of public.backfill_api_keys_history_reconstructed_at still exist; PR-2 drops it with the marker columns it writes (DEAD-04).
### T3 lane GREEN (full list)
BEGIN DO DO DO DO DO DO DO DO DO ROLLBACK
### T3 runner
  arm D1                       exit   3  RED (identity ok)  (2.0s)
  arm D2                       exit   3  RED (identity ok)  (1.9s)
  arm D3                       exit   3  RED (identity ok)  (2.0s)
  arm D4                       exit   3  RED (identity ok)  (2.0s)
  arm D5                       exit   3  RED (identity ok)  (2.0s)
  arm K1                       exit   3  RED (identity ok)  (2.0s)
  arm K2                       exit   3  RED (identity ok)  (2.0s)
  arm K3                       exit   3  RED (identity ok)  (2.0s)
  arm K4                       exit   3  RED (identity ok)  (2.0s)
  file test_deadleftovers_drop.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9
No defects in the narrowed scope.
### T3 rollback probe, forward only (RED)
psql:rollback-probe.sql:21: ERROR:  P0001: PROBE FAILED: get_admin_compute_jobs missing
### T3 rollback probe, forward + rollback (GREEN)
psql:supabase/migrations/down/20261128210000-rollback.sql:522: NOTICE:  00000: Rollback 20261128210000: the two functions, the two empty trade-read tables, the two api_keys marker columns with their CHECK and grant, and both compute_jobs CHECKs with the retired kind are back.
psql:rollback-probe.sql:21: NOTICE:  00000: PROBE OK: every dropped object is back
```

The probe gate lives outside the repo (a scratch directory); it asserts both functions, both tables (empty), both columns, the CHECK, the `authenticated` column grants, the kind CHECK admitting `compute_analytics` and the registry row still present. The Task 3 rollback ran with the lane's `--apply` (one psql run per file), not `--single-transaction`; the file carries no transaction statements, so both forms are equivalent.

`npm run schema:functions:check` clean (148 functions, 2 ratcheted); `lint-migration-data-dependence`: `83 refusal(s), 83 allowlisted, 0 NEW`, `lint-exit=0`; `lint-sql-gates`: 0 findings; `check-gdpr-export-coverage`: OK; `tsc --noEmit`: clean. `baseline-content-drift-check`: `functions compared 150 — MATCH 147, DRIFT 3, ... findings 0` before Task 4 moved the sweep.

### Task 4: INT-01

Step 0, re-base check (at base `1599124390a`, before my migration):

```
$ git grep -lE "FUNCTION (public\.)?first_hop_enqueue_sweep" -- supabase/migrations ':!supabase/migrations/down'
supabase/migrations/20261124120400_first_hop_enqueue_sweep.sql
$ git grep -lE "FUNCTION (public\.)?computation_error_copy" -- supabase/migrations ':!supabase/migrations/down'
supabase/migrations/20260826120000_computation_error_curated_copy.sql
supabase/migrations/20261125212222_computation_error_copy_contact_form.sql
ELSE arm tail of the newest definer (20261125212222):
153:      'Analytics could not complete for this strategy. Retry the sync, or use the contact form if this persists.'
```

The re-base source is unchanged (the one file), and the ELSE tail is the expected one.

```
### T4 lane RED on the pre-fix migration (Task-3 state; D1..K4 pass ahead of C1)
BEGIN DO DO DO DO DO DO DO DO DO
psql:supabase/tests/test_deadleftovers_drop.sql:297: ERROR:  P0001: TEST FAILED (C1): the first-hop sweep still offers a support channel that does not exist in its named-state sentence; the contact form is the one that does (Phase 224 INT-01).
### T4 lane GREEN (full list, final migration)
BEGIN DO DO DO DO DO DO DO DO DO DO DO ROLLBACK
### T4 runner, new gate
  arm D1                       exit   3  RED (identity ok)  (2.0s)
  arm D2                       exit   3  RED (identity ok)  (2.0s)
  arm D3                       exit   3  RED (identity ok)  (2.0s)
  arm D4                       exit   3  RED (identity ok)  (2.0s)
  arm D5                       exit   3  RED (identity ok)  (2.0s)
  arm K1                       exit   3  RED (identity ok)  (2.0s)
  arm K2                       exit   3  RED (identity ok)  (2.0s)
  arm K3                       exit   3  RED (identity ok)  (2.0s)
  arm K4                       exit   3  RED (identity ok)  (2.0s)
  arm C1                       exit   3  RED (identity ok)  (2.0s)
  arm C2                       exit   3  RED (identity ok)  (2.0s)
  file test_deadleftovers_drop.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11
No defects in the narrowed scope.
### T4 runner, sweep gate
  file test_first_hop_enqueue_sweep.sql: sections 14 / judged 23 / annotated 23 / waived 0 / biting 23
No defects in the narrowed scope.
### T4 sweep gate against the NEW body (the deadleftovers setup list, gate = test_first_hop_enqueue_sweep.sql)
psql:supabase/tests/test_first_hop_enqueue_sweep.sql:907: NOTICE:  00000: ALL 23 ARMS EXECUTED (H1,H1b,H6b,H2,H3,H4,H5,H6,H10a,H7,H8,H9,H10b,H10c,H10d,H11,H12,H13a,H13b,H13c,H13d,H14,H14b): public.first_hop_enqueue_sweep() observes ...
```

The sweep gate's own `RED-UNDER-SETUP` stops at `20261124120400`; under it the 23 twins mutate the old body and all bite (runner line above). Against the new body (this plan's list, which ends with the new migration) it executes all 23 arms green.

The UPDATE, proven both ways (seed and probe live outside the repo; row A holds the old sentence exactly, row B the old sentence plus ` (copy)`; `--apply <setup minus migration> <seed> <migration> --gate <probe>`):

```
### UPDATE RED (AND FALSE appended to the WHERE; byte backup taken first)
psql:probe.sql:22: ERROR:  P0001: PROBE FAILED (row A): computation_error reads [Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or contact support if this persists.], expected the new sentence
cmp exit=0
### UPDATE GREEN (restored file)
psql:probe.sql:22: NOTICE:  00000: PROBE OK: row A rewritten to the new sentence with every other column as seeded; near-miss row B byte-unchanged
```

`cmp exit=0` is the restored file against the byte backup; `git status` afterwards shows the migration unmodified. The probe asserts row A's status, both provenance markers, `computed_at` and `computing_started_at` as seeded, and row B byte-unchanged.

Rollback lane run (Task 4 version, with the sweep restored):

```
### T4 rollback probe, forward only (RED)
psql:rollback-probe.sql:22: ERROR:  P0001: PROBE FAILED: get_admin_compute_jobs missing
### T4 rollback probe, forward + rollback (GREEN)
psql:supabase/migrations/down/20261128210000-rollback.sql:749: NOTICE:  00000: Rollback 20261128210000: the two functions, the two empty trade-read tables, the two api_keys marker columns with their CHECK and grant, and both compute_jobs CHECKs with the retired kind, and the 20261124120400 sweep body are back.
psql:rollback-probe.sql:22: NOTICE:  00000: PROBE OK: every dropped object is back and the sweep carries the old body
```

VAC-04 hash row (`node scripts/sql-body-normalize.mjs --diff-bodies supabase/schema/functions/first_hop_enqueue_sweep.sql supabase/schema/baseline.sql`, filtered to the function), field order class / name / arity / chain-hash / PROD-side-hash / differing-lines:

```
DRIFT	first_hop_enqueue_sweep	0	43a75596b597a5f2c34fe076a9bd487e7952160445be6193b4dc53d854c88d5c	5cc6183b61dc6dea57aae1cf10d6694e74f5c257c23e8c2438b35a2951ebf905	2
```

This is exactly the plan's expectation (new hash `43a75596...`, PROD-side `5cc6183b...`, 2 differing lines, so only the tail moved). The migration header carries `-- prod-body-ack: 5cc6183b61dc6dea57aae1cf10d6694e74f5c257c23e8c2438b35a2951ebf905`, and `grep -c` of that line for the row's fifth field prints 1. VAC-04 on the PR is the binding check (plan 10 Task 3 records it); a different PROD hash there means an out-of-band body and a HALT, never a re-ack.

`baseline-content-drift-check` after Task 4, the expected finding:

```
::error file=supabase/schema/functions/first_hop_enqueue_sweep.sql,line=0::content-drift — DRIFT first_hop_enqueue_sweep/0 snapshot=5cc6183b61dc6dea57aae1cf10d6694e74f5c257c23e8c2438b35a2951ebf905 chain=43a75596b597a5f2c34fe076a9bd487e7952160445be6193b4dc53d854c88d5c differing-lines=2 — the committed supabase/schema/baseline.sql disagrees with the migration chain for `first_hop_enqueue_sweep`, and no CONTENT_DRIFT_ALLOWLIST row pins this disagreement.
baseline-content-drift: functions compared 150 — MATCH 146, DRIFT 4, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0
baseline-content-drift: findings 1
```

It stays red with exactly that one finding until the re-dump of `baseline.sql` after the PROD apply; no allowlist row was added. `COMPARED_FLOOR` is 150 (152 minus the two dropped functions; the sweep keeps its name, so no ratchet row and no floor move for it).

Other Task 4 readings: `schema:functions:check` clean; `extract-reference-inserts --audit` `audit OK` and `audit C5 OK`, `--self-test OK: 67 kinds`; `lint-migration-data-dependence` `0 NEW`; `lint-sql-gates` 0 findings and its self-test OK (7 rules); `verify-plan-anchors` OK (11 claims). Acceptance greps: `contact support` count 0 in the snapshot, the sweep gate and the runbook; `use the contact form if this persists` present in the snapshot; `c_sentence` count 0 in the sweep gate; exactly one line-start `CREATE OR REPLACE FUNCTION public.first_hop_enqueue_sweep()` in the migration; no `cron.schedule` or `COMMENT ON FUNCTION public.first_hop_enqueue_sweep` in code lines; none of the five files cites a TODOS id for the sweep; no cascading modifier and no delete from `compute_job_kinds` in the migration.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] `src/__tests__/compute-jobs-kind-check-csv-2026-05-25.test.ts` rejected the new CHECK**
- **Found during:** full-suite run after Task 4
- **Issue:** its "no later migration silently drops the kind check" guard requires every kind it lists as `PRIOR_KINDS`, `compute_analytics` included, in any later re-declaration of `compute_jobs_kind_check`. The migration removes that kind on purpose (founder ruling), so the guard went red.
- **Fix:** a `RETIRED_PRIOR_KINDS` map names the one migration through which a prior kind may leave (`compute_analytics` at `20261128210000`); the guard still demands every other prior kind and still demands the retired one in migrations older than that stamp. The file was not in the plan's list.
- **Files modified:** `src/__tests__/compute-jobs-kind-check-csv-2026-05-25.test.ts`
- **Commit:** the fifth commit of this plan (`fix(224-08)`, after the four task commits)

**2. [Rule 2 - Missing critical functionality] two hand-added trade-read table types left in `database.types.ts`**
- **Found during:** Task 3
- **Issue:** `database.types.ts` carried hand-added `allocator_trade_reads` and `allocator_trade_read_windows` entries (with a comment saying they were added before the migration reached PROD). The plan listed only the `api_keys` columns, but a generated-types file claiming two tables that no longer exist is exactly the drift PR-1's DEAD-05 gate exists to stop.
- **Fix:** removed both entries and their comment block; no source reads them (`git grep` showed none).
- **Files modified:** `src/lib/database.types.ts`
- **Commit:** 5c815fc96

**3. [Rule 1 - Bug] a `/**` in the migration header broke the repo's naive comment stripper**
- **Found during:** Task 3 (`display-labels.test.ts` went red after Task 2 was green)
- **Issue:** `supabase/migrations/**` in a `--` comment opens a `/* ... */` span for the test's regex stripper, which then ran to the `*/` inside the verify block's own `'/\*.*?\*/'` literal and swallowed both `ADD CONSTRAINT` statements.
- **Fix:** reworded the header so no `/*` appears anywhere in the file.
- **Files modified:** `supabase/migrations/20261128210000_deadleftovers_drop.sql`
- **Commit:** 5c815fc96

**4. [Rule 3 - Blocking] K1 and K2 restructured to one RAISE each**
- **Found during:** Task 2 (runner: `wrong-first-failure K3`, `neuter-missed K1`)
- **Issue:** the runner's `neuter` replaces an arm's first RAISE only; K3's twin has to neuter K1 and K2 (they read the same arrays), and each had three RAISEs.
- **Fix:** each builds its reason in a `CASE` and raises once. Messages are unchanged in meaning.
- **Commit:** 295d111df

### Judgement calls inside the plan's latitude

- **One setup list from Task 1.** The plan builds the list in stages; the three source lists plus the sweep chain applied cleanly together, so the gate carries one list from its first commit. Order differs from `test_first_hop_enqueue_sweep.sql`'s own list in a few places (for example fixture 15 before 02), and the sweep gate was run green against it.
- **Rollback revokes `anon` as well on `get_admin_compute_jobs`** (`REVOKE ... FROM PUBLIC, anon`), where the baseline revokes PUBLIC only. On the lane the default-privilege fixture grants `anon` EXECUTE, and an admin read function should never be anon-callable, so the rollback is tighter than the dump, not looser.
- **The rollback's "no row restored" text** states the five PROD marker values are unrecoverable and that no registry row is restored because none was deleted.
- **Runbook claim corrected.** `compute-queue.md` said "the 45 historical rows are preserved for audit"; the census found 0 `compute_analytics` jobs on PROD and TEST. The rewritten paragraph states what the census measured.
- **`COMPARED_FLOOR` pin in `baseline-content-drift-allowlist.test.ts`:** that test reads the exported constant and re-measures the corpus, so there is no separate number to move; the constant alone changed.
- **Pre-commit branch assertion:** HEAD was `wt/224-p08` (not protected, so the protected-branch half passed). The agent-namespace allow-list half was not applied, because the orchestrator names this branch and no `<sequential_execution>` block applies; recorded here rather than silently skipped.
- **No Docker was needed**: every lane and runner step ran on the local pg-lane.

### Pre-existing, out of scope

- `src/lib/factsheet/compute.conventions.test.ts` (2 inline snapshots, fixtures B and C): last-digit floating-point differences (`skew -0.11360716852722537` vs `-0.11360716852722538`) in a file this plan does not touch. Logged, not fixed.
- Local venv has quantstats 0.0.81 against the pinned 0.0.86 (18 tests in `test_metrics.py` / `test_qstats_gate.py`); not run here and not related.

## Whole-suite reading

`npx vitest run` over the whole tree after the fifth commit: `Test Files 4 failed | 1305 passed`, `Tests 10 failed | 28511 passed | 313 skipped`. The ten failures are exactly two groups:

- **Expected, plan 09's census pins**, each a pure count of the corpus this plan changed by one new gate file: `lint-sql-gates.test.ts` (`scanned 129 file` vs the measured `scanned 130 file`), `mutation-annotation-parser.test.ts` (corpus ratio and the five-class sum 129 vs 130; real-corpus rule-3b needle count 1266 vs 1292; real-corpus identity-rewrite count 1143 vs 1154) and `mutation-runner-floors.test.ts` (`ARMS_FLOOR`, `FILES_FLOOR`, the line-start marker count). Plan 09 moves them off one full run, per this plan's `<verification>`.
- **Pre-existing and unrelated**: the two `compute.conventions.test.ts` float-digit snapshots (see Deviations).

Nothing else is red. The first full run (before the fifth commit) also failed `compute-jobs-kind-check-csv-2026-05-25.test.ts`, which is Deviation 1.

## Notes for the next plans

- **Plan 09** moves the mutation-floor and lint-census pins that read the changed corpus (`mutation-runner-floors.test.ts`, `mutation-annotation-parser.test.ts`, `gate-family-meta.test.ts`, `lint-sql-gates.test.ts`), deletes `test_api_keys_history_reconstruct_marker.sql` and `test_allocator_trade_reads.sql` (their objects are gone), retires arm G1 of `test_sync_status_analytics_scope.sql`, and flips part (d) of `test_compute_analytics_kind_retired.sql`. This plan adds 11 annotated arms in one new file (`test_deadleftovers_drop.sql`); the runner prints them under `sections 11 / judged 11 / annotated 11 / biting 11`.
- **Plan 10** deletes the sweep's TODOS entry, records VAC-04 for `first_hop_enqueue_sweep/0` against the `prod-body-ack` line, re-takes census Q5 and Q8, and owns the PROD apply and the post-apply re-dump (which clears both `NAME_SET_RATCHET` rows and the one expected content-drift finding).
- `test_first_hop_enqueue_sweep.sql` still names `20261124120400` in its twins by design (header correction dated 2026-11-28 explains why).

## Known Stubs

None. Nothing in this plan renders hardcoded empty data; the migration and gates are the deliverable.

## Threat Flags

None. No new endpoint, auth path or file access; the change removes an admin-gated SECURITY DEFINER read and rewrites one fixed sentence.

## Self-Check: PASSED

Created files found (migration, rollback, gate); both snapshot files deleted; all five commits (`1d29c70ad`, `295d111df`, `5c815fc96`, `2e7d8ccd5`, `4bc440958`) are ancestors of HEAD. No STATE.md or ROADMAP.md change.
