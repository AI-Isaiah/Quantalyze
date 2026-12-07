---
phase: 248-sqlgates2-sql-gate-censuses-fail-when-an-axis-drifts-and-app
plan: 03
status: complete
subsystem: infra
tags: [supabase-migrate, apply-test, ledger-classification, pushed-range, wiring-tests, pg-lane]
requires: []
provides:
  - "apply-test classifies every changed migration version by its TEST ledger row (seeded / recorded-only / no-row refuse, applied tolerated)"
  - "noop_verdict=no-version-changed for a read range that changed no version file (this phase's own down/-only merge push)"
  - "apply-test job outputs proven_versions and noop_verdict, for the PROD apply (plan 04) to gate on"
  - "scripts/pushed-migration-files.mjs, a second caller of pushRangeFiles"
affects: [248-04]
requirements-completed: [SQLG-04]
commits: 3
plan_head_before: 297183777ef9b4e364b920dd145bfad17b79bdf9
plan_head_after: 21ae59416840347b25c6974e00d8c9f126c2ac42
actuals:
  tokens: 13400
  tasks: 3
  commits: 3
tech-stack:
  added: []
  patterns:
    - "per-refusal defang mutants (neuter exactly one exit 1, assert the scenario then exits 0)"
    - "runScript opts.repo: the throwaway dir becomes a git repo whose history is the pushed range"
key-files:
  created:
    - scripts/pushed-migration-files.mjs
    - src/__tests__/pushed-migration-files.test.ts
  modified:
    - .github/workflows/supabase-migrate.yml
    - src/__tests__/supabase-migrate-test-first.test.ts
key-decisions:
  - "Verdict vocabulary is CONTEXT's four strings; `tolerated-noop` does not exist anywhere in live code."
  - "The helper keeps DELETED migration paths: a deleted version file is a changed one and is classified."
  - "The seeded family is `statements[1] LIKE 'SEEDED %' OR statements[1] ~* 'NOT executed on'`; NULL, empty and blank statements are recorded-only."
  - "awk uses length/!~ checks instead of `{14}` intervals so the same script runs on mawk, gawk and BSD awk."
---

# Phase 248 Plan 03: apply-test tells a seeded ledger row from an applied migration Summary

The `Push migrations to TEST` step now reads the pushed range and the TEST ledger before it refuses a zero-applied push. It refuses every version that never executed on TEST, tolerates only an already-applied version or a range that changed no version, and publishes the proof set that plan 04's PROD apply gates on.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | `0bc928497` | feat(248-03): apply-test reads the pushed range and tolerates exactly no-version-changed, and publishes proven_versions and noop_verdict |
| 2 | `bb8069a66` | feat(248-03): apply-test classifies each pushed version by its TEST ledger row and refuses every unexecuted one |
| 3 | `21ae59416` | test(248-03): pin the apply-test full clone, node, step id, outputs and env-only event fields |

`commits: 3` is measured with `git rev-list --count 297183777..HEAD` at the moment of writing, before this SUMMARY's own docs commit.

## Verdict vocabulary shipped (`noop_verdict`)

| Verdict | When |
|---------|------|
| `applied` | the push applied at least one version |
| `dispatch-noop` | zero applied on a non-push event (tolerated on TEST; PROD checks the proof set) |
| `no-version-changed` | zero applied, range read without error, changed version set exactly empty (for example `down/` only) |
| `already-applied-on-test` | zero applied, every changed version's ledger row holds real SQL; PROD's zero-applied guard will refuse it by design |

`proven_versions` = this run's applied set UNION every ledger row classified `applied`, digits only, space-separated.

## Refusals (every one has a neutered-copy calibration)

