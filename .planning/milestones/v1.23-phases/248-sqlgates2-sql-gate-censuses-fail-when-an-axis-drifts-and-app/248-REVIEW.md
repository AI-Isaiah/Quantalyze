---
phase: 248-sqlgates2-sql-gate-censuses-fail-when-an-axis-drifts-and-app
reviewed: 2026-12-01T16:35:48Z
depth: standard
round: 2
files_reviewed: 21
files_reviewed_list:
  - .github/workflows/supabase-migrate.yml
  - scripts/pushed-migration-files.mjs
  - scripts/mutation-floors.mjs
  - src/__tests__/supabase-migrate-test-first.test.ts
  - src/__tests__/pushed-migration-files.test.ts
  - src/__tests__/applied-migration-forward-corrections.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/lint-sql-gates.test.ts
  - src/lib/anon-strategies-projection.test.ts
  - supabase/tests/test_strategies_anon_grants.sql
  - supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql
  - supabase/tests/test_apply_test_ledger_class.sql
  - supabase/migrations/down/20261010130000-rollback.sql
  - docs/migration-forward-corrections.md
  - docs/runbooks/migration-failure.md
  - docs/sql-gate-lineage.md
  - analytics-service/routers/cron.py
  - analytics-service/tests/test_cron_router.py
  - analytics-service/tests/test_sql_gate_scoped_updates.py
# Counts are the findings OPEN after round 2. Round 1 was critical 1 / warning 2 / info 8;
# its three MEDIUM+ (CR-01, WR-01, WR-02) and the four SFH MEDIUM+ are closed (see "Round 2").
findings:
  critical: 0
  warning: 0
  info: 7
  total: 7
  necessity: 0
status: clean
---

# Phase 248: Code Review Report

**Reviewed:** 2026-12-01T14:50:47Z
**Depth:** standard
**Files Reviewed:** 18
**Status:** issues_found

## Summary

I reviewed the 18 non-planning files in `git diff 90f5c9ceb..HEAD -- . ':!.planning' ':!TODOS.md'` against 248-CONTEXT.md, the five plans and the repo's CLAUDE.md gate rules. Severity labels: CRITICAL = BLOCKER, WARNING = MEDIUM, Info = LOW or INFO.

The refusals in apply-test fail closed, and so does the PROD subset check. These all refuse:

- a range that cannot be read: an all-zero, forced, missing or non-ancestor before-sha;
- a psql failure, an unparseable ledger row or an empty ledger;
- a top-level `.sql` file whose name is not a version;
- an empty `proven_versions` with a non-empty plan;
- an empty or misspelled `noop_verdict`.

If apply-test is skipped, `apply` is skipped too, because its `if:` requires `needs.apply-test.result == 'success'`. Event fields reach the script through `env:` only. I found no softening token. Each neutered refusal has a test that goes RED.

**One gap breaks the phase's central invariant.** apply-test treats "this version's TEST ledger row holds real SQL" as proof that the file's *current* body crossed TEST. That proof is wrong for a version that TEST has applied but PROD has not. If that version's file is edited after TEST applied it, the edited body goes to PROD and never runs on TEST (CR-01). Before this phase, a push with that shape was refused at TEST. Now it is tolerated. The locked decision says "PROD's ZERO guard still refuses it". That holds only when PROD already has the version.

Two MEDIUM findings:

- **WR-01:** a ledger row written by `supabase migration repair --status applied` very likely holds real SQL without executing it. The runbook offers that command as a repair.
- **WR-02:** the rollback backup is taken without a write lock, and it is checked by counts only.

Answers to the six questions in the brief:

1. **Can a migration reach PROD without crossing TEST?** Yes, through CR-01: a version that TEST applied and PROD did not, then edited in place. It works on a push and on a dispatch.
2. **Can a recorded-but-unexecuted row read as applied?** Seeded, NULL, empty and blank rows cannot. A `migration repair --status applied` row or a hand-written INSERT very likely can (WR-01).
3. **Does any refusal fail open?** None that I found. Every refusal arm exits 1 and has a calibration test.
4. **Can the new gates pass vacuously?** GRANT 5a/5b are vacuous on today's catalogue because the exemptions array is empty. This is documented, and both twins bite (IN-01). The provenance arms each have a vacuity guard (`*-SETUP`, `*-WROTE`, `7-OWN`).
5. **Is the rollback backup safe?** RLS and ACL are fine: RLS is enabled, and `REVOKE ALL FROM PUBLIC, anon, authenticated` runs in the same transaction. That covers Supabase's default privileges for anon and authenticated. Data loss is possible under concurrent writes (WR-02).
6. **Can the job outputs be empty or mis-scoped?** Every early exit fails the job, so `apply` never sees partial outputs. An empty value fails closed on the PROD side. `dispatch-noop` cannot reach a push. The scope problem is semantic, not about empty values: `proven_versions` is scoped by version, not by file content (CR-01).

Necessity: I read `necessity-review.md`. No finding meets its evidence rule.

## Critical Issues

### CR-01: An edited body of a version that TEST applied but PROD did not reaches PROD without crossing TEST

