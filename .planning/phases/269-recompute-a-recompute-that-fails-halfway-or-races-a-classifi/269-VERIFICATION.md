---
phase: 269-recompute-a-recompute-that-fails-halfway-or-races-a-classifi
verified: 2026-12-10T18:35:00Z
status: passed
score: 4/4 must-haves verified
verified_at_sha: 5977e2ea8164d40e29cc3763e3e068d73c8cb9a0
drift_subjects:
  - supabase/migrations/20261209150000_refresh_snapshot.sql
  - supabase/tests/test_refresh_snapshot_capture_restore.sql
  - analytics-service/services/job_worker.py
  - analytics-service/main_worker.py
  - analytics-service/services/analytics_runner.py
  - analytics-service/tests/test_refresh_snapshot_restore_live.py
  - analytics-service/tests/test_refresh_snapshot_restore.py
  - analytics-service/tests/test_asset_class_fill_interleaving.py
  - src/app/api/strategies/csv-finalize/route.ts
  - src/__tests__/csv-finalize-cross-submission-merge.test.ts
behavior_unverified: 0
overrides_applied: 0
---

# Phase 269: RECOMPUTE Verification Report

**Phase Goal:** A hop-2 failure restores everything hop 1 wrote (founder 161.1-DEC D9, "widen the guard"). A CSV `asset_class` fill that lands while a recompute is in flight reaches the figures instead of the 409 refusal. Founder rulings 2026-12-09: DEBT-10 "Side table", DEBT-12 "Record as named residual".
**Verified:** 2026-12-10 at HEAD `5977e2ea8164d40e29cc3763e3e068d73c8cb9a0` (worktree branch `phase-269-recompute`)
**Status:** passed
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | A test drives a hop-2 failure and shows every hop-1 write restored (`data_quality_flags`, by-basis scalars incl. `series_completeness` / `unit_segments`, the three basis series), snapshotted at hop-1 entry (DEBT-10) | VERIFIED | Capture: `job_worker.py` calls `capture_refresh_snapshot` before the first snapshotted write, gated on a terminal-success publish status, once per chain (SQL `ON CONFLICT ... WHERE chain_job_id IS DISTINCT FROM`), and fails TRANSIENT on an unconfirmed answer. Restore: `dispatch` attaches `after_final_failure` only when the queue finalizes the failure and the job owns a chain id; `main_worker` runs it after the failed mark lands; `_restore_hop1_writes` re-reads the live marker. The migration restore rewrites the four columns and deletes then reinserts the three series kinds with captured `computed_at`. I ran `tests/test_refresh_snapshot_restore_live.py` against the local-stack lane at HEAD: `2 passed` (real dispatch, real PostgREST, real SQL; compares all four columns and the mtm/cash rows to their capture-time values, the smoothed row absent after). Pg-lane gate: `ALL 12 ARMS EXECUTED`. The unit and contract suites pass (see Behavioral Spot-Checks). |
| 2 | A CSV `asset_class` fill that arrives while a recompute is in flight is never refused (DEBT-12) | VERIFIED | `route.ts`: case 3 (`all KPIs null AND status 'computing'`) is now a FILL. The only remaining status refusal is `typeof computation_status !== "string"` (an unmeasured status), re-worded to not claim a compute is running. Test `[269 / DEBT-12] CASE 3` in `csv-finalize-cross-submission-merge.test.ts` passes (65/65). Case 2 (stored KPI) still refuses, as the phase boundary requires. Mechanism is the founder-ruled no-migration one. |
| 3 | A test of a fill landing mid-compute shows the final figures use the new class (DEBT-12) | VERIFIED | `tests/test_asset_class_fill_interleaving.py` (21 tests, pass) drives the real handler and the real `_post_done_asset_class_check` through every interleaving: fill mid-compute absorbed, enqueue dropped, enqueue never issued, tail sliver, between done-mark and check, after the check, refresh-marked absorbed job. Each ends with stored `periods_per_year` equal to the new class. The check runs only on a confirmed done-mark (`DispatchResult.after_done`, gated in `main_worker`), compares the stored `cash_settlement` `conventions.periods_per_year` with the current class, and enqueues a non-marker `asset-class-followon` job on mismatch, with a bounded transient retry. The real runner's persisted basis is pinned in `test_csv_analytics_runner.py`. |
| 4 | PROOF-01 (V-2): every relied-on gate goes RED on a neutered copy with its named arm first, restored from a byte backup (`cp`, `cmp`), then GREEN; verbatim in the plan SUMMARYs; new SQL gate arms carry RED-UNDER / RED-UNDER-M twins and the migration is in RED-UNDER-SETUP | VERIFIED | SUMMARY 01 (manual neuter: `TEST FAILED (RESTORE-ABSENT)`, `cp` + `cmp` empty, GREEN `ALL 11 ARMS EXECUTED`; sentinel-census neuter), 02 (N1-N4), 03 (N1-N5), 04 (N1-N12), 05 (N1-N8, `CMP_EMPTY_OK` per neuter), 06 (N1-N5 incl. a lane-run neuter) each carry command, RED line, restore and GREEN. The SQL gate has 12 arms, each with a `RED-UNDER:` prose line and a `RED-UNDER-M:` twin, and `RED-UNDER-SETUP` lists `supabase/migrations/20261209150000_refresh_snapshot.sql`. I re-ran `node scripts/mutation-runner/run.mjs --file supabase/tests/test_refresh_snapshot_capture_restore.sql`: baseline exit 0, all 12 arms `RED (identity ok)`, `biting: 12`, restore leg exit 0, "No defects in the narrowed scope". The review-round fixes (CR-01 SUPERSEDED arm, WR-02, heartbeat/hook bound) are proven by that runner (SUPERSEDED) and by the round-3 reviewer's three recorded neuters in `269-REVIEW.md`, not by a plan SUMMARY (no plan SUMMARY covers fix rounds). |

