---
phase: 248-sqlgates2-sql-gate-censuses-fail-when-an-axis-drifts-and-app
verified: 2026-12-02T00:00:00Z
status: passed
score: 5/5 must-haves verified
verified_at_sha: 7edeb3ec5d8a9dae1fb9e8de26334406735d8565
behavior_unverified: 0
overrides_applied: 0
drift_subjects:
  - src/lib/anon-strategies-projection.test.ts
  - supabase/tests/test_strategies_anon_grants.sql
  - supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql
  - supabase/tests/test_apply_test_ledger_class.sql
  - supabase/migrations/down/20261010130000-rollback.sql
  - .github/workflows/supabase-migrate.yml
  - scripts/pushed-migration-files.mjs
  - scripts/mutation-floors.mjs
  - src/__tests__/supabase-migrate-test-first.test.ts
  - src/__tests__/applied-migration-forward-corrections.test.ts
  - docs/migration-forward-corrections.md
  - docs/runbooks/migration-failure.md
---

# Phase 248: SQLGATES2 Verification Report

**Phase Goal:** Census and gate pins fail when an axis drifts, and `apply-test` tells a seeded ledger row from an applied migration.
**Verified:** 2026-12-02 (worktree `quantalyze-248`, branch `gsd/phase-248-sqlgates2`, HEAD `7edeb3ec5`)
**Status:** passed
**Re-verification:** No, initial verification

Everything below was run by the verifier in the worktree. Nothing was run against TEST or PROD. Every neutered file was restored with `cp` from a byte backup and checked with `cmp` (exit 0), and `git status` was clean afterwards.

## Observable Truths

| # | Truth (ROADMAP SC) | Status | Evidence |
|---|---|---|---|
| 1 | SC-1: A public route added without the census fails CI by name. Every hidden-column exemption is asserted denied to anon. (SQLG-01, SQLG-02) | VERIFIED | Census vitest passes, 41/41. Adding a fake `"/zz-fake-route"` to `PUBLIC_ROUTES` in `src/proxy.ts` (byte backup) turns two tests RED: `route /zz-fake-route -> 0 file(s)` ("resolves to no src/app file and has no ROUTE_EXCLUSIONS entry") and `every PUBLIC_ROUTES entry resolves or is excluded with a reason`. After `cp` and `cmp`, GREEN 41/41. GRANT 5b on the pg-lane: baseline exit 0, with `name` added to the exemption array the gate exits 3 with `TEST FAILED (GRANT 5b): HIDDEN_COLUMN_EXEMPTIONS lists column(s) anon CAN SELECT: name`. Restored, then exit 0. |
| 2 | SC-2: The trade-fetch provenance gate carries RED-UNDER twins, a CHECK-definition check, a rollback backup, and read and write denial arms. (SQLG-03) | VERIFIED | The runner reports 17 judged, 17 annotated and 17 biting arms (0, 1, 1b, 2, 2b, 3, 3b, 4, 4b, 5 to 9b), each RED with its own arm first. The CHECK-definition arm is 4b. With the migration copy's CHECK widened to `IN ('object','number')` the gate exits 3 with `TEST FAILED (4b): ... defined as CHECK (... ANY (ARRAY['object','number'])) ... expected the object-or-NULL predicate`. Restored, then exit 0. `down/20261010130000-rollback.sql` carries the counted, access-revoked backup (diff +58 lines, WR-02 added a writer lock). Read arms 7 and 7b, write arms 8 and 8b. The Python census `test_sql_gate_scoped_updates.py` is 4/4 green after the 9b fix. |
| 3 | SC-3: `apply-test` tells a seeded ledger row from an applied migration, proven on both states, without loosening its refusal. Its remedy never sends a migration to PROD without crossing TEST. (SQLG-04) | VERIFIED | The `push-test` step classifies each pushed version by ledger row (`seeded`, `recorded-only`, `no-row` refuse; `applied` is tolerated), through the `pushRangeFiles` seam. `supabase/tests/test_apply_test_ledger_class.sql` executes the same CASE on real Postgres, with 5 biting arms. PROD `apply` refuses any planned version missing from `proven_versions` before its push, and its ZERO guard tolerates only the exact `no-version-changed`. The remedy text now says to ship a new migration version. Neuters (details under Behavioral Spot-Checks): the PROD ZERO guard widened to any non-empty verdict turns 2 tests RED; the `unproven` refusal disabled turns the PROD test RED; the TEST class check loosened turns the classification test RED. Both states (seeded and applied) are covered by fixture scenarios in `supabase-migrate-test-first.test.ts` and by the SQL gate. |
| 4 | SC-4: The VAC-04 acknowledgement blocks and the inverted check-6 note in `20260907130000` are corrected forward, and the applied file is unchanged. (SQLG-05) | VERIFIED | `git diff origin/main HEAD -- 'supabase/migrations/*.sql'` is empty, and no top-level file under `supabase/migrations/` changed. `20260907130000` hashes to `110c9203...8f3`, which is the pinned sha256. Forward correction is carried by applied `20260911130000` (the "TWO CORRECTIONS TO 20260907130000" section, pinned by 4 anchors) and the register `docs/migration-forward-corrections.md`. The pin test passes, 11/11. Appending one comment line to `20260907130000` turns `is byte-identical to the file that applied` RED. Neutering the anchor heading in `20260911130000` turns `still carries both corrections` and the register-consistency tests RED. Both restored with `cmp` 0, then 11/11. The CLI plan reading (a comment-only edit is invisible to `db push --dry-run`) is in the register and the 248-05 SUMMARY. |
| 5 | SC-5: PROOF-01. Each gate goes RED on a neutered copy or a fake member, with its named arm first. Restored from a byte backup and GREEN. Floors and registries move in the same PR. | VERIFIED | The verifier reproduced RED, `cp`, `cmp` and GREEN for every gate (see above and below). The plan SUMMARYs record the executor's readings (`cmp` and RED strings in 01 to 05). The floors moved: `FILES_FLOOR` 102 to 103, `ARMS_FLOOR` 1128 to 1145, `WAIVED_CEILING` is still 0. Registries moved (`gate-family-meta`, `mutation-annotation-parser`, `lint-sql-gates` tests and `docs/sql-gate-lineage.md`). The migration-reviewer and rls-policy-auditor clause is **N/A: no migration ships in this phase** (CONTEXT SQLG-05 decision A', main session's call). Not a gap. |