**File:** `.github/workflows/supabase-migrate.yml:1077` (the `proven` union), `:1119-1137` (the `already-applied-on-test` tolerance), `:1770-1782` (the PROD subset check)

**Issue:** `proven` is "applied by this run" ∪ "every TEST ledger row whose statements are real SQL". The supabase CLI matches by version only. Plan 05's own CLI reading shows that a body edit of a version already in the ledger does not change the dry-run plan. So a stale TEST row "proves" whatever body the file holds now.

How it happens:

1. Version V merges. apply-test applies V to TEST. Then PROD does not get V:
   - the PROD apply fails mid-apply, so its transaction rolls back and V stays out of PROD's ledger; or
   - `apply` is skipped because `configured=false`, which `prod-credential-divergence-verdict` calls "TEST AHEAD OF PROD".
2. Someone edits V's file in place and pushes. That is the obvious "fix the failed migration" move, though the runbook forbids it.
3. The TEST `db push` skips V because V is already in the ledger, so `applied_n=0`. The range read finds V's file, and its ledger class is `applied`. The step exits 0 with `noop_verdict=already-applied-on-test`, and `proven_versions` still contains V.
4. The PROD dry-run plans V, because PROD lacks it. V is in `PROVEN_ON_TEST`, so the subset check passes and `db push` applies the **edited** body to PROD. PROD reports `applied_n=1`, so the ZERO guard never runs and the run is green.

The same thing happens when `applied_n > 0`. If a push adds a new version and also edits V, nothing is classified, because the range is read only when `applied_n == 0`. V stays proven by its old row.

A later `workflow_dispatch` also re-proves V from the stale row. So the claim in (b), "a workflow_dispatch re-run can never send a migration to PROD that did not cross TEST", does not hold for edited bodies.

Before this phase, step 3 refused on a push: zero applied, hard refusal. The phase opened this path while closing the dispatch escape. The test suite pins the tolerance (`edited` and `deleted` scenarios exit 0 with `already-applied-on-test`). No test covers the PROD side when the version is not yet on PROD.

**Fix:** A ledger row should prove a version only when the file's body has not changed since TEST executed it. Two parts:

(1) On a push, compute the pushed version set on every push, not only when zero were applied. Remove from `proven` every pushed version this run did not apply:

```bash
# after `versions` is computed (move the range read out of the applied_n == 0 branch on push)
not_applied_here="$(comm -23 <(printf '%s\n' "${versions}" | awk 'NF' | sort -u) <(printf '%s\n' "${applied}" | awk 'NF' | sort -u))"
proven="$(comm -23 <(printf '%s\n' "${proven}" | sort -u) <(printf '%s\n' "${not_applied_here}" | sort -u))"
```

(2) Also cover dispatch and later pushes. apply-test is already a full clone, so in apply-test drop from `proven` every ledger-`applied` version whose `supabase/migrations/<v>_*.sql` has more than one commit in `git log --format=%H -- <file>`. On `main` each version file is added by one squash merge. Any further commit is an in-place edit, and the PROD apply should refuse it by name.

Add one executed test for each path. Each should go RED when the exclusion is neutered:

- PROD plan `[V]`, TEST class `applied`, V edited in the pushed range, `applied_n=0`: the PROD step must refuse before `Applying migration`.
- The same with a second new version applied in the same push.

## Warnings

### WR-01: A ledger row written by `migration repair --status applied` very likely holds real SQL and would be classified `applied`

**File:** `.github/workflows/supabase-migrate.yml:1055` (classification SQL); `docs/runbooks/migration-failure.md:73-76` (repair advice)

**Issue:** The classification decides "applied" from the *content* of `statements`:

- `NULL` or empty: recorded-only
- first element `SEEDED %` or `NOT executed on`: seeded
- anything else: applied

My recollection of the supabase CLI's repair code (`internal/migration/repair`) is that `migration repair --status applied <v>` reads the local migration file and upserts `(version, name, statements)` with the parsed statements, without executing them. I did not check this against the pinned CLI 2.98.2. If it holds, a repaired row reads exactly like an executed one. Runbook Failure mode 3 lists `supabase migration repair` as a sanctioned ledger repair. A hand `INSERT` that copies the file's SQL has the same effect.

So "a recorded-but-unexecuted row cannot read as applied" holds only for the restore's seeded family and NULL or blank rows. It does not hold for the repo's own documented repair tool. The CONTEXT premise "a row holding real SQL means the migration already crossed TEST" is an assumption the step does not check.

**Fix:** Measure it first, on the local stack (never TEST or PROD): run `supabase migration repair --status applied <v>` with CLI 2.98.2 and read `statements`.

If it does write the SQL, do two things:

- Make the classification stricter. One option: require the version's objects to be visible in the catalogue. A cheaper option: refuse `applied` for any version listed in a "repaired on TEST" register.
- Change runbook Failure mode 3 so it says `repair --status applied` must never be used on TEST. Point to `--status reverted` plus a real apply instead.

Either way, record the measurement in the phase SUMMARY so the premise is checked rather than assumed.

