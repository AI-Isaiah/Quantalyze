---
phase: 297-dollarread
pr: PR-1
reviewed: 2026-12-20T07:00:00Z
reviewed_at_sha: 066ef967886a45c6d931541e5b422949c54fd986
depth: deep
files_reviewed: 14
files_reviewed_list:
  - supabase/migrations/20261220120000_read_strategy_dollar_figures.sql
  - supabase/migrations/down/20261220120000-rollback.sql
  - supabase/schema/functions/read_strategy_dollar_figures.sql
  - supabase/tests/test_read_strategy_dollar_figures.sql
  - src/lib/database.types.ts
  - scripts/dump-sql-functions.ts
  - scripts/mutation-floors.mjs
  - .github/workflows/ci.yml
  - docs/sql-gate-lineage.md
  - src/__tests__/drift-check-scripts.test.ts
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/lint-sql-gates.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
findings:
  critical: 0
  high: 1
  medium: 1
  low: 3
  info: 2
  total: 7
status: clean
round1_status: findings
round2_reviewed_at_sha: ce9ecc052
round2_findings:
  critical: 0
  high: 0
  medium: 0
  low: 2
  info: 2
---

# Phase 297 PR-1: Code Review Report

**Reviewed:** 2026-12-20
**Scope:** `git diff origin/main...066ef9678 -- . ':!.planning'` (14 files). The branch base is origin/main `cb1825722`, which is also origin/main's current head.
**Depth:** deep. Every result below is bound to commit `066ef9678` unless it says otherwise.
**Status:** findings

## Summary

The function, its rollback, the snapshot and the types entry are correct. The predicate agrees with
`canViewAum` / `isProfileApproved` for every role, status and is_admin value. The status CHECK has
exactly three values, so the 54-row parity table covers every combination. Each of the 24 twins
targets the arm it names, and the commit messages and diff carry no skip trailer.

Two problems need fixing before merge:

- **HIGH:** a function-count census outside the diff was not moved, so a vitest shard goes red on the first CI run.
- **MEDIUM:** the allocator's published-only condition is tested only against a `draft` strategy. Widening it to "anything but draft" would pass all 24 arms.

The migration-reviewer and rls-policy-auditor SQL-security passes are not repeated here.

What was run at `066ef9678`, and what it printed:

- The 8 census and contract test files, including `ci-anti-skip-gate.contract.test.ts`, `database-types-functions-have-schema-files.test.ts` and `critical-regressions.test.ts`: 1566 passed.
- `npm run schema:functions:check`: current, 153 functions. DRIFT-05 gate (a) agrees, with 1 ratcheted disagreement.
- `node scripts/baseline-content-drift-check.mjs`: `functions compared 155 — MATCH 151, DRIFT 3, SNAPSHOT_MISSING 1`, `findings 0`, `awaiting-redump 1`.
- Linters: `lint-migration-data-dependence` 0 NEW, `lint-migration-role-switch` 0 refusals, `lint-sql-gates` `scanned 135 file(s); 0 finding(s)`, `lint-app-guc` 0 findings.
- The full `src/__tests__` suite: 3 failures, sorted below.

## Narrative Findings (AI reviewer)

### HIGH

#### HI-01: `COMPARED_FLOOR` was not moved for the new function, so `frontend-test` goes red on the first run

