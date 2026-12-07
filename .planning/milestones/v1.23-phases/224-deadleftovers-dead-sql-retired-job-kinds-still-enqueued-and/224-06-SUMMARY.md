---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
plan: 06
subsystem: testing
tags: [sql-gates, compute-jobs, mutation-runner, fixtures, dead-leftovers]
requires: []
provides:
  - "No test fixture outside PR-2's four owned places inserts or claims the retired compute_analytics kind"
affects: [224-09, 224-10]
tech-stack:
  added: []
  patterns: ["fixture kind chosen from what the gate's RED-UNDER-SETUP registers on the pg-lane"]
key-files:
  created: []
  modified:
    - supabase/tests/test_set_compute_job_progress.sql
    - supabase/tests/test_compute_job_metadata_merge.sql
    - supabase/tests/test_compute_job_seed_hold.sql
    - supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql
    - supabase/tests/test_claim_compute_jobs_dedupe_partition.sql
    - supabase/tests/test_compute_jobs_rpc_error_clear_and_fanin.sql
    - supabase/tests/test_sync_status_preserves_warnings.sql
    - supabase/tests/test_sync_status_supersede_failed_per_kind.sql
    - src/__tests__/compute-jobs-audit-2026-05-07-residual.test.ts
    - src/__tests__/compute-jobs-audit-2026-05-07-g10b.test.ts
    - src/app/api/admin/compute-jobs/route.test.ts
    - analytics-service/tests/test_compute_job_metadata_merge_live.py
    - analytics-service/tests/test_trigger_rls_audit.py
decisions:
  - "set_compute_job_progress, compute_job_metadata_merge and compute_job_seed_hold seed sync_trades (their setups list only the base queue migration)"
  - "all other moved fixtures use compute_analytics_from_csv"
status: complete
commits: 3
plan_head_before: 6879a682a4a0c615dd0833a955e2f6ca8102b9e1
plan_head_after: 90e6805acb6339425038fd3b338c300372d41c5d
actuals:
  tokens: 5800
  tasks: 3
  commits: 3
---

# Phase 224 Plan 06: Dead-kind fixtures Summary

Thirteen test files now seed and claim live strategy-scoped kinds (`sync_trades`, `compute_analytics_from_csv`) instead of the retired `compute_analytics`, so PR-2's CHECK removal breaks no fixture. Code only, no migration.

## Commits

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | 72a6af892 | `test_set_compute_job_progress.sql` seeds `sync_trades` |
| 2 | 797621f5e | seven SQL gates moved |
| 3 | 90e6805ac | TS live-DB tests, route filter example, Python live tests |

## PROOF-01 (mutation runner on the local pg-lane, no Docker)

Each annotated arm is RED under its own twin ("RED (identity ok)") and the restore leg is GREEN. Per-file lines verbatim:

```
  file test_set_compute_job_progress.sql: sections 2 / judged 2 / annotated 2 / waived 0 / biting 2
  file test_compute_job_metadata_merge.sql: sections 12 / judged 12 / annotated 12 / waived 0 / biting 12
  file test_compute_job_seed_hold.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9
  file test_claim_compute_jobs_failed_retry_pending_pair.sql: sections 12 / judged 18 / annotated 18 / waived 0 / biting 18
```

Every one of the four runs ended `No defects in the narrowed scope.` with baseline exit 0 and restore exit 0 (the runner's narrowed `--file` mode never exits 0 by design). The runs were made on this worktree's moved files; RED came from the runner's own twin mutation of the production migration, applied and restored by the runner. The tracer run, for example:

```
  baseline  supabase/tests/test_set_compute_job_progress.sql — exit 0 (1.7s)
  arm Part 1                   exit   3  RED (identity ok)  (1.5s)
  arm 2b                       exit   3  RED (identity ok)  (1.5s)
  restore   supabase/tests/test_set_compute_job_progress.sql — exit 0 (1.7s)
```

## Substitutes and why each test's meaning holds

- `test_set_compute_job_progress.sql` -> `sync_trades`: the four rows sit on four distinct strategies; the fence/merge subject never depends on the kind.
- `test_compute_job_metadata_merge.sql`, `test_compute_job_seed_hold.sql` -> `sync_trades`: their helper makes one strategy per job; neither migration's RPCs names a kind.
- `test_claim_compute_jobs_failed_retry_pending_pair.sql` -> `compute_analytics_from_csv`: still a non-intro strategy kind outside the `compute_intro_snapshot` carve-out, so the P5-ST and W-INTRO prose stays true; the prose naming the old kind was updated.
- `test_claim_compute_jobs_dedupe_partition.sql`, `test_compute_jobs_rpc_error_clear_and_fanin.sql` -> `compute_analytics_from_csv`: same (kind, strategy) pair dedupe and the re-claim clear are kind-agnostic.
- `test_sync_status_preserves_warnings.sql` -> `compute_analytics_from_csv`: a counting (non-side) kind in the bridge, and Part 2 of that file already drove it; siblings stay `sync_trades` / `poll_positions`, so no second in-flight row of one kind per strategy.
- `test_sync_status_supersede_failed_per_kind.sql` -> `compute_analytics_from_csv` for the failed side; the later done row stays `poll_positions`, so the X-versus-Y cross-kind pair is still distinct.
- TS audit tests: child rows moved to `compute_analytics_from_csv`, always a different kind from the `sync_trades` parent, so the one-inflight index cannot refuse them; the g10b comment now says why.
- `route.test.ts`: filter example and `eq` assertion use `compute_analytics_from_csv`.
- Python: the INSERT and the 5-arg claim's `p_kind_include` moved together, so the claim still selects exactly the five rows the test inserted.

## Verification

- `git grep "'compute_analytics'" -- supabase/tests` lists only the four PR-2 places: `test_sync_status_analytics_scope.sql`, `test_compute_analytics_kind_retired.sql`, `test_enqueue_internal_destrict.sql`, `test_okx_archive_rebuild.sql`.
- `node scripts/lint-sql-gates.mjs`: `scanned 129 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s)`, exit 0.
- vitest (route test plus the two audit tests): 1 file passed, 2 skipped (live-DB, no database locally), 17 passed, 63 skipped.
- pytest on the two Python live tests: 4 passed, 8 skipped. The venv's quantstats is 0.0.81 against the pinned 0.0.86; nothing tripped on it.
- `npx tsc --noEmit -p tsconfig.json`: clean.
- All task grep gates print 0.

## CI-bound, not run locally

- The four unannotated SQL gates (`dedupe_partition`, `rpc_error_clear_and_fanin`, `preserves_warnings`, `supersede_failed_per_kind`) have no RED-UNDER-SETUP list and so no local lane. Their binding run is CI `sql-tests` on the PR-1 head SHA. No Docker was started.
- The live arms of the two TS audit tests and the two Python tests skip without a database. Their binding runs are CI `frontend-live-db-lane` and `python`.
- mypy was not run: only test files changed under `analytics-service/`, and no analytics source did.

## Deviations from Plan

None - plan executed as written. One small note: the supersede gate's "other side" was already `poll_positions`, a different live kind, so it was kept rather than changed to `derive_broker_dailies`.

## Known Stubs

None.

## Threat Flags

None.

## Self-Check: PASSED

All thirteen files present and modified; commits 72a6af892, 797621f5e and 90e6805ac are ancestors of HEAD.
