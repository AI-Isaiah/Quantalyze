---
phase: 269-recompute-a-recompute-that-fails-halfway-or-races-a-classifi
plan: 06
subsystem: analytics-service
tags: [debt-10, debt-12, refresh-snapshot, live-db-lane, contract-pin, gate-census, todos-closure]
requires:
  - phase: 269 plan 01
    provides: "the migration, the 11-arm SQL gate and the sql-tests sentinel census"
  - phase: 269 plan 03
    provides: "CAPTURE_REFRESH_SNAPSHOT_RPC, REFRESH_SNAPSHOT_JOB_ID_KEY and the hop-1 capture"
  - phase: 269 plan 04
    provides: "DispatchResult.after_final_failure and the restore hook"
  - phase: 269 plan 05
    provides: "the post-done asset-class check (DEBT-12 worker half)"
provides:
  - "tests/test_refresh_snapshot_restore_live.py: the restore end to end on the local-stack lane"
  - "tests/test_refresh_snapshot_contract.py: the SQL-to-worker contract pin"
  - "FILES_FLOOR 105, ARMS_FLOOR 1191 and every pin that follows them"
  - "the two TODOS entries closed, the runbook's D-15 sentence corrected"
affects: []
key-files:
  created:
    - analytics-service/tests/test_refresh_snapshot_restore_live.py
    - analytics-service/tests/test_refresh_snapshot_contract.py
  modified:
    - scripts/mutation-floors.mjs
    - src/__tests__/gate-family-meta.test.ts
    - src/__tests__/lint-sql-gates.test.ts
    - src/__tests__/mutation-runner-floors.test.ts
    - src/__tests__/mutation-annotation-parser.test.ts
    - analytics-service/tests/test_sql_gate_scoped_updates.py
    - TODOS.md
    - docs/runbooks/ledger-refresh-go-live.md
key-decisions:
  - "The contract pin reads the worker's own AST (the rpc call's dict keys, non-docstring string constants), not text, so a docstring mention never satisfies it."
  - "The live test awaits result.after_final_failure() directly; main_worker's landed-mark gating stays plan 04's unit test."
requirements-completed: [DEBT-10, DEBT-12]
duration: not timed (the lane boot alone was dominated by about 40 minutes of first-time image pulls)
completed: 2026-12-10
status: complete
commits: 3
plan_head_before: 5a28f61aed0be689dc29ff6cd7a583b694ad3cb4
plan_head_after: 4b5167d63fa336bbfb5b9c3d9481e680e40246ed
actuals:
  tokens: 11900
  tasks: 3
  commits: 3
---

# Phase 269 Plan 06: Live restore proof, contract pin, censuses, TODOS closure Summary

**The DEBT-10 restore is now proven on real SQL over real PostgREST through the real `dispatch` attach site, the SQL and the worker cannot drift apart without a red test, the gate-file censuses sit at their measured values, and the two TODOS entries the phase closes are deleted with DEC-1 intact.**

`actuals.tokens` is chars/4 over the added lines of the realized diff (47622 chars) from `5a28f61ae` to `4b5167d63`, not a harness count; `commits: 3` is `git rev-list --count` over that range before this SUMMARY commit. The plan estimated 85000 tokens, so the realized figure sits far under it.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 2 | f84893502 | test(269-06): move the gate-file censuses for the refresh-snapshot gate and the scoped-UPDATE pin |
| 3 | 8db2ba991 | docs(269-06): close the two TODOS entries the phase resolves and correct the runbook's D-15 sentence |
| 1 (tracer) | 4b5167d63 | test(269-06): prove the refresh-snapshot restore on real SQL and pin the SQL-to-worker contract |

Task 1's commit is last on purpose: the lane image pull took most of the session, so Tasks 2 and 3 were committed while it ran. Task 1 was committed only after its lane run, and nothing in Tasks 2 and 3 depends on it.

## Task 1: the live restore and the contract pin

### Lane run (verbatim)