**Score:** 4/4 truths verified (0 present-but-behavior-unverified)

### Founder constraints checked

| Constraint | Status | Evidence |
|------------|--------|----------|
| `_enqueue_compute_job_internal` and `mark_compute_job_done` untouched | VERIFIED | `git diff b1d96285a..HEAD -- supabase/schema/functions/_enqueue_compute_job_internal.sql supabase/schema/functions/mark_compute_job_done.sql` is empty |
| DEBT-10 residual (1): reclaim-exhaustion `failed_final` never runs its handler | RECORDED | Migration header, `_restore_hop1_writes` docstring, SUMMARY 01 and 06 |
| DEBT-10 residual (2): hop 1's key-level writes not snapshotted | RECORDED | Same four places |
| Extra window from the hook placement (worker dies between the landed failed mark and the restore) | RECORDED | `_restore_hop1_writes` docstring, SUMMARY 06; equals pre-phase behaviour |
| DEBT-12 residual: worker dies between done-mark and the class check while a fill lands | RECORDED | `_post_done_asset_class_check` docstring (NAMED RESIDUAL), `route.ts` comment, pinned by `test_residual_worker_death_between_done_mark_and_check`, SUMMARY 05 and 06 |
| CHANGELOG states the residuals | PENDING, not a gap | The ruling asks for the CHANGELOG too. No CHANGELOG entry exists on this branch; SUMMARY 06 supplies the `### Notes` material. It is the ship step's obligation (CHANGELOG discipline) |

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `supabase/migrations/20261209150000_refresh_snapshot.sql` | VERIFIED | Side table (typed columns, FK cascade, deny-all RLS without FORCE, service_role SELECT only), SECDEF `capture_refresh_snapshot` / `restore_refresh_snapshot` with pinned search_path, service_role-only EXECUTE, catalogue-only verify block, no exception handlers. Applied on both the pg-lane and the local-stack lane without error |
| `supabase/migrations/down/20261209150000-rollback.sql` | VERIFIED | Exists; plan 01 exercised it on the pg-lane |
| `supabase/tests/test_refresh_snapshot_capture_restore.sql` | VERIFIED | 12 arms, 12 twins, 0 waivers; GREEN and 12/12 RED under the runner |
| `supabase/schema/functions/{capture,restore}_refresh_snapshot.sql` | VERIFIED | Generated snapshots; `schema:functions:check` reported current in SUMMARY 06 |
| `job_worker.py`, `main_worker.py`, `analytics_runner.py` | VERIFIED | Capture, chain-edge forwarding, `after_final_failure`, `after_done`, `_post_done_asset_class_check`, bounded and heartbeat-kept hooks, WR-02 P0002 fallback restore |
| `route.ts` | VERIFIED | Case 3 fills; the fill arm awaits `enqueueCsvAnalytics` after the classification UPDATE and answers a loud 503 with no placeholder; the fresh and plain-echo paths keep the `after()` enqueue |
| Tests: capture, restore, restore_live, contract, interleaving, main_worker, runner, route | VERIFIED | All executed, see below |

### Key Link Verification

| From | To | Status | Details |
|------|----|--------|---------|
| hop 1 handler | `capture_refresh_snapshot` | WIRED | RPC name constant pinned by `test_refresh_snapshot_contract.py` against the migration signature, answers and the `_KIND_BY_BASIS` kinds |
| hop-1 chain edge | hop-2 metadata `refresh_snapshot_job_id` | WIRED | `_metadata_out[REFRESH_SNAPSHOT_JOB_ID_KEY]`; `_protected_refresh_chain_id` validates it as a UUID |
| `dispatch` | `main_worker` restore hook | WIRED | `after_final_failure` attached by `dispatch`, awaited by `main_worker` after the failed mark landed, also on the P0002 fallback arm |
| `run_compute_analytics_from_csv_job` | `main_worker` `after_done` | WIRED | Hook returned on every DONE; `main_worker` gates it on a landed done-mark |
| fill arm | `enqueue_compute_job` | WIRED | Awaited after the UPDATE; 503 on failure; N3 neuter (fill back on `after()`) reddens 3 tests per SUMMARY 02 |