**File:** `scripts/baseline-content-drift-check.mjs:570` (`export const COMPARED_FLOOR = 154;`), asserted by `src/__tests__/baseline-content-drift-allowlist.test.ts:437`
**Evidence:** the full `src/__tests__` run at `066ef9678` printed:
`AssertionError: the real corpus now compares 155 function(s) but COMPARED_FLOOR is pinned at 154. Update the constant in the same commit as the change that moved it ...`.
The drift script itself reports `functions compared 155`, and its one awaiting row is `read_strategy_dollar_figures/1`, so this PR's function is the 155th.
The precedent is Phase 273: adding `clear_compute_job_seed_hold` moved this same constant 153 -> 154, with a dated MOVED note.
A differential grep at `066ef9678` checked every file under `scripts`, `src`, `.github` and `docs` that names `clear_compute_job_seed_hold` but not the new function. `scripts/baseline-content-drift-check.mjs` is the only such file, so no other function-count census was missed.
The script stays green because it only refuses a count BELOW the floor. The vitest ratchet refuses a stale floor in either direction, and the vitest shards run it.
**Fix:** in the same PR, set `COMPARED_FLOOR = 155` and add a dated `MOVED 2026-12-20 (Phase 297 DOLLARREAD), 154 -> 155: one ADDITION, not a parser gain.` note in the block above it. The note names `public.read_strategy_dollar_figures(uuid[])`, migration `20261220120000_read_strategy_dollar_figures.sql`, and the measured line (`functions compared 155 - MATCH 151, DRIFT 3, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `findings 0`, `awaiting-redump 1`). It also says that no allowlist row was added and that the NAME_SET_RATCHET row clears at the re-dump. Then add the file to the PR's census list.

### MEDIUM

#### ME-01: the published-only condition is pinned only against `draft`, so widening it to "not draft" stays green

**File:** `supabase/tests/test_read_strategy_dollar_figures.sql:394-403` (ALLOC-DRAFT); predicate at `supabase/migrations/20261220120000_read_strategy_dollar_figures.sql:110`
**Evidence:**
- `strategies_status_check` allows five statuses: `draft`, `pending_review`, `published`, `archived` and `private`.
- The gate seeds only `published` and `draft` strategies.
- Change `s.status = 'published'` to `s.status <> 'draft'` (or to `s.status IN ('published', 'private')`).
- No arm raises under that change:
  - ALLOC-DRAFT, NO-VIEWER and the four NEG arms read only draft or published ids.
  - BATCH reads a draft.
  - PARITY reads one published strategy.
- An approved allocator would then read the dollar figures of another manager's `private`, `archived` or `pending_review` strategy.
- This is the widening the file's own header says the gate exists to catch.
- The pg-lane `strategies.status` is unconstrained TEXT and the local stack's CHECK accepts `private`, so either lane can seed it.

**Fix:** keep the arm count so that no census moves:
- In ALLOC-DRAFT, seed one more strategy for the same owner with status `private` (it could also be one per non-published status).
- Assert zero rows for the allocator on it, alongside the draft.
- Optionally add a second step to the existing twin, or replace the twin's `true` with `s.status <> 'draft'` so that it only bites through the new strategy. Either way, record the arm biting on the pg-lane.
- The SEED arm's "3 seeded strategies" count must then include the new row.

### LOW

#### LO-01: an owner in a status other than draft or published is untested

**File:** `supabase/tests/test_read_strategy_dollar_figures.sql:349-380`
**Issue:** "the owner reads in any status" is proven only for `published` and `draft`. A narrowing that drops the owner's `private` or `pending_review` rows stays green. It fails closed, so the risk is a lost UI figure, not a leak. If you fix ME-01, an owner read of the same `private` strategy closes this too.

#### LO-02: `pg_temp.rsd_full` can answer NULL, and then the admit arms do not raise

**File:** `supabase/tests/test_read_strategy_dollar_figures.sql:177-185`
**Issue:** if a returned row lacks a key, `e -> 'trade_metrics' = '...'` is NULL, `NOT NULL` is NULL, and an `IF ... OR NOT pg_temp.rsd_full(...)` does not raise. For example, an OUT column renamed in a way FN-SHAPE missed. FN-SHAPE fires first today, so this is robustness only.
A fan-out of 2 rows for one id would make the scalar subquery raise 21000 rather than the named arm, because SQL `AND` does not short-circuit.
**Fix:** `COALESCE(..., false)` around the function body, and `LIMIT 1` in the subquery.

#### LO-03: RED-UNDER-SETUP prose labels fixture 45 "the analytics grants"

**File:** `supabase/tests/test_read_strategy_dollar_figures.sql:86`
**Issue:** the file is `45-fixture-strategy-analytics-by-basis.sql`. It does carry PROD's table-level grant shape, but its purpose is the `metrics_json_by_basis` column. Cosmetic.

### INFO

#### IN-01: the full-suite failures that are not PR-1's

- `live-db-execution-ledger.contract.test.ts` (`corpus is 52 files but CORPUS_FLOOR is 48`): the tracked corpus at `066ef9678` is 51 (headroom 3, green). The 52nd file is the untracked PR-2 probe `src/lib/authenticated-dollar-live-probe.test.ts`, and plan 06 moves this floor.
- `verify-plan-anchors.test.ts --pending`: the `.planning` plans 297-07 and 297-08 reference `src/lib/dollar-figures.ts`, which PR-2 creates. The PR branch filters `.planning`, so PR-1's CI does not see it. Those plans must not reach main before that file does.
- Three `src/app/(dashboard)/discovery/[slug]/page.test.tsx` failures: they came from a run that started at `066ef9678` and ended at `40c8c2b73`. `git diff --name-only 066ef9678..HEAD` shows PR-2 edits to that page, its test and `src/lib/queries.ts`. PR-1 touches no `src/app` file.

#### IN-02: an unrelated flaky restore leg, recorded but not routed

`docs/sql-gate-lineage.md` (Phase 297 entry) records a full mutation run that exited 1 on the restore leg of `test_cron_runs_rls.sql`, a file this phase does not touch. A standalone rerun was green. If it recurs it will red `sql-mutation` or the nightly on someone else's PR. Per the repo rule this is not booked.

### Checked and clean

- **Types entry:** `strategy_id: string`, `aum: number | null` and three `Json | null`. These match the real shape: `s.id` is the PK, `strategies.aum` is a nullable numeric, and the blobs come through a LEFT JOIN. The file is hand-curated (DEAD-05), so no generator disagrees with it. Alphabetical placement is correct.
- **Snapshot:** byte-current (`schema:functions:check`). The NAME_SET_RATCHET `snapshot-only` row is dated and names how it clears.
- **Floors:** `FILES_FLOOR` 108 and `ARMS_FLOOR` 1249 were taken from one full exit-0 runner reading on the base tree. The `sql-tests` `SENTINEL_FLOOR` 44 / `ARMS_FLOOR` 697 table sum is re-derived green by the contract test. The parser, lint, floor-ratchet and threshold-site pins agree with each other and with the runner line.
- **Rule parity:** the SQL predicate equals `canViewAum` (`role in allocator/both AND (is_admin OR the role's statuses verified)`, owner short-circuit). NULL `role` and NULL `is_admin` fail closed in both. The SQL's extra `status = 'published'` restriction on the allocator side is the CONTEXT-locked decision, and the parity table does not test it by design (see ME-01 for the gate side).
- **LEFT JOIN fan-out:** cannot happen, because `strategy_analytics_strategy_id_key` is UNIQUE on `strategy_id`.
- **Rollback:** a single transaction, a fail-loud DROP and a two-way verify. The PR-3 ordering hazard and the ledger-row caveat are written in it.
- **CLAUDE.md:** floors are cited by symbol in the lineage entry. No skip trailer appears in any branch commit message or the diff. The tracked text carries no home paths or project refs, and the leak shapes stay at class level.

---

_Reviewer: Claude (gsd-code-reviewer)_

## Round 2 (fix commits `e84b321dd..ce9ecc052`, ship branch `ship/297-pr1-dollar-read-fn`)

**Verdict: clean, with no MEDIUM or higher.** HI-01 and ME-01 hold. The two SFH fixes (M1 and M2) add no new MEDIUM+.
`git diff e84b321dd -- supabase/migrations` is empty, so the migration and rollback are unchanged.
`e84b321dd` matches round 1's `066ef9678` outside `.planning`.

### What was run at `ce9ecc052`

- **The full `src/__tests__` suite:** 211 files passed, 18 skipped. 5802 tests passed, 0 failed. The round-1 `COMPARED_FLOOR` failure is gone, and the `.planning`-only `verify-plan-anchors` failure does not occur on the ship branch.
- **The 10 census and contract files on their own:** 1590 passed. That includes `baseline-content-drift-allowlist`, `ci-anti-skip-gate.contract` and `live-db-execution-ledger.contract`.
- **`node scripts/mutation-runner/run.mjs --file supabase/tests/test_read_strategy_dollar_figures.sql` (pg-lane, DIAGNOSTIC):**
  - `arms: 25/25/0`, `biting: 25`, `lane-invocations: 25`.
  - `NO-ANALYTICS ... RED (identity ok)` and `ALLOC-DRAFT ... RED (identity ok)`.
  - The row read `sections 25 / judged 25 / annotated 25 / waived 0 / biting 25` and `No defects in the narrowed scope`.
- **Other checks:** `lint-sql-gates` scanned 135 files with 0 findings. `baseline-content-drift` compared 155 functions with 0 findings. `schema:functions:check` reports current.

### Per finding

- **HI-01 (fixed).** `COMPARED_FLOOR = 155` carries a dated MOVED note. The note names the function, its migration and the measured line, and that line matches the script's own output above.
- **ME-01 (fixed).**
  - ALLOC-DRAFT now reads one strategy in each non-published status (draft, private, pending_review, archived), and SEED counts 6.
  - The twin `s.status <> 'draft'` bites only through the three new rows, and the runner confirms it names ALLOC-DRAFT.
  - The arm counts over the four requested ids only, so the BATCH twin (`WHERE true`) is still named by BATCH first.
  - On PROD's schema, neither the `strategies` CHECKs nor `guard_strategies_publish_transition` refuse a superuser insert in these statuses.
- **SFH-M1 (text only).** The ACL-SVC rationale is now correct. A service-role PostgREST caller carries no `sub`, so `auth.uid()` is NULL and the function returns an empty set. The arm still pins the grant, which is the CONTEXT-locked decision.
- **SFH-M2 (new arm NO-ANALYTICS).**
  - The arm seeds a published owner strategy, deletes any analytics row and asserts exactly one row: `aum` set and three JSON-null blobs.
  - Its predicate is wrapped in `COALESCE(..., false)`, so it cannot pass on NULL.
  - Its twin, `LEFT JOIN` -> `JOIN`, occurs once in the migration, and no earlier arm sees it.
  - `strategy_analytics` has no DELETE trigger in the baseline (UPDATE triggers only), so the cleanup cannot raise on the local stack.
- **Census moves (consistent with each other and with the runner):**
  - `ARMS_FLOOR` 1249 -> 1250; `FILES_FLOOR` stays 108.
  - `sql-tests` `ARMS_FLOOR` 697 -> 698 (table row 25); `SENTINEL_FLOOR` stays 44.
  - Parser `armsSeen` 1250; `stepsSeen` and `needles` 1366, which is +1 `edit` step (the ALLOC-DRAFT twin was replaced, not added).
  - The threshold-site key and the drift-check-scripts pin moved too, and the lineage paragraph is dated and cited by symbol.
- **Commit messages:** none of the four carries the skip trailer.

### Round-2 LOW and INFO (recorded only)

- **LO-01 (still open, LOW):** the owner of the new `private`, `pending_review` and `archived` rows is never asserted to read them. It fails closed.
- **LO-02 (still open, LOW):** `pg_temp.rsd_full` still lacks `COALESCE(..., false)`. NO-ANALYTICS has it inline.
- **IN-03:** the arm name ALLOC-DRAFT now covers four statuses. Its message says so, so this is cosmetic.
- **IN-04:** I did not re-run the round-2 gate on the real local stack (Docker). It was checked statically against the baseline's constraints and triggers above. CI `sql-tests` is the first local-stack run of the 25-arm file, unless the fixer ran it.