**Score:** 5/5 truths verified, 0 present but behavior-unverified.

## Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `src/lib/anon-strategies-projection.test.ts` | Derived route axis, 10 readers classified, Lane B pinned by select text | VERIFIED | 41 tests pass. Fake route RED. The SFH-3 owner-scope calibration is present. |
| `supabase/tests/test_strategies_anon_grants.sql` | GRANT 5a and 5b with twins | VERIFIED | 9 arms biting in the runner. |
| `supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql` | Twins, CHECK def, denial arms, trigger-state arms | VERIFIED | 17 of 17 biting. |
| `supabase/tests/test_apply_test_ledger_class.sql` | CASE executed on real Postgres | VERIFIED | 5 of 5 biting. |
| `supabase/migrations/down/20261010130000-rollback.sql` | Counted backup before DROP | VERIFIED | Present. The file is manual and never run in CI (review LOW item f). |
| `.github/workflows/supabase-migrate.yml` | TEST classification, `proven_versions` and `noop_verdict` outputs, PROD proof check, ZERO guard | VERIFIED | Read in full. Wired through the `needs.apply-test.outputs.*` env vars. |
| `scripts/pushed-migration-files.mjs` | `pushRangeFiles` seam | VERIFIED | `pushed-migration-files.test.ts` passes. |
| `docs/migration-forward-corrections.md` and the pin test | Register and byte pin | VERIFIED | 11 of 11 pass. |

## Key Link Verification

| From | To | Via | Status |
|---|---|---|---|
| `push-test` step | PROD `apply` job | outputs `proven_versions` and `noop_verdict`, read as `PROVEN_ON_TEST` and `NOOP_VERDICT` env | WIRED |
| `push-test` step | `scripts/pushed-migration-files.mjs` | `node ... >pushed-files.txt`, with a refusal on a non-zero exit | WIRED |
| `PUBLIC_ROUTES` (`src/proxy.ts`) | census test | parsed from the source text, with a non-vacuity test | WIRED |
| ledger-class CASE in workflow | the SQL gate's CASE | the wiring test pins the same text | WIRED |

## Data-Flow Trace (Level 4)

Not applicable. This phase ships gates, tests and CI scripts, with no rendered dynamic data.

## Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|---|---|---|---|
| Census and wiring vitest batch (8 files: census, forward-corrections, pushed-files, test-first, floors, gate-family-meta, annotation-parser, lint-sql-gates) | `npx vitest run <8 files>` | 8 files passed, 446 of 446 tests passed, run at normal load | PASS |
| Mutation runner over the three touched gates | `node scripts/mutation-runner/run.mjs --subset-from <3 gates>` on the local pg-lane | exit 0. `arms: 31/31/0`, `biting: 31`, `lane-invocations: 31`, and each arm "RED (identity ok)": anon_grants 9, provenance 17, ledger_class 5. Verdict "No defects in the SUBSET". | PASS |
| `lint-sql-gates` self-test and corpus, app-GUC linter | `node scripts/lint-sql-gates.mjs --self-test`, then the corpus, then `lint-app-guc.mjs` | 7 rules OK, 0 findings, app-guc 0 findings | PASS |
| Python scoped-update census | `pytest tests/test_sql_gate_scoped_updates.py` (from `analytics-service/`) | 4 passed | PASS |
| PROOF-01, census | fake `/zz-fake-route` in `PUBLIC_ROUTES` | 2 tests RED, named. `cp`, `cmp` 0, 41 of 41 GREEN. | PASS |
| PROOF-01, GRANT 5b | `name` added to the exemption array, on the pg-lane | exit 3 `TEST FAILED (GRANT 5b)`. `cp`, `cmp` 0, exit 0. | PASS |
| PROOF-01, provenance 4b | CHECK widened to admit `'number'` | exit 3 `TEST FAILED (4b)`. `cp`, `cmp` 0, exit 0. | PASS |
| PROOF-01, byte pin | one line appended to `20260907130000`, then the `20260911130000` anchor renamed | RED each time (`byte-identical`, then `still carries both corrections`). `cp`, `cmp` 0 for both, 11 of 11 GREEN. | PASS |
| PROOF-01, PROD ZERO guard | `NOOP_VERDICT` check widened to `-n` | 2 tests RED, both named for the PROD guard (run at normal load). `cp`, `cmp` 0. | PASS |
| PROOF-01, PROD proof check | `unproven` refusal disabled | RED: `EXECUTED (PROD): a planned version that is not proven on TEST is refused BEFORE the push` (637 ms, a genuine assertion failure). `cp`, `cmp` 0. | PASS |
| PROOF-01, TEST classification | `cls != "applied"` loosened to `cls = "no-row"` | RED: `every changed version is classified by its ledger row ...` (1.5 s, genuine). `cp`, `cmp` 0. | PASS |

⚠️ Load caveat, recorded rather than hidden. The two neuters on the TEST and PROD workflow ran while another agent's mutation runner pushed the host load average past 100. Under that load several slow scenario tests in `supabase-migrate-test-first.test.ts` end in `Test timed out in 60000ms`. This happened on the pristine, restored workflow too: a late re-run showed 3 of 49 timing out, and the workflow is byte-identical to its backup (`cmp` 0). Those are host-load timeouts, not assertion failures. The same file passed 49 of 49 inside the 446-test batch run at normal load. For each neuter above I count as evidence only the test named for the neutered behaviour and failing fast with an assertion error. The slow timeouts are not counted. The verifier did not get a second clean full-file read of the wiring file after the load spike. The 446-test batch at normal load is the clean reading.

## Probe Execution

No `probe-*.sh` is declared by the phase. Skipped.

## Requirements Coverage

| Requirement | Description | Status | Evidence |
|---|---|---|---|
| SQLG-01 | Census axes derived from the source of truth | SATISFIED | SC-1 evidence. |
| SQLG-02 | Hidden-column exemptions asserted denied to anon | SATISFIED | GRANT 5a and 5b. |
| SQLG-03 | Provenance gate residuals | SATISFIED | SC-2. |
| SQLG-04 | `apply-test` tells seeded from applied, and the remedy crosses TEST | SATISFIED | SC-3. |
| SQLG-05 | Forward correction, applied file unchanged | SATISFIED | SC-4 (no migration, per decision A'). |

No orphaned requirements. REQUIREMENTS.md already marks SQLG-01..05 complete.

## Anti-Patterns Found

None blocking. A scan for TBD, FIXME and XXX markers on the touched files found nothing unreferenced. The five closed TODOS ids are gone from `TODOS.md`, and a repo-wide search outside `.planning/` and CHANGELOG finds no stale citations. The one non-planning hit is `164.7-MIGRATION-COMMENT-DRIFT` in the register's pin test, which is a deliberate class label for the forward correction and not an open owner.

## Review State

`248-REVIEW.md`: round 1 raised CR-01, WR-01 and WR-02 plus SFH-1 to SFH-4. All were fixed. Round 2 and its fix round closed SFH-5. The final MEDIUM+ open count is 0. The remaining LOW and INFO items (R2-IN-01 to R2-IN-07 and items a to g) are recorded only, per repo rule, and each fails closed. I did not independently re-derive the review findings. I read the code paths they describe (CR-01 exclusions, ledger classification, ZERO guard) and found no fail-open path.

## Human Verification Required

None. The first real apply-test run happens on merge, in CI. That is expected for a workflow change and is not a verification gap. The phase's own merge changes no version file, so the `no-version-changed` path is what that run exercises.

## Known Non-Phase Items (not counted)

`src/lib/factsheet/compute.conventions.test.ts` fails on base too, and the local quantstats pin differs. Neither belongs to this phase.

## Gaps Summary

No gaps. All five success criteria hold against the code, and the PROOF-01 neuter, restore and GREEN cycle was reproduced for every gate (census, GRANT 5, provenance, byte pin, apply-test TEST and PROD).

---

_Verified: 2026-12-02_
_Verifier: Claude (gsd-verifier)_