### WR-02: The rollback backup is not taken under a write lock, and a count match does not prove a value match

**File:** `supabase/migrations/down/20261010130000-rollback.sql:76-109`

**Issue:** The script runs these statements in order: `CREATE TABLE … AS SELECT`, then a counting `DO` block, then `ALTER TABLE … DROP COLUMN`. Under READ COMMITTED each statement takes a fresh snapshot, and nothing blocks writers until the `ALTER` gets its ACCESS EXCLUSIVE lock. `series_provenance` has a live writer: `public.apply_okx_archive_rebuild` (migration `20261026120000`, `:484` `SET series_provenance = v_sp`), and `trades_fetched_at` is stamped by the cron. Two cases lose data:

- **A rewrite of a non-NULL value** between the copy and the count: the counts still match, so the check passes, and the backup holds the old value.
- **Any commit** between the count and the DROP: the value is not in the backup and is dropped.

The header says the copy is "the only record" of `series_provenance`, so the guarantee is weaker than it reads.

**Fix:** Freeze writes before the copy, inside the existing transaction. `lock_timeout = '3s'` already bounds the wait:

```sql
SET LOCAL lock_timeout = '3s';
LOCK TABLE public.strategy_analytics IN SHARE ROW EXCLUSIVE MODE;  -- blocks writers, allows readers
-- precondition, CREATE TABLE ... AS, DO $backup$ ..., DROP as today
```

With the lock held, the copy, the count and the DROP all see one frozen table, and the count check becomes a real sanity check.

## Info

LOW and INFO findings are recorded here only and not fixed (CLAUDE.md "TODOS.md holds open work only", rule (a)).

### IN-01: GRANT 5a/5b are vacuous on today's catalogue (LOW)

**File:** `supabase/tests/test_strategies_anon_grants.sql:187-213`
**Issue:** `v_hidden_column_exemptions` is `ARRAY[]::TEXT[]`, so neither arm checks anything on any lane today. This is documented in the arm comment, and both edit twins bite, so the arms are proven able to fail. A green run is still not evidence about real exemptions until one exists.
**Fix:** None needed now. When the first exemption lands, check that 5b runs against a real anon-denied column.

### IN-02: The ledger classification SQL is never executed in CI (LOW)

**File:** `.github/workflows/supabase-migrate.yml:1055`; `src/__tests__/supabase-migrate-test-first.test.ts` (`LEDGER_PSQL_STUB`, the SEEDED-family text pin)
**Issue:** The executed tests stub psql to print `version|class` rows, so the `CASE` expression is only text-pinned. A change to its semantics that keeps the pinned substrings would pass CI. Examples: dropping the `~* 'NOT executed on'` arm, or reordering so that `'{NULL}'` reads as applied. The step comment cites a one-off pg-lane run.
**Fix:** Add a pg-lane or local-stack fixture that inserts one row of each shape and asserts the classes. The shapes are: seeded, local-lane "NOT executed on", NULL, `{}`, `{NULL}`, `{''}`, and real SQL.

### IN-03: The PROD subset refusal gives the wrong remedy for an existing version that is seeded on TEST and missing on PROD (LOW)

**File:** `.github/workflows/supabase-migrate.yml:1776-1780`
**Issue:** Take a version that was seeded by a restore while it was still unapplied on PROD. It stays in every PROD plan and is never proven. The step refuses correctly, which is fail closed. But the remedy it prints, "Land the change as a NEW migration version", cannot clear that state, so every later run stays red with advice that does not work.
**Fix:** Name the second cause in the error text: a version recorded on TEST that never executed there. Point to the TEST-ledger remedy, or to reverting the merge per CLAUDE.md.

### IN-04: The rollback header does not name the database function that reads and writes the dropped columns (LOW, pre-existing)

**File:** `supabase/migrations/down/20261010130000-rollback.sql:5-9`
**Issue:** "ROLL THE READERS BACK FIRST" lists only application code. `public.apply_okx_archive_rebuild` (`20261026120000`, `:302` and `:484`) reads and writes `series_provenance`. After the rollback it fails at runtime, with no error at rollback time.
**Fix:** Add it to the header's list, or add a precondition that refuses while a function body references the columns.

### IN-05: The CLI plan reading used CLI 2.84.2, but CI pins 2.98.2 (INFO)

**File:** `docs/migration-forward-corrections.md:16-29`
**Issue:** This is documented, and backed by a source reading. Noted because CR-01 depends on the same version-only matching.
**Fix:** None.

### IN-06: `parseRegister` silently skips a malformed register row (LOW)

**File:** `src/__tests__/applied-migration-forward-corrections.test.ts:107-110`
**Issue:** A row without exactly five cells is skipped with `continue`. A second register entry with a stray `|` would vanish without failing `registerConsistent`. Only the `20260907130000` row is required by name.
**Fix:** Count the table rows between the header and the end of the table, and fail when that count differs from `rows.length`.

### IN-07: The census auth literal is matched anywhere above the select, not in the select's enclosing branch (LOW)