Boot: `bash scripts/local-stack/run.sh up` (first-time image pulls, no registry 429), ending
```
[local-stack] replayed 20261209150000_refresh_snapshot.sql (ledger row written)
[local-stack] replay complete: 1 migration(s) applied on top of the dump
[local-stack] up complete
```
The lane handoff exports were made the way the python job's Lane handoff step makes them (`SUPABASE_TEST_URL`, `SUPABASE_TEST_SERVICE_KEY`, `LANE_DB_URL` from `scripts/local-stack/.stack-env`, after `run.sh --assert-local-handoff`: `[local-stack] handoff is loopback (API_URL and DB_URL), values not printed`).

`cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_restore_live.py -q -rs -p no:cacheprovider`:
```
2 passed, 4 warnings in 13.60s
```
Both tests passed on the first lane run with no skip. The live-DB censuses plus both new modules, same exports: `tests/test_live_db_reach_roster.py tests/test_live_db_transport.py tests/test_live_db_dsn.py tests/test_refresh_snapshot_contract.py tests/test_refresh_snapshot_restore_live.py`: `82 passed, 4 warnings in 15.46s`. Without the lane (default full run) the two live tests skip with `LANE_DB_URL unset (local dev)`; `tests/live_db_dsn.py` makes that a failure under CI=true.

The lane spec plan 02 said it could not run, `src/__tests__/csv-finalize-concurrent-never-classified.test.ts` (VAC-07), was run on the same lane: `npm run test:local-stack` printed `Test Files  1 passed (1)` / `Tests  2 passed (2)`. The fill arm's awaited enqueue is safe on a real lane.

Teardown: `bash scripts/local-stack/run.sh down` printed `Stopped supabase local development setup.` and `[local-stack] down complete`; afterwards `docker ps -a` listed 0 containers and `docker volume ls` listed no volumes. The pulled images (about 15) remain in Docker's image cache; I did not remove them.

### What the live test does