- Pushed range unreadable (all-zero, forced, not-a-commit before-sha): exit 1 with the helper's reason. Mutant (a) neuters it; all three scenarios then exit 0.
- Ledger psql failure: exit 1 with `could not be read (psql exited 2)`; stderr goes through `scripts/redact-psql-stderr.sed`, the executed arm asserts neither `pooler.example.invalid` nor `203.0.113.7` reaches the log. Mutant (b).
- Unparseable ledger row: `unparseable row(s)`. Mutant (c).
- Empty ledger: `no row at all`. Mutant (d).
- A changed `supabase/migrations/*.sql` whose name is not `<14 digits>_<name>.sql`: refuses, naming the file. Calibrated.
- A seeded, recorded-only or no-row version: refuses, naming `pushed <version>: TEST ledger row is '<class>'` and the refused list. Calibrated on four scenarios, including the mixed `V1|applied V2|seeded` one.
- None of the refusal outputs contains the dispatch re-run advice (`gh workflow run supabase-migrate.yml`); the remedy is a NEW migration version.

## Test count lines

```
npx vitest run src/__tests__/pushed-migration-files.test.ts
 Tests  9 passed (9)

npx vitest run src/__tests__/supabase-migrate-test-first.test.ts src/__tests__/pushed-migration-files.test.ts
 Test Files  2 passed (2)
      Tests  50 passed (50)

npx vitest run <the ten workflow-reading files of Task 3>
 Test Files  10 passed (10)
      Tests  706 passed (706)
```

`node scripts/check-workflow-size.mjs`: `workflow-size: OK, 18 file(s) at or under the 460800-byte ceiling; largest ci.yml at 406544 bytes.` `npm run typecheck` and `npx eslint` over both test files exit 0.

New wiring-test names (Task 1 per-refusal mutants live in the second arm):
- `EXECUTED (TEST): the push must apply exactly what its dry-run planned, and not nothing` (re-pointed `defanged` calibration)
- `EXECUTED (TEST): a down/-only push is tolerated as exactly no-version-changed, and an unreadable range or ledger is a refusal` (scenarios plus mutants (a) range unreadable, (b) ledger psql failure, (c) unparseable row, (d) empty ledger)
- `EXECUTED (TEST): every changed version is classified by its ledger row; ...`
- `the seeded family covers the sentence the restore script writes, and the classification SQL says so`
- five structural pins under `apply-test: the structural preconditions of the pushed-range read (Phase 248, SQLG-04)`

## pg-lane reading of the classification SQL (eight ledger rows, `20990101000001`..`20990101000008`)

The SQL is the single `SELECT version, CASE ... ORDER BY version` line extracted from the workflow with `grep -a -o` (exactly 1 match), wrapped by a gate that raises `TEST FAILED (LEDGER-CLASS)` naming misclassified rows. Throwaway cluster via `scripts/pg-lane/run.sh`; nothing touched TEST or PROD.

```
=== G ===
NOTICE:  00000: LEDGER-CLASS OK: all 8 rows classified as expected
exit=0
=== L1 ===     (deleted: statements[1] LIKE 'SEEDED %' OR )
ERROR:  P0001: TEST FAILED (LEDGER-CLASS): misclassified: 20990101000008=applied
exit=3
=== L2 ===     (deleted:  OR statements[1] ~* 'NOT executed on')
ERROR:  P0001: TEST FAILED (LEDGER-CLASS): misclassified: 20990101000002=applied
exit=3
=== L3 ===     (deleted: the WHEN btrim(...) = '' THEN 'recorded-only' clause)
ERROR:  P0001: TEST FAILED (LEDGER-CLASS): misclassified: 20990101000005=applied, 20990101000007=applied
exit=3
```

L3 also trips row 7 (`ARRAY[NULL]::text[]`), which only the btrim clause classifies; that is correct, not noise. L1 to L3 ran on scratch copies of the extracted SQL; the workflow was never edited for them.

## PROOF-01: manual neuters of `supabase-migrate.yml` (byte backup restored by `cp`)

Backup at the scratchpad, `cmp` against it after every restore. First failing test and message, verbatim:

```
M1  delete the fetch-depth: 0 line in apply-test
    × the checkout is a full clone: persist-credentials false AND fetch-depth 0
    AssertionError: apply-test's checkout lost fetch-depth: 0 (or persist-credentials: false). A depth-1 clone has no github.event.before, so pushRangeFiles refuses and EVERY push run refuses.: expected false to be true
    cmp=0

M2  the no-version-changed condition also holds when versions is non-empty
    × EXECUTED (TEST): the push must apply exactly what its dry-run planned, and not nothing
    AssertionError: THE CENTRAL DEFECT. The TEST push step exited 0 when the push applied ZERO migrations on a push-to-main run and the changed version's ledger row is a SEEDED provenance sentence. ...
    × EXECUTED (TEST): every changed version is classified by its ledger row; ...
    AssertionError: a seeded ledger row exited 0; a version that never executed on TEST (or cannot be classified) must refuse, ...
    cmp=0

M3  delete `statements[1] LIKE 'SEEDED %' OR ` from the SQL
    × the seeded family covers the sentence the restore script writes, and the classification SQL says so
    AssertionError: the TEST ledger classification SQL lost the `statements[1] LIKE 'SEEDED %'` family or the `cardinality(statements) = 0` arm: a seeded or recorded-only version would read as applied.: expected false to be true
    cmp=0

M4  set noop_verdict="no-version-changed" where it is set to already-applied-on-test
    × EXECUTED (TEST): every changed version is classified by its ledger row; ...
    AssertionError: expected 'proven_versions=20260101000000\nnoop_…' to contain 'noop_verdict=already-applied-on-test'
    cmp=0

GREEN (after the last restore)
 Test Files  1 passed (1)
      Tests  41 passed (41)
```

The first M1 and M3 runs failed on the calibration helper's "identical string" check instead of a named message (the calibration mutates an already-neutered file). I added an explicit real-file assertion ahead of each calibration so a neutered workflow names the lost precondition, then re-ran; the lines above are the second reading.

## Acceptance greps (comment lines filtered, `grep -a`)

- `fetch-depth: 0` 2, `actions/setup-node@949feb24...` 3, `id: push-test` 1, `steps.push-test.outputs.noop_verdict` 1, `pushed-migration-files.mjs` 1, `tolerated-noop` 0.
- `already-applied-on-test` 2, `statements[1] LIKE 'SEEDED %'` 1, `gh workflow run supabase-migrate.yml --ref main` 3.
- `git diff --quiet 297183777 -- .github/workflows/ci.yml supabase/migrations` exits 0. The PROD `apply` job, the mutex acquire and release steps were not touched.
- No softening token in apply-test: the existing scan (`softeningOffenders`) is asserted empty in the new pin.

## Expected first live run

This phase's merge push edits only `supabase/migrations/down/`. It applies zero versions on TEST, so `Push migrations to TEST` must print `tolerated: noop_verdict=no-version-changed` naming `supabase/migrations/down/20261010130000-rollback.sql`, and publish `noop_verdict=no-version-changed`. Any red there is fixed forward, with nothing applied to either database. The first live run is also the first time a depth-0 checkout, setup-node and the real `github.event.before` meet this step; the wiring tests pin each precondition but cannot exercise Actions itself.

## Deviations from Plan

None in substance. Notes:
- A `Rule 3` typecheck fix: the spawn `env` objects needed a `NodeJS.ProcessEnv` cast (committed in Task 3).
- The plan's Task 1 interim refusal (unchanged HEAD message for a non-empty version set) existed only between commits 1 and 2.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change. The new ledger read is a read-only query inside the already-held shared-TEST mutex and prints `version|class` only.

## Follow-ups

- TODOS `[164.8-APPLYTEST-CANNOT-TELL-SEEDED-FROM-APPLIED]` closes when plan 04 lands the PROD half (the PROD apply's refusal of any planned version missing from `proven_versions`). It is NOT closed by this plan, and this plan did not edit TODOS.md.
- `STATE.md` and `ROADMAP.md` were left untouched for the orchestrator.

## Self-Check: PASSED

- FOUND: scripts/pushed-migration-files.mjs, src/__tests__/pushed-migration-files.test.ts
- FOUND commits 0bc928497, bb8069a66, 21ae59416 (ancestors of HEAD)
- `cmp` of the workflow against its backup: 0