**File:** `src/lib/anon-strategies-projection.test.ts` (no-unexempted-select test, the `src.indexOf(e.auth)` check)
**Issue:** An exemption matches when `auth` occurs anywhere earlier in the file. A second `if (!user) {` earlier in `factsheet/[id]/v2/page.tsx` would keep the exemption valid even if Lane B's own guard were removed. The select text and file still have to match, so the risk is small.
**Fix:** Optional: require the literal within the enclosing declaration (reuse `strategiesHolders`' body range).

### IN-08: `NOT executed on` is tested on `statements[1]` only (INFO)

**File:** `.github/workflows/supabase-migrate.yml:1055`
**Issue:** Both known writers (the restore script and the local-stack lane) put the provenance sentence in element 1, so this is correct today. A future writer that prepends an element would read as `applied`.
**Fix:** None now. IN-02's fixture would catch a drift.

---

_Reviewed: 2026-12-01T14:50:47Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Silent-failure hunt (pr-review-toolkit:silent-failure-hunter, round 1)

Actionable (MEDIUM and above):

- **SFH-1 (HIGH):** `proven_versions` excludes seeded rows (`awk -F'|' '$2 == "applied"'` in the TEST push step), but no test asserts the exclusion. Every test uses `toContain` on applied versions, and the PROD tests inject `PROVEN_ON_TEST` by hand. Fix: a TEST-step dispatch scenario over ledger rows `V1|seeded V2|recorded-only V3|applied`, asserting that `proven_versions=` contains V3 and neither V1 nor V2, plus a calibration that mutates `== "applied"` to `!= ""` and goes RED.
- **SFH-2 (HIGH):** the ledger-class CASE SQL is never executed in CI. The psql stub ignores its SQL, and the only pin is two substrings, so the arm order and the THEN targets are unpinned. Fix: execute the CASE on a real Postgres over fixture rows (`{SEEDED ...}`, `{}`, NULL, `{''}`, real SQL, and a real first statement with a leading comment), from a single source of truth or with an equality pin to the workflow text.
- **SFH-3 (MEDIUM):** `src/lib/anon-strategies-projection.test.ts` checks owner scope with `chain.includes(scope)` over raw text that includes comments. A comment at `src/lib/queries.ts` inside the `getMyStrategies` chain contains `.eq("user_id", userId)`, so deleting the real scope stays green. Fix: strip comments from `chain` before `includes`, reusing the existing comment-skipping scanner.
- **SFH-4 (MEDIUM):** `parseRegister` in `src/__tests__/applied-migration-forward-corrections.test.ts` silently skips rows whose cell count is not 5. Fix: collect malformed rows and `expect(malformed).toEqual([])`.

LOW (recorded only, not fixed): the `neuterRefusal` doc claims a stronger invariant than it enforces; P3 asserts only status 1; `btrim` trims spaces only; `~* 'NOT executed on'` is unanchored (fails closed); provenance arms 7b, 8 and 8b accept any 42501; the census exemption `auth` literal is matched anywhere above the select; the fourth forward-correction anchor is a short phrase.

## Fix round 1 (topic A: apply-test proof)

Fixed by the gsd-code-fixer on 2026-12-01 in the worktree on branch `gsd/phase-248-sqlgates2`. Scope: CR-01, WR-01, SFH-1 and SFH-2. Every fix only adds refusals or tests; no refusal was removed.

| Finding | Status | Commit |
|---------|--------|--------|
| CR-01 | fixed: requires human verification (logic) | `f173f0db8`, follow-up `56f071e8e` |
| WR-01 | fixed | `84f2bf4c3` |
| SFH-1 | fixed | `421a236a8` |
| SFH-2 | fixed | `f24f6b4d3` |

**CR-01.** `proven_versions` is now `applied-by-this-run` union `ledger-applied`, minus two exclusions. (i) On a push the range is read on every push, not only when nothing applied, and every version with a modified or deleted path in `git diff --name-status` (plus any pushed version whose file was not ADDED) is excluded; a failed name-status read refuses. (ii) On every run, a ledger-applied version whose `git log --format=%H -- 'supabase/migrations/<v>_*.sql'` shows more than one commit is excluded; the glob is quoted for git, so the count follows the version across a rename. A version this run applied stays proven. The PROD subset check then refuses an excluded version by name, and the exact `no-version-changed` tolerance is unchanged. The follow-up `56f071e8e` closes a bypass found before hand-back: `--no-renames` reports a rename with an edit as a delete plus an add of the same version, which defeated both the "not added" test and a shell glob over existing files. Executed scenarios (a) edited applied version, (b) new plus edited in one push, (c) multi-commit file on a push and on a dispatch, (d) version applied by this run stays proven, (e) rename-with-edit on a push and on a dispatch, plus an unreadable name-status refusal; each has a calibration that goes RED when neutered. On a full clone (i) is a subset of (ii), so (a), (b) and the rename push are calibrated with BOTH neutered, (c) and the rename dispatch with (ii) alone, and neutering (i) alone stays green by construction (it is the layer that holds if the clone ever stops being full). It is a logic fix, so it is flagged for human verification.

**WR-01.** Measured against the pinned CLI v2.98.2: `internal/migration/repair/repair.go` `UpdateMigrationTable` queues `migration.UPSERT_MIGRATION_VERSION, f.Version, f.Name, f.Statements`, the statements parsed from the local file, and executes none. The ledger cannot tell such a row from an executed one. A dated comment sits beside the classification SQL in `supabase-migrate.yml`; `docs/runbooks/migration-failure.md` Failure mode 3 now forbids `migration repair --status applied` (and a hand-written copy of the file's SQL) against TEST for a version whose SQL did not run, names the reason, and points to `--status reverted` plus a real `db push --include-all`.

**SFH-1.** TEST-step dispatch scenario over `V1|seeded V2|recorded-only V3|applied` asserts `proven_versions` equals exactly `[V3]`; the calibration mutates `== "applied"` to `!= ""` and the proof set widens to V1, V2, V3 (RED).

**SFH-2.** New gate `supabase/tests/test_apply_test_ledger_class.sql` executes the identical CASE over fixture rows (SEEDED prefix, a not-executed sentence without the prefix, NULL, `{}`, `{''}`, `{'   '}`, `{NULL}`, real SQL, and a real first statement with a leading comment). Five arms (`LEDGER-CLASS 1a`, `1b`, `2a`, `2b`, `3`), each with an `edit` twin. A vitest pin asserts the gate's CASE and the workflow's are equal after whitespace normalisation, with a calibration per side. Census moved by measured runner output: `--parse-only` `coverage: files 103/130`, `arms: 0/1145/0`; the `--file` diagnostic run `arms: 5/5/0`, `biting: 5`, `lane-invocations: 5`, every arm `RED (identity ok)`. `FILES_FLOOR` 102 -> 103, `ARMS_FLOOR` 1140 -> 1145; the parser, floors, gate-family-meta and lint-sql-gates pins and `docs/sql-gate-lineage.md` moved with it.

**Verification.** `supabase-migrate-test-first` and `pushed-migration-files`, the four census files and `lint-sql-gates.test` run together with no file parallelism: 6 files, 394 tests green. `node scripts/lint-sql-gates.mjs` 130 files, 0 findings; `--self-test` 7 rules; `lint-app-guc` 0 findings; `check-workflow-size` OK; `npm run typecheck` clean.

**Open, outside topic A.** `analytics-service/tests/test_sql_gate_scoped_updates.py` is RED on this branch: `test_every_strategy_analytics_update_in_sql_tests_is_seed_scoped` and `test_scanner_is_not_vacuous` both fail on the provenance gate's `UPDATE public.strategy_analytics SET trades_fetched_at = now() WHERE strategy_id IN (v_sid9a, v_sid9c)` from plan 02. Not touched here; it belongs to the provenance-gate fix round.

## Fix round 1 (topic B)

Fixed by the gsd-code-fixer on 2026-12-01 in the worktree on branch `gsd/phase-248-sqlgates2`. Scope: WR-02, SFH-3, SFH-4 and the CI-red scanner census found by topic A's fixer. Minimal fixes only; no refusal was removed.

| Finding | Status | Commit |
|---------|--------|--------|
| WR-02 | fixed | `86486cc7a` |
| SFH-3 | fixed | `afeddfce9` |
| SFH-4 | fixed | `54effcd76` |
| CI-red (`test_sql_gate_scoped_updates.py`) | fixed | `d09fc3249` |

**WR-02.** `LOCK TABLE public.strategy_analytics IN SHARE ROW EXCLUSIVE MODE;` now sits between the precondition and the backup `CREATE TABLE`, inside the existing transaction and under the existing `lock_timeout = '3s'`. The header names the two writers it holds off (the cron stamp and `apply_okx_archive_rebuild`) and says that function fails at runtime after the rollback (IN-04 folded in, header only).
- Rollback lane recipe from `248-02-SUMMARY.md` (PROOF-01 reading 4), re-run on the pg-lane: GREEN, exit 0, `NOTICE: Rollback 20261010130000: backed up 1 series_provenance value(s) and 2 trades_fetched_at value(s) to public.strategy_analytics_provenance_backup_20261010130000 before dropping them.` then `NOTICE: rollback lane assert OK: backup has 2 rows, ACL closed, columns dropped.`
- The lane is one session, so it cannot show a blocked writer. The lock itself is proven by a scratch copy that probes `pg_locks` right after the LOCK: GREEN `NOTICE: LOCKPROBE OK: ShareRowExclusiveLock held on strategy_analytics before the backup copy` (exit 0); with the LOCK line removed from the copy, RED exit 3, `ERROR: P0001: LOCKPROBE FAILED: no ShareRowExclusiveLock held on strategy_analytics before the backup copy`.
- Not measured: a concurrent writer actually waiting. That needs two sessions and is left to the lock semantics of PostgreSQL (SHARE ROW EXCLUSIVE conflicts with ROW EXCLUSIVE, which every INSERT/UPDATE/DELETE takes).

**SFH-3.** `stripComments` (string-aware, the same skipping as `selectArgAfter`) is applied to `chain` before the owner-scope `includes` in `src/lib/anon-strategies-projection.test.ts`.
- GREEN before the neuter: `Tests  40 passed (40)`.
- Neuter (byte backup `cp` to the scratchpad, `cmp` ok): deleted the real `.eq("user_id", userId)` line in `getMyStrategies` in `src/lib/queries.ts`, leaving the comment that quotes it. RED: `getMyStrategies (authenticated-owner): the owner-scope literal `.eq("user_id", userId)` does not follow its .from("strategies")`, `Tests  1 failed | 39 passed (40)`.
- Restored with `cp`, `cmp` ok, `git status` shows only the test file modified, GREEN again `Tests  40 passed (40)`.

**SFH-4.** `parseRegister` takes an optional `malformed` sink and pushes every table row without exactly five cells instead of `continue`-ing silently. A new test asserts `expect(malformed).toEqual([])`, and a calibration (`registerHasNoMalformedRow` over an in-memory register with a `| stray | cells |` row) proves the predicate can fail.
- GREEN: `Tests  11 passed (11)`.
- Byte-backed neuter of `docs/migration-forward-corrections.md` (a `| stray | cells |` row under the separator): RED, `AssertionError: expected [ '| stray | cells |' ] to deeply equal []` and the calibration's `the predicate is FALSE on the real input` (both fail, `Tests  2 failed | 9 passed (11)`). Restored with `cp`, `cmp` ok, GREEN `Tests  11 passed (11)`.

**CI-red scanner census.** `test_every_strategy_analytics_update_in_sql_tests_is_seed_scoped` failed on `WHERE strategy_id IN (v_sid9a, v_sid9c)` (arm 9b); the scanner accepts only `= <identifier>` or `= ANY (<identifier>)`. The gate now issues one UPDATE per row (`= v_sid9a`, `= v_sid9c`), each with its own row-count check (expected 1), so arm 9b still names a wrong row count. `test_scanner_is_not_vacuous` then read 11 for this file against the pinned 6. The census legitimately moved: arms 8 and 8b (one UPDATE each), arm 9 (one), arm 9b (two) added five on top of the 6 that plan 02 started with; `_EXPECTED_MATCH_COUNTS` is 6 -> 11 with a dated comment.
- `python3 -m pytest -q tests/test_sql_gate_scoped_updates.py` from `analytics-service/`: `4 passed`.
- `node scripts/mutation-runner/run.mjs --file supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql` on the pg-lane: baseline exit 0, arms 0 to 9b each `exit 3  RED (identity ok)`, `arms: 17/17/0`, `biting: 17`, `lane-invocations: 17`, `file test_strategy_analytics_trade_fetch_provenance.sql: sections 10 / judged 17 / annotated 17 / waived 0 / biting 17`, `coverage: files 103/130`, `No defects in the narrowed scope.` (the narrowed run exits 2 by design). The count stayed 17/17/0, so no floor or census moved.
- Twin needles: all 15 `edit` twins in this file target `supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql`, which was not touched, and the 11 `sql` twins carry no needle, so every `occurrences` still matches (and every arm reads RED with identity ok above).
- `node scripts/lint-sql-gates.mjs`: `scanned 130 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).` `node scripts/lint-app-guc.mjs`: `app-guc: findings 0`.

**Sweep (run in the worktree).**
- mypy strict per CI (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`, from `analytics-service/`): `Success: no issues found in 150 source files`.
- Full pytest from `analytics-service/` (no xdist locally, so serial): `19 failed, 18196 passed, 104 skipped, 2 xfailed in 788.74s`. All 19 are pre-existing and environmental, not caused by this phase's diff (which touches only `routers/cron.py`, `tests/test_cron_router.py` and `tests/test_sql_gate_scoped_updates.py` under `analytics-service/`):
  - 18 in `tests/test_metrics.py` (17) and `tests/test_qstats_gate.py` (1), the RANK-05 / Q166 / FIG-03 live-quantstats parity tests. The pin test reads `AssertionError: quantstats pin moved to 0.0.81; ... assert '0.0.81' == '0.0.86'`: `requirements-dev.txt` pins `quantstats==0.0.86` and this machine has 0.0.81 installed (`pip show quantstats`). The other 17 are the same family (live mirror-vs-quantstats comparisons) and were not individually diagnosed; none reads a file this phase changed.
  - 1 in `tests/test_xdist_group_is_real.py`: `pytest-xdist` is not installed locally (`pip show pytest-xdist`: not found), so the `-n auto --dist loadgroup` invocation CI uses cannot run here.
  - `test_sql_gate_scoped_updates.py`: 4 passed.
- Full vitest (`npx vitest run --no-file-parallelism`): `Test Files  1 failed | 1312 passed | 20 skipped (1333)`, `Tests  2 failed | 28641 passed | 313 skipped (28956)`. The only failure is `src/lib/factsheet/compute.conventions.test.ts` (fixtures B and C), known to fail on base too; the phase's diff does not touch `src/lib/factsheet/`.

## Round 2 (re-review of fix round 1)

**Reviewed:** 2026-12-01T16:35:48Z · **Scope:** `git diff 7c9fb82e9..HEAD -- . ':!.planning'`, 15 files, commits `f173f0db8` to `d09fc3249` · **Reviewer:** Claude (gsd-code-reviewer)

**Verdict: no open MEDIUM or higher.** All seven round-1 MEDIUM+ findings are closed: CR-01, WR-01, WR-02 and SFH-1 to SFH-4. No fix removes or loosens a refusal. Each of the three new refusals fails closed:

- an unreadable range on every push, not only on a zero-applied push;
- an unreadable `git diff --name-status`;
- a `git log` failure, which exits through `set -e` and `pipefail`.

I found no new MEDIUM+. I did not run the suites; the test outputs quoted in the fix-round sections are the fixers' readings, not mine.

### Closure check, finding by finding

| Finding | Status | Evidence |
|---|---|---|
| CR-01 | closed | `supabase-migrate.yml:1107-1199`. `proven` = this run's applied set ∪ (ledger-`applied` rows minus (i) the versions this push edited and (ii) the versions whose files have more than one commit). The PROD subset check then refuses an excluded version before `db push`. Both the push and the dispatch path are covered, plus rename-with-edit. Executed scenarios (a) to (e) each carry a calibration that goes RED when the exclusion is neutered. |
| WR-01 | closed, as a documented limit | The comment beside the classification cites `repair.go` `UPSERT_MIGRATION_VERSION … f.Statements` at CLI v2.98.2, which confirms the premise. Runbook Failure mode 3 now forbids `repair --status applied` on TEST and points to `--status reverted` plus a real push. No gate can detect a repaired row, because the CLI writes it byte-identical to an executed one; see R2-IN-05. |
| WR-02 | closed | `LOCK TABLE public.strategy_analytics IN SHARE ROW EXCLUSIVE MODE` comes before the `CREATE TABLE … AS`, inside the transaction and under `lock_timeout = '3s'`. This lock conflicts with ROW EXCLUSIVE, so the copy, the count and the DROP all see one frozen table. If a concurrent reader blocks the later ACCESS EXCLUSIVE upgrade, the 3s timeout or deadlock detection aborts the transaction and nothing is dropped. |
| SFH-1 | closed | The dispatch scenario over `seeded / recorded-only / applied` asserts `proven_versions` equals exactly `[V3]`. Its calibration widens the set to all three. |
| SFH-2 | closed | `supabase/tests/test_apply_test_ledger_class.sql` runs the CASE on a real Postgres. It has five arms, and each refuses an empty fixture group. I traced every twin: each removes the arm it names and leaves earlier arms green. Fixture row 2 keeps arm 1a's twin from also tripping 1b, and arm 2a's twin falls through to `ELSE 'applied'` because `cardinality(NULL) = 0` is NULL. `nth` is valid grammar (`parse.mjs:283-286`). The vitest pin compares the gate's CASE with the workflow's after whitespace normalisation, with one calibration per side, and asserts the workflow extraction starts at the right `CASE`. |
| SFH-3 | closed | `stripComments` is applied to the owner-scope chain. The fixer's neuter of the real `.eq("user_id", userId)` went RED. |
| SFH-4 | closed | Malformed register rows are collected and asserted empty, with a calibration. |
| 9b split | correct | One UPDATE per seeded id, each with its own expected row count of 1, so arm 9b still names a wrong row count. The scanner census goes from 6 to 11: arm 4 ×5 and arm 5 ×1 as before, plus arms 8, 8b and 9, and 9b ×2. That matches the file. |

### The two questions in the brief

**Can the CR-01 narrowing refuse a legitimate first apply on a normal merge push?** No. A version that this run's TEST push applied enters `proven` through `${applied}`, before any exclusion, and scenario (d) pins that with a calibration. A new migration added in one squash commit is status `A` in the range and has one commit, so neither exclusion touches it. A PR whose migration file had several commits before the squash still lands on `main` as one squash commit, so the history count is 1. The exclusions only bite on a version that TEST applied in an EARLIER run and that PROD needs in a LATER run. That is exactly the CR-01 path, and there the refusal is correct.

**Can the `git log` history count misfire on a shallow or merge history?**

- **Shallow clone: fails open, guarded only by the wiring pin (R2-IN-01).** In a depth-1 clone, `git log -- <glob>` returns at most the grafted commit. Exclusion (ii) would then never fire, with no message. On a push, the range read would refuse first, because `before` is not in the clone. On a `workflow_dispatch` nothing else checks. Today `fetch-depth: 0` (`:391`) is pinned by the round-1 wiring test, so the gap opens only if someone edits that line and the pin together.
- **Merge or rebase history: over-counts, fails closed (R2-IN-02).** Default `git log -- path` lists every side-branch commit that touched the file. A migration merged with a merge commit or a rebase-merge therefore counts more than 1. Its first apply is unaffected, because the version is in `${applied}`. A later retry (TEST applied it earlier, PROD needs it now) is refused. `main` carries historical merge commits (`34127316d`, PR #656, and its neighbours), so the merge mode has been used. None of the last 40 migration files has more than one commit on this branch.
- **Under-count:** I found no shape that produces one. Default history simplification follows the parent the merge is TREESAME to, so a side-branch edit is still counted. The version-wide glob (`"supabase/migrations/${v}_*.sql"`, quoted so git expands it) also catches a rename-with-edit.

### MEDIUM+ (actionable)

None.

### LOW / INFO (recorded only, not fixed)

- **R2-IN-01 (LOW):** the history exclusion is vacuous on a shallow clone, and on a dispatch no other check catches it. Optional hardening at `supabase-migrate.yml:1184`: refuse unless `git rev-parse --is-shallow-repository` prints `false`. That would make the step independent of the wiring pin.
- **R2-IN-02 (LOW):** a merge-commit or rebase-merge history over-counts (see above). The effect is a refused PROD retry of a legitimately merged migration. This fails closed.
- **R2-IN-03 (LOW):** a failing `git log` at `:1188` ends the step through `set -e` and `pipefail` without a `::error::` naming the cause. This fails closed, but the cause is not named.
- **R2-IN-04 (LOW, extends IN-03):** take a version excluded as edited that is not yet on PROD. It stays in every PROD plan. The printed remedy ("land a NEW migration version") does not remove it, and reverting the edit adds a third commit, so the version stays excluded. The only way out is a TEST ledger action or reverting the merges. This fails closed, but the message points the operator nowhere useful.
- **R2-IN-05 (INFO):** WR-01 is closed as a known limit plus a runbook rule. By CLI construction, no gate can tell a repaired row from an executed one.
- **R2-IN-06 (INFO):** exclusion (i) cannot be calibrated alone on a full clone, because (ii) subsumes it. That is documented in the test. It is the layer that holds only if the clone ever stops being full, which is the R2-IN-01 shape.
- **R2-IN-07 (INFO):** one `git log` runs per ledger-`applied` version on every run, so the cost grows with TEST's applied rows until the next restore. Performance is out of scope; noted only.

_Round 2 reviewed: 2026-12-01T16:35:48Z_
_Reviewer: Claude (gsd-code-reviewer)_

---

## Fix round 2

### SFH-5 (MEDIUM, round-2 silent-failure hunter): the SFH-3 `stripComments` fix was unguarded — fixed

**Finding.** `stripComments` on the owner-scope chain in `src/lib/anon-strategies-projection.test.ts` was correct, but reverting that call kept every test green. `getMyStrategies` quotes its own `.eq("user_id", userId)` in a comment, so a deleted real `.eq` line would still read as scoped.

**Commit:** `c5f73d13f` (`fix(248): SFH-3 guard the owner-scope comment strip with a calibration ...`). Only `src/lib/anon-strategies-projection.test.ts` changed.

**Change.** The owner-scope predicate is now the pure function `chainHoldsScope(body, hitIndex, scope)`; the "every hit obeys its class's projection rule" test calls it. A new test, "calibration: the owner-scope predicate reads the real getMyStrategies green and a comment-only mutant red", runs it over the real `getMyStrategies` text (must be true) and over an in-memory mutant. The mutant removes the real `.eq("user_id", userId)` line and keeps the comment that quotes it. The mutant must be shorter than the original, must still contain the scope literal, and must read false.

**Readings, verbatim:**

1. GREEN, with the fix in place: `npx vitest run src/lib/anon-strategies-projection.test.ts` -> `Test Files  1 passed (1)`, `Tests  41 passed (41)`.
2. RED, after a byte backup and removing the `stripComments(...)` call inside `chainHoldsScope`: `Test Files  1 failed (1)`, `Tests  1 failed | 40 passed (41)`. The failing test was `calibration: the owner-scope predicate reads the real getMyStrategies green and a comment-only mutant red`, with `AssertionError: a scope literal that survives only in a comment was read as scoped: stripComments must run over the chain: expected true to be false`.
3. Restored with `cp` from the backup: `cmp` exit 0 (`cmp=0`), then `Test Files  1 passed (1)`, `Tests  41 passed (41)`.

Also run: `npm run typecheck` (`tsc --noEmit`) printed no errors, and `npx eslint src/lib/anon-strategies-projection.test.ts` exited 0.

### Round-2 LOW items, recorded only and not fixed

- **(a)** Exclusion layer (i) is never measured alone: on a full clone (ii) subsumes it (see R2-IN-06).
- **(b)** The shallow-clone guard stays LOW (R2-IN-01): the history exclusion is vacuous on a shallow clone and is held only by the `fetch-depth: 0` wiring pin.
- **(c)** The CASE pin normalises whitespace inside string literals as well, and pins only the `CASE ... END` span, not the statement around it.
- **(d)** The range is read on every push, so a forced push fails after the TEST apply. It fails closed.
- **(e)** A version edited before its first apply whose PROD apply failed stays wedged. It fails closed and needs a manual apply (the R2-IN-04 shape).
- **(f)** The rollback file is never executed in CI.
- **(g)** One `git log` runs per version (R2-IN-07).

_Fix round 2: 2026-12-01_
_Fixer: Claude (gsd-code-fixer)_