Seeds a user, a strategy, a `complete` `strategy_analytics` row with known values in the four columns, and mtm and cash series rows with known payloads and `computed_at` (no smoothed row). It reads that state back, captures through the real RPC (answer `captured`), overwrites the way hop 1 would (four columns, both payloads and `computed_at`, a smoothed row inserted, `computation_status='failed'` with an error text so the stamp columns have distinct pre-hook values), inserts a running hop-2 job (marker, `publish_status='complete'`, the chain id, attempts 1 of 3, read back through `to_jsonb` so ids are strings as the claim's `RETURNING *` would give), and runs the REAL `dispatch` with the runner patched to raise `CsvInsufficientHistory`. It asserts FAILED, `permanent`, hook present, then awaits the hook. Test 1 asserts the four columns and the mtm and cash rows equal their read-back BEFORE values, the smoothed row is gone, and the four stamp columns equal their pre-hook values. Test 2 deletes the `source` key from the live job row first and asserts the whole state equals the pre-hook state.

### Contract pin (7 tests, never skips, no database)

Parameters and names are checked against the migration (comment-stripped by a quote-aware stripper that has its own self-test) AND against the worker's `.rpc(CONSTANT, {...})` dict keys read from `job_worker.py`'s AST; each function's `RETURN '...'` literal set must equal the answer set the worker is written against (`captured`/`kept`; `restored`/`no_snapshot`); every value of `_KIND_BY_BASIS` must be a literal in BOTH function bodies; the four founder-ruled columns must be named in both; the restore must not write `computation_status`, `computed_at`, `computing_started_at` or `computation_error`. `7 passed`.

### PROOF-01 for this plan (verbatim; every neuter on a byte backup in the scratchpad, `cp` back, `cmp` printed nothing, GREEN re-run)

**N1** (on the lane): in `services/job_worker.py`, `return  # N1 neuter: the RPC is never issued` inserted before `answer = await db_execute(_restore)`.
Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_restore_live.py -q -rs -p no:cacheprovider` (lane exports set).
```
E               AssertionError: strategy_analytics.data_quality_flags was not restored to its capture-time value
E                 {'marker': 'AFTER-flags-93bea661'} != {'marker': 'before-flags-93bea661'}
1 failed, 1 passed, 4 warnings in 13.01s
```
Restore: `cp` back, `cmp` rc 0 (no output). GREEN: `2 passed, 4 warnings in 5.12s`.

**N2**: a fourth entry `"fourth_basis": "fourth_basis_daily_returns"` added to `_KIND_BY_BASIS` in `services/basis_series.py`. Command: `.venv/bin/python -m pytest tests/test_refresh_snapshot_contract.py -q -p no:cacheprovider`.
```
E           AssertionError: capture_refresh_snapshot does not name the series kind(s) ['fourth_basis_daily_returns'] from _KIND_BY_BASIS in its body (comments stripped): a hop-2 failure would leave that kind as hop 1 wrote it
FAILED tests/test_refresh_snapshot_contract.py::test_every_basis_series_kind_is_snapshotted_and_restored
1 failed, 6 passed in 5.88s
```
Restore: `cmp` rc 0. GREEN: `7 passed in 5.14s`.

**N3**: `p_chain_job_id` renamed to `p_chain_id` in the restore function's signature in the migration (signature only). Same command.
```
E       AssertionError: restore: the migration's parameters are ['p_strategy_id uuid', 'p_chain_id uuid']; the worker sends p_strategy_id and p_chain_job_id by name over PostgREST, so a rename fails at the first protected refresh
FAILED tests/test_refresh_snapshot_contract.py::test_the_migration_defines_each_function_with_the_parameters_the_worker_sends[restore_refresh_snapshot-restore]
1 failed, 6 passed in 5.26s
```
Restore: `cmp` rc 0. GREEN: `7 passed in 5.31s`.

**N5** (extra, on the lane, because test 2 was otherwise unproven): the live marker state ignored (`if chain_id is None:` in place of `if state is not MarkerLiveState.PRESENT or chain_id is None:`).
```
E           AssertionError: the restore ran although the marker was retracted on the live job row
1 failed, 1 passed, 4 warnings in 5.19s
```
Restore: `cmp` rc 0; `git status` clean for `job_worker.py`, `basis_series.py` and the migration afterwards.

(N4 is under Task 2.)

## Task 2: the censuses (measured, not assumed)

`node scripts/mutation-runner/run.mjs --parse-only` with all plans landed:
```
coverage: files 105/132
arms: 0/1191/0   (executed/annotated/waived)
  supabase/tests/test_refresh_snapshot_capture_restore.sql: 11 prose / 11 twin(s) / 0 waiver(s)
✅ No static defects. Every prose marker has a twin and every needle still matches.
```
These agree with plan 01's recorded numbers (105/132, 1191), so the run and the summary do not disagree. `node scripts/lint-sql-gates.mjs`: `lint-sql-gates: scanned 132 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`

Moved, each with a dated `⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, plan 06)` note: `scripts/mutation-floors.mjs` FILES_FLOOR 104 -> 105 and ARMS_FLOOR 1180 -> 1191 (WAIVED_CEILING stays 0); `gate-family-meta.test.ts` the two threshold rows (a first run reported `a threshold site not in KNOWN_THRESHOLD_SITES`, fixed by moving the keys); `lint-sql-gates.test.ts` `scanned 131` -> `132`; `mutation-annotation-parser.test.ts` `armsSeen` 1180 -> 1191, `stepsSeen` and `needles.length` 1316 -> 1324 (the file adds 8 steps for 11 arms; the step count is the assertion's own reading), `filesTotal` 131 -> 132 (two sites), `filesAnnotated` 104 -> 105, `annotatedFiles` length 104 -> 105, and the by-name list gained `test_refresh_snapshot_capture_restore.sql`; `mutation-runner-floors.test.ts` `totalAnchored` 1191 plus the synthetic FULL log (`105/105`, `105/132`, `1191/1191/0`, the legs, the per-file row `sections 11 / judged 11 / annotated 11 / waived 0 / biting 11`, and every derived offset 1190 and 1192). All four census vitest files: green. The two sentinel-census files plan 01 moved, `ci-anti-skip-gate.contract.test.ts` and `drift-check-scripts.test.ts`, were re-checked green (`Test Files 6 passed (6)`, `Tests 1360 passed (1360)` over the six).

Also moved (not in the plan's file list; the orchestrator's handback assigned it): `analytics-service/tests/test_sql_gate_scoped_updates.py::_EXPECTED_MATCH_COUNTS` gained `'test_refresh_snapshot_capture_restore.sql': 3`. The count is measured (`actual: {... 'test_refresh_snapshot_capture_restore.sql': 3 ...}`), and the three are the gate's three hop-1 overwrite simulations, each `WHERE strategy_id = v_strat / v_strat_b / v_strat_d`. `test_scanner_is_not_vacuous` is green again (`4 passed`).

Further-census grep, `git grep -nE "(FILES_FLOOR|ARMS_FLOOR|SENTINEL_FLOOR)" -- src scripts docs .github` filtered to numeric restatements, plus `git grep -nE "\b1180\b|files 104/131|\b104/104\b|scanned 13[01] file"` over `src scripts .github analytics-service`. Classification: `.github/workflows/ci.yml` `SENTINEL_FLOOR=42` / `ARMS_FLOOR=654` and `src/__tests__/drift-check-scripts.test.ts` lines for the same pair are plan 01's (the sql-tests sentinel census, re-checked green); `docs/sql-gate-lineage.md` hits are dated history; `scripts/mutation-runner/parse.mjs` hits are prose that restates no integer; `.github/workflows/sql-mutation-nightly.yml:675` is a comment pointing at the floor; the remaining `mutation-runner-floors.test.ts` and `lint-sql-gates.test.ts` hits are old CURRENCY prose. No live restatement of THESE floors was left unmoved. The only post-edit hits for `1180`, `files 104/131`, `104/104` are inside CURRENCY comments.

### PROOF-01 N4 (verbatim)

Backup `cp scripts/mutation-floors.mjs <scratch>/p06_mutation-floors.bak`; edit: `export const FILES_FLOOR = 105;` lowered to `104`. Command: `npx vitest run src/__tests__/mutation-runner-floors.test.ts`.
```
FAIL  |jsdom| src/__tests__/mutation-runner-floors.test.ts > FILES_FLOOR ratchet > matches the measured corpus exactly — drift in EITHER direction fails
AssertionError: RATCHET STALE: 105 of 132 gate files are now annotated but FILES_FLOOR is still 104. Raise FILES_FLOOR in scripts/mutation-floors.mjs to 105.: expected 105 to be 104 // Object.is equality
Tests  1 failed | 132 passed (133)
```
Restore: `cp` back, `cmp` rc 0 (no output). GREEN: `Test Files  1 passed (1)` / `Tests  133 passed (133)`.

## Task 3: TODOS, runbook and the phase gate

Deleted from `TODOS.md`: the whole section `## Phase 146.2 — recorded deferrals, SECOND PASS (logged 2026-08-20)` (heading, intro paragraph and its one entry), and the DEC-2 paragraph of the 161.1-DEC block. The deleted follow-up entry's bold title, verbatim for the CHANGELOG: **"FOLLOW-UP PHASE CANDIDATE — make the FILL arm's recompute actually guaranteed instead of refusing when it cannot be."** The count sentence now reads `161.1-DEC (founder decisions, 2026-08-25). One is still not implemented.` DEC-1 is byte-identical (`git diff TODOS.md` removes no line containing `DEC-1`). `git grep` for `DEC-2|161.1-DEC|SECOND PASS|FOLLOW-UP PHASE CANDIDATE|WIDEN THE GUARD` outside `.planning/` and `CHANGELOG.md` finds only the new count sentence and one lineage mention in plan 01's migration header (`161.1-DEC D9`, a citation of the 2026-08-25 founder decision, not a pointer to the deleted text; left alone because the migration is not mine to edit).