### Behavioral Spot-Checks (executed by me, at HEAD)

| Check | Command | Result |
|-------|---------|--------|
| Snapshot capture, restore, contract, interleaving pytest | `.venv/bin/python -m pytest tests/test_refresh_snapshot_{capture,restore,contract,restore_live}.py tests/test_asset_class_fill_interleaving.py` (from `analytics-service/`) | `106 passed, 2 skipped` (the 2 skips are the live tests, no lane) |
| Wider worker pytest | `tests/test_main_worker.py test_csv_analytics_runner.py test_derive_broker_dailies_dualmode.py test_ledger_refresh_reuse_collision.py test_sql_gate_scoped_updates.py test_computing_started_at_stamp.py` | `434 passed` |
| mypy strict, CI's command | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `Success: no issues found in 151 source files` |
| csv-finalize vitest | `vitest run src/__tests__/csv-finalize-cross-submission-merge.test.ts` | `65 passed` |
| Census / ratchet vitest | `mutation-runner-floors`, `mutation-annotation-parser`, `lint-sql-gates`, `ci-anti-skip-gate.contract`, `drift-check-scripts`, `gate-family-meta`, `computed-at-reader-census` | `1376 passed, 1 failed` in the combined run; the one failure was a `mktemp -d` leftover in `drift-check-scripts.test.ts` (a temp-dir race with sibling tests); that file alone re-ran `991 passed` |
| SQL gate on the pg-lane | `scripts/pg-lane/run.sh` with the 11 `RED-UNDER-SETUP` files and the gate | `ALL 12 ARMS EXECUTED` |
| Mutation runner, this gate | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_refresh_snapshot_capture_restore.sql` | 12/12 `RED (identity ok)`, restore exit 0 |
| Live restore on real SQL over PostgREST | Booted `scripts/local-stack/run.sh up`, loopback handoff, `tests/test_refresh_snapshot_restore_live.py -q -rs` | `2 passed` (no skip) |
| VAC-07 fill concurrency on the lane | `vitest run --config vitest.local-stack.config.ts` | `2 passed`; the awaited enqueue is safe against a real `enqueue_compute_job` |
| Untouched queue functions | `git diff b1d96285a..HEAD -- ..._enqueue_compute_job_internal.sql ..mark_compute_job_done.sql` | empty |

The lane was stopped with `run.sh down` afterwards; `docker ps -a` and `docker volume ls` list nothing, and `git status` is clean. I did not run the full pytest, vitest or lint suites; SUMMARY 06 records the phase gate (18 known quantstats-version failures only), and I did not independently reproduce it.

### Requirements Coverage

| Requirement | Source Plan | Status | Evidence |
|-------------|-------------|--------|----------|
| DEBT-10 | 269-01, 03, 04, 06 | SATISFIED | Truths 1 and 4; founder "Side table" ruling implemented as ruled |
| DEBT-12 | 269-02, 05, 06 | SATISFIED | Truths 2 and 3; "Record as named residual" implemented as ruled |
| Orphans | none | n/a | REQUIREMENTS.md maps only DEBT-10 and DEBT-12 to Phase 269 |

### Anti-Patterns Found

None blocking. No `TBD`, `FIXME` or `XXX` was added by the phase diff outside `.planning`. 

### Open items for the orchestrator (not gaps)

1. **CHANGELOG** must carry the named residuals (ruling requires it), and name the two closed TODOS entries (already deleted from `TODOS.md` in `8db2ba991`). SUMMARY 06 holds the draft.
2. **Ship notes:** `baseline-content-drift-check.mjs` exits 1 with exactly two `SNAPSHOT_MISSING` rows (`capture_refresh_snapshot/2`, `restore_refresh_snapshot/2`) until the post-apply baseline re-dump; the migration auto-applies to PROD after TEST with no human gate; the worker ships behind it (capture failure is TRANSIENT until applied). `migration-reviewer` and `rls-policy-auditor` ran clean in review rounds 1 and 2.
3. **For the founder to confirm** (recorded in SUMMARY 03, 04 and 06, outside the ruling's words): the "F3 abort arm" reading is "a budget-timeout abort that the queue finalizes"; hop-1 exhaustion (every chain-edge retry failing) is not covered by the restore; the worker-death window between the failed mark and the restore leaves hop 1's writes in place.
4. `269-VALIDATION.md` is still `status: draft` (Nyquist not run); the review log's open items are LOW or INFO only (IN-01..IN-19), per the repo rule not booked.
5. **PROOF-01 scope note:** the review-round fixes carry no plan-SUMMARY transcripts; the SQL fix is re-proven above by the runner, and the worker-side fixes by the round-3 reviewer's recorded neuters. Not treated as a gap.

---

_Verified: 2026-12-10_
_Verifier: Claude (gsd-verifier)_