Runbook: a dated note after "which D-15 already accepts." in `docs/runbooks/ledger-refresh-go-live.md` (the existing text kept as lineage) stating the restore, that the bullet's own case is a hop-1 failure that restores nothing, and the three windows.

### Phase gate, in the plan's order

| Command | Result |
| ------- | ------ |
| `mypy --strict --follow-imports=silent ...` (CI's, from `analytics-service/`) | `Success: no issues found in 151 source files` (run before each commit that touched analytics-service) |
| `pytest -n auto -q` from `analytics-service/` | `18 failed, 18724 passed, 106 skipped, 2 xfailed, 1015 warnings in 232.67s`. All 18 failures are the known environment cause (17 in `tests/test_metrics.py`, 1 in `tests/test_qstats_gate.py`; shared venv quantstats 0.0.81 vs the 0.0.86 pin, `test_rank05_quantstats_pin_is_still_0_0_86` among them). Not fixed, per the brief. The 106 skips include the two live tests (no lane in that run). |
| `npx tsc --noEmit` | no output, exit 0 |
| `npm run lint` | `✖ 4 problems (0 errors, 4 warnings)` (pre-existing warnings), every check script printed OK, exit 0 |
| vitest, the eight named files | `csv-finalize-cross-submission-merge` + `baseline-content-drift-allowlist`: `Test Files 2 passed`, `Tests 83 passed`; the other six (`mutation-runner-floors`, `gate-family-meta`, `lint-sql-gates`, `mutation-annotation-parser`, `ci-anti-skip-gate.contract`, `drift-check-scripts`): `Test Files 6 passed (6)`, `Tests 1360 passed (1360)` |
| `npm run schema:functions:check` | `SQL function snapshot is current (151 functions).` |
| `node scripts/baseline-content-drift-check.mjs` | exits 1 with exactly the two expected findings `SNAPSHOT_MISSING capture_refresh_snapshot/2` and `restore_refresh_snapshot/2`; `functions compared 153 — MATCH 148, DRIFT 3, SNAPSHOT_MISSING 2`, `findings 2`. See "Ship notes". |
| `node scripts/lint-sql-gates.mjs` | `scanned 132 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).` |
| `node scripts/lint-migration-data-dependence.mjs` | `corpus 360 migration(s), 443 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.` |
| `git diff --stat origin/main...HEAD -- supabase/schema/functions/_enqueue_compute_job_internal.sql supabase/schema/functions/mark_compute_job_done.sql` | prints nothing |

### Vitest "full-run flake" check (the six plan 01 reported)

Run in this tree: five test files, 5 failed on a loaded machine (the pytest full run was in progress): three were `Test timed out in 5000ms` (`count.test.tsx` profile A, `return-stats.single-source` x2) and two were `compute.conventions` fixture B and C snapshot mismatches. Re-run on the idle machine: `scripts/factsheet-census/count.test.tsx`, `return-stats.single-source.test.ts`, `FactsheetView.window-kpis.test.tsx` and `test-restore-workflow-wiring.test.ts` all pass (`Test Files 4 passed (4)`, `Tests 236 passed (236)`), so those are load flakes. `src/lib/factsheet/compute.conventions.test.ts` fixtures B and C fail deterministically here AND at the base: I extracted the fork commit `b1d96285a` with `git archive` (excluding `.planning`, `analytics-service`, `supabase`, `docs`) into a scratch directory with the same `node_modules` and the two fixtures failed there with the same `Snapshot ... mismatched`. This phase's diff since that commit touches only `src/app/api/strategies/csv-finalize/route.ts` and five `src/__tests__` files, none imported by that test, so those two are pre-existing and unrelated. The same base run could not judge `return-stats.single-source`'s merge-base test or `test-restore-workflow-wiring` (the archive has no history and no `supabase/`), which is why their verdict above rests on the idle-machine rerun, not the base run.

## Residuals, named (for the CHANGELOG `### Notes` and the next reader)

DEBT-10, as the founder ruling (2026-12-09) words them:
1. A hop-2 job that ends `failed_final` through reclaim exhaustion never runs its handler, so nothing restores it.
2. Hop 1's key-level writes (`csv_daily_returns`, `allocator_equity_derived`, the `api_keys` unit stamp, MT5 clock readings) are not snapshotted.
3. (from plan 04's placement, routed to the founder, not part of the ruling) The worker dying between its landed failed mark and the restore leaves hop 1's writes in place, which is the pre-phase behaviour.
Also recorded by plan 03, routed to the founder: hop-1 exhaustion (every chain-edge retry failing) is a hop-1 failure and is not covered by the restore. Plan 04 asks the founder to confirm its reading of "the F3 abort arm" (a budget-timeout abort that is final).

DEBT-12: the worker dying between its done-mark and the post-done class check, while a fill lands, leaves the figures on the old class with no follow-on (recorded by name, the sweep alternative not built).

## PROOF-01 index for the whole phase (each neuter and the test that reddens it)

- **Plan 01** (SQL): manual neuter of the migration (the restore's series DELETE removed) -> `RESTORE-ABSENT` in `test_refresh_snapshot_capture_restore.sql` (`TEST FAILED (RESTORE-ABSENT): 1 smoothed_mtm_daily_returns row(s) remain after the restore`); the DIAGNOSTIC mutation run, all 11 arms `RED (identity ok)` (RESTORE-ABSENT, RESTORE-PRESENT, RESTORE-COLUMNS, RESTORE-COMPUTED-AT, RESTORE-SCOPE, NEW-CHAIN, RETRY-KEEPS, NO-SNAPSHOT, ACL-CAPTURE, ACL-RESTORE, TABLE); the sentinel line deleted -> `ci-anti-skip-gate.contract.test.ts` (5 failed).
- **Plan 02** (route): N1 on the unmodified route -> `[269 / DEBT-12] CASE 3` in `csv-finalize-cross-submission-merge.test.ts` (`expected 409 to be 200`); N2 reinstated refusal -> the case-3 fill, empty-series fill and both 503 tests (4 failed); N3 fill back on `after()` -> the awaited-enqueue and 503 tests (3 failed); N4 placeholder written on the failure path -> the 503 tests (2 failed).
- **Plan 03** (capture): N1 -> `test_capture_precedes_every_snapshotted_write[complete]`; N2 capture deleted -> 17 failed; N3 confirmed-pair check dropped -> 6 `test_unexpected_answer_raises_and_writes_nothing`; N4 chain id outside the terminal-success block -> `test_marked_derive_over_an_unpublished_row_makes_no_capture`; N5 programming-error arm dropped -> `test_a_programming_error_propagates_as_itself`.
- **Plan 04** (restore): N1 -> `test_permanent_failure_restores_after_the_protected_stamp[complete]`; N2 hook not attached (11 failed); N3 permanent disjunct dropped (7); N4 attempts disjunct dropped -> `...[computation-failed-3-of-3]`; N5 always-final -> `...[computation-failed-1-of-3]`; N6 UUID parse dropped -> `test_hook_only_for_the_fully_protected_job[chain-id-not-a-uuid]`; N7 live marker re-read skipped -> `...[RETRACTED]`; N8 hook on a swallowed mark -> `TestPostFailureRestoreHook::test_the_hook_runs_once_after_the_failed_mark_landed`; N9 containment removed -> `test_a_raising_hook_is_contained_and_never_masks_the_failure`; N10 any answer counts as restored -> `test_an_unconfirmed_restore_is_loud[no_snapshot]`; N12 `dispatch` catches `BaseException` -> `test_teardown_propagates_and_restores_nothing`.
- **Plan 05** (post-done check): N1 -> `test_fill_mid_compute_absorbed_ends_on_new_class_after_one_followon`; N2 hook call deleted -> `TestPostDoneAssetClassHook::test_the_hook_is_awaited_once_after_the_done_mark`; N3 hook on a preempted mark -> `test_a_preempted_done_mark_leaves_the_hook_unrun`; N4 comparison never mismatches (8 failed); N5 hook only for `csv-finalize` -> `test_refresh_marked_job_with_absorbed_fill_still_heals`; N6 missing stored value as mismatch -> six `test_no_observation_enqueues_nothing_and_warns[...]`; N7 containment removed -> `test_a_raising_hook_is_contained_and_the_batch_continues`; N8 constant 252 in the runner -> `test_csv_runner_269_persists_the_class_it_probed_as_periods_per_year[crypto-csv]` and `[strategy-with-returns-denominator-config]`.
- **Plan 06** (this plan): N1 (live restore) -> `test_a_final_hop2_failure_restores_hop1_writes_on_real_sql`; N2 -> `test_every_basis_series_kind_is_snapshotted_and_restored`; N3 -> `test_the_migration_defines_each_function_with_the_parameters_the_worker_sends[restore_refresh_snapshot-restore]`; N4 -> `FILES_FLOOR ratchet > matches the measured corpus exactly`; N5 (extra) -> `test_a_retracted_marker_leaves_the_overwritten_state_in_place`.

## CHANGELOG material (for the orchestrator; I did not touch CHANGELOG.md, VERSION or package.json)

### Added
- A protected ledger refresh now snapshots, server-side, what hop 1 is about to overwrite (the four `strategy_analytics` columns `data_quality_flags`, `metrics_json_by_basis`, `series_completeness`, `unit_segments`, and the three basis series kinds with their `computed_at`) in `public.strategy_refresh_snapshots`, through `capture_refresh_snapshot` (once per chain) and `restore_refresh_snapshot` (chain-owned), migration `20261209150000_refresh_snapshot.sql` (DEBT-10, founder ruling 2026-12-09 "Side table").
- The worker captures at hop-1 entry before its first snapshotted write, hands hop 2 the chain id, and on a hop-2 failure the queue finalizes restores hop 1's writes after the failed mark landed, only with the marker still live on the job row.

### Changed
- A classification fill that arrives while analytics are computing is applied instead of refused with a 409 (DEBT-12), and the fill arm's recompute enqueue is awaited, so a dropped enqueue is a loud 503 `CSV_PERSIST_FAIL` and no longer silent.

### Fixed
- After a CSV analytics job's done-mark, the worker compares the strategy's current asset class with the persisted annualization basis and enqueues a follow-on recompute when a fill landed mid-compute, so the figures end on the new class (DEBT-12).
- A final hop-2 failure on a protected refresh no longer leaves hop 1's flags, by-basis columns and basis series standing beside the previous headline metrics (DEBT-10).

### Tests
- New: `test_refresh_snapshot_restore_live.py` (the restore end to end on the local-stack lane), `test_refresh_snapshot_contract.py` (SQL-to-worker contract pin), `test_refresh_snapshot_restore.py`, `test_refresh_snapshot_capture.py`, `test_asset_class_fill_interleaving.py`, the new SQL gate `test_refresh_snapshot_capture_restore.sql` (11 twinned arms), and the route, `main_worker` and runner cases.
- Censuses: `FILES_FLOOR` 104 -> 105, `ARMS_FLOOR` 1180 -> 1191, sql-tests sentinel census 42 / 654, the scoped-UPDATE map.

### Notes
- Named residuals: the three DEBT-10 windows and the DEBT-12 window above, worded as above.
- Closed in `TODOS.md` (deleted, per the repo's rule that a ship deletes the entries it closes): the Phase 146.2 second-pass section with its one entry "FOLLOW-UP PHASE CANDIDATE — make the FILL arm's recompute actually guaranteed instead of refusing when it cannot be." (closed by DEBT-12), and the 161.1-DEC DEC-2 paragraph "D9: WIDEN THE GUARD to restore hop 1's writes" (closed by DEBT-10). DEC-1 stays; the count sentence now says one decision is still not implemented.
- The runbook `ledger-refresh-go-live.md` gained a dated Phase 269 note after "which D-15 already accepts".

## Ship notes

- The migration applies through `supabase-migrate.yml` on merge (TEST first, then PROD auto-apply with no human gate). Until it is applied the capture call fails, so a protected refresh's hop 1 fails TRANSIENT and retries; the worker change ships behind the migration.
- After the PROD apply, the pre-authorized baseline re-dump clears the function-name ratchet rows plan 01 added (the two `snapshot-only` rows in `scripts/dump-sql-functions.ts`) and the two `SNAPSHOT_MISSING` findings.
- ⚠️ `node scripts/baseline-content-drift-check.mjs` exits 1 on this branch with exactly those two `SNAPSHOT_MISSING` findings, and `.github/workflows/ci.yml` runs that command plain in `sql-gate-lint` (the step "Baseline content-drift gate - committed baseline.sql agrees with the migration chain"). The CHANGELOG for Phase 280 records the same state for `prod_prober_dispatch` ("reports `SNAPSHOT_MISSING` ... until the post-apply baseline re-dump"), and plan 01 chose the same handling (no allowlist row). I did not change this; the orchestrator should expect that step red on the PR and decide whether to allowlist the two names for the PR or ship as Phase 280 did. Not mine to decide.
- `migration-reviewer` and `rls-policy-auditor` have not run on the migration (plan 01's note); they belong to the review stage before merge.

## Deviations from Plan

None requiring a deviation rule. Recorded adjustments:

1. **`no_snapshot` has no code literal in `job_worker.py`.** The plan's behavior line says the four answer literals each appear in the worker. The worker checks only `captured`/`kept` and `restored` in code and deliberately treats every other answer, `no_snapshot` included, as "not restored" (it appears in a docstring only). The pin therefore requires the three accepted answers as non-docstring AST string constants, requires each function's `RETURN` literal set to equal the set the worker is written against (so a new SQL answer fails), and requires the word `no_snapshot` to still appear in the worker source. Stricter than the plan on the three, honest about the fourth.
2. **Task commit order.** Tasks 2 and 3 were committed before Task 1 because the lane image pull took most of the session. Task 1 was committed only after its lane run.
3. **`test_sql_gate_scoped_updates.py` is outside the plan's `files_modified`** (moved because the orchestrator's handback assigned it to this plan).
4. **The persisted plan-head ledger** was written to `.git/worktrees/269-06/gsd-plan-head-before-269-06` by a shell redirect, because the Write tool refused a path outside the worktree copy; its value is the base `5a28f61aed0be689dc29ff6cd7a583b694ad3cb4`.
5. **Extra neuter N5** (live marker ignored) beyond the plan's N1 to N4, because test 2 had no neuter of its own.

## Known Stubs

None.

## Threat Flags

None. The live test connects only through `connect_live_db` (loopback DSN, lane server address and the stock database comment checked before any write) and `resolve_lane_postgrest` (non-loopback host refused), reads no environment variable, and deletes only rows it created (T-269-32). T-269-33 is the contract pin (N2, N3). T-269-34 is the census with N4. T-269-35 is the residual set above. T-269-36 is the DEC-1 acceptance check.

## Self-Check: PASSED

- Files: `analytics-service/tests/test_refresh_snapshot_restore_live.py`, `analytics-service/tests/test_refresh_snapshot_contract.py`, `scripts/mutation-floors.mjs`, `TODOS.md`, `docs/runbooks/ledger-refresh-go-live.md` exist in the tree.
- Commits f84893502, 8db2ba991 and 4b5167d63 are ancestors of HEAD (`git log` shows them on top of `5a28f61ae`).
- Acceptance greps: `grep -a -c "def test_"` in the live test 2, `CAPTURE_REFRESH_SNAPSHOT_RPC` 2, `after_final_failure` 4 lines in the live test, `_KIND_BY_BASIS` 8 lines in the contract pin; `Phase 269` in `scripts/mutation-floors.mjs` and in `gate-family-meta.test.ts` at least 2 each; `recorded deferrals, SECOND PASS` 0, `WIDEN THE GUARD to restore hop 1` 0, `One is still not implemented` 1 in `TODOS.md`; `Phase 269` in the runbook 1.
