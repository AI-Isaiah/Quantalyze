---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
fixed_at: 2026-11-28T23:30:00Z
review_path: .planning/phases/224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and/224-REVIEW-PR2.md
iteration: 1
findings_in_scope: 4
fixed: 4
skipped: 0
status: all_fixed
---

# Phase 224 PR-2: Code Review Fix Report

**Fixed at:** 2026-11-28
**Source review:** 224-REVIEW-PR2.md (WR-01) and the silent-failure-hunter findings M1, M2, M3
**Iteration:** 1
**Verification ran in:** the isolated worktree `quantalyze-224-fix` (branch `wt/224-fix`), on the local pg-lane
(no Docker, no TEST, no PROD, no remote CLI). Numbers are reproducible from that branch with
`node scripts/mutation-runner/run.mjs`.

**Summary:**
- Findings in scope: 4 (all MEDIUM)
- Fixed: 4
- Skipped: 0

## Fixed Issues

### WR-01: the deleted marker gate took 9 arms that pin kept objects

**Files modified:** `supabase/tests/test_log_audit_event_worker_only_deny.sql` (new),
`scripts/mutation-floors.mjs`, `src/__tests__/mutation-runner-floors.test.ts`,
`src/__tests__/mutation-annotation-parser.test.ts`, `src/__tests__/lint-sql-gates.test.ts`,
`src/__tests__/gate-family-meta.test.ts`
**Commit:** e790ec35b
**Applied fix:** GROUP D (D1-D4, D6, D7), ARM D5 and GROUP R (R3, R4) of the retired
`test_api_keys_history_reconstruct_marker.sql` were lifted byte for byte from `origin/main` into the new
gate (lines 601-904 of that file). Exactly two things differ, and the gate header says so:
1. the closing `RAISE NOTICE` names the new file (`D1 through R4`);
2. the `RED-UNDER-SETUP` apply list leaves out `20261014120000` (the migration that added the two marker
   columns). No lifted arm names a marker column (SETUP D and SETUP R insert `api_keys` rows without them),
   and the lane applied cleanly and every arm bit without it. It keeps `20261014120100` and `20261103120000`.

Arm order D1, D2, D3, D4, D6, D7, D5, R3, R4 and every `RED-UNDER-M` twin are unchanged. The header's
interference walk was cut to those nine arms. The file has no completion sentinel (the retired file had none),
so `ci.yml` did not change (`check-workflow-size`: OK, ci.yml 406544 bytes, unchanged).

**PROOF-01** (`node scripts/mutation-runner/run.mjs --file supabase/tests/test_log_audit_event_worker_only_deny.sql`):
baseline exit 0; D1, D2, D3, D4, D6, D7, D5, R3, R4 each exit 3 `RED (identity ok)`; restore exit 0;
`arms: 9/9/0`, `biting: 9`, `lane-invocations: 9`, `sections 9 / judged 9 / annotated 9 / waived 0 / biting 9`.
The runner mutates scratch copies only, so the tracked migrations are untouched (the full run's
`dirty-checkout` check passed).

**Census, every pin read off one full run** (`scope: FULL 102/102 annotated files`, `coverage: files 102/129`,
`arms: 1127/1127/0`, `biting: 1127`, `lane-invocations: 1127`; that run is the one that fixed the pins for this
commit, the final run below confirms them after the later arm):
- `FILES_FLOOR` 101 -> 102 and `ARMS_FLOOR` 1118 -> 1127 in `scripts/mutation-floors.mjs`. The LOWERED comments
  now state the moves (+11 deadleftovers_drop, +9 new gate, -8 trade_reads, -27 marker, -1 G1) and say that 18 of
  the marker gate's 27 arms pinned dropped objects while the other 9 MOVED. The earlier claim that the deletions
  alone explain the drop to 1118 is corrected in place.
- parser pins: `armsSeen` 1127, `stepsSeen` and `needles.length` 1259 -> 1267 (read off the failing assertions),
  `filesTotal` 129, `filesAnnotated` 102, `annotatedFiles` length 102, and the by-name list gained the new file.
- `lint-sql-gates`: `scanned 129 file(s); 0 finding(s)`; self-test OK (7 rules).
- `gate-family-meta`: keys `FILES_FLOOR=102` and `ARMS_FLOOR=1127`.
- `mutation-runner-floors.test.ts`: every synthetic-log pin moved (arms, biting, lane-invocations, legs 102,
  `coverage 102/129`, derived offsets 1126/1128, `printed 103 per-file row(s)`, SUBSET 2/102) and a per-file row
  for the new gate was added.
- `ci.yml` anti-skip table: not touched, the new file declares no sentinel;
  `ci-anti-skip-gate.contract.test.ts` passes.

**Not run:** the new gate on the `sql-tests` full-schema lane (no Docker). It is the same SQL that ran there
before PR-2, against objects PR-2 does not touch (`log_audit_event`, `request_allocator_holdings_sync`), and no
arm reads a dropped column.

**Note for the reader:** the comment at `20261103120000_request_allocator_holdings_sync_no_reconstruct.sql:71`
still names the retired file. It is an applied migration, so it was not edited.

### SFH M1: the INT-01 exact-match UPDATE had no gate and the header claimed an unrecorded lane proof

**Files modified:** `supabase/migrations/20261128210000_deadleftovers_drop.sql`,
`supabase/tests/test_deadleftovers_drop.sql`, `scripts/mutation-floors.mjs`,
`src/__tests__/mutation-runner-floors.test.ts`, `src/__tests__/mutation-annotation-parser.test.ts`,
`src/__tests__/gate-family-meta.test.ts`
**Commit:** 5585c6e55
**Applied fix:**
- The UPDATE now sits in `DO $int01$ ... $int01$`, which runs the statement, `GET DIAGNOSTICS v_rows = ROW_COUNT`
  and `RAISE NOTICE 'INT-01: % strategy_analytics row(s) moved ...'`. It reads no row and raises no exception, so
  it is not a data-reading guard: `lint-migration-data-dependence` stays `0 NEW` (83 allowlisted, unchanged),
  `extract-reference-inserts --audit` stays `audit OK` and `audit C5 OK: 6 update statement(s) ... 0 unaccounted`
  (same 6 as before), `schema:functions:check` is current (148 functions). The sweep function body was not
  touched, so no prod-body-ack / VAC-04 hash moved.
- New arm **C3** in `test_deadleftovers_drop.sql`: seeds a user, profile, two strategies and two `failed`
  `strategy_analytics` rows (one holding the old sentence, one a near-miss: the old sentence plus a trailing
  space), runs a BYTE-COPY of the migration's UPDATE inside a handler, and judges after its END (lint rule R1):
  no error, at least 1 row, the matched row reads the new sentence, the near-miss is unchanged. The two
  statements were checked byte-equal by script.
- Twin: `sql` step adding a NOT VALID CHECK on `strategy_analytics` that refuses the new sentence, so the
  UPDATE cannot land.
- The migration header no longer says "the proof on the pg-lane seeded a matched row..." with no record; it names
  arm C3 and says the NOTICE reports the production row count.

**PROOF-01:**
- `--file` run of `test_deadleftovers_drop.sql`: baseline exit 0, all 12 arms (D1-D5, K1-K4, C1, C2, C3) `RED
  (identity ok)`, restore exit 0, `arms: 12/12/0`, `biting: 12`.
- Migration NOTICE on the lane: `INT-01: 0 strategy_analytics row(s) moved ...` on a clean lane.
- Seeded-before-apply proof of the migration's own statement (scratch fixture, not committed, inserted before the
  migration in the apply list): the real migration printed `INT-01: 1 strategy_analytics row(s) moved ...`.
  With a scratch copy whose WHERE literal was broken (`XAnalytics ...`) the same seeded run printed `0 row(s)`.
- Tracked files were never neutered (scratch copies in the session scratchpad only), so no byte restore was
  needed; `git status` was clean before each full run.

**Limitation, stated plainly:** arm C3 proves the statement as written is correct under the real triggers, and
that the near-miss is untouched, but it runs a copy. A defect introduced only in the migration's copy (a typo in
its WHERE literal) is NOT caught by the gate; the broken-WHERE scratch run above stayed green on the gate, and
only the migration's NOTICE (`0` instead of `1`) showed it. The two are byte-equal today. A seed that the
migration itself would convert cannot run on the `sql-tests` lane, which replays migrations over a dump and
applies no fixtures. Logic bug class, so this is fixed but should be confirmed by the developer.

**Status:** fixed: requires human verification (the gate cannot catch a migration-copy-only typo).

### SFH M2: the COMPARED_FLOOR LOWERED comment recorded the wrong reading

**Files modified:** `scripts/baseline-content-drift-check.mjs`
**Commit:** 8e84a7ed8
**Applied fix:** the comment now records the measured reading, `functions compared 150 - MATCH 146, DRIFT 4,
SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `allowlisted rows 3`, `findings 1`. Of the four DRIFT rows,
three are the allowlisted ones and the fourth is `first_hop_enqueue_sweep/0`, the expected finding until the
post-apply re-dump. The earlier wrong reading (MATCH 147, DRIFT 3) is named as wrong. Comment-only change, so
there is nothing to RED: `node -c` passes and `drift-check-scripts.test.ts` passes. `COMPARED_FLOOR` stays 150.

### SFH M3: the self-verify guard for the derive_broker_dailies api_key arm was vacuous

**Files modified:** `supabase/migrations/20261128210000_deadleftovers_drop.sql`
**Commit:** 0ec7ed4a0
**Applied fix:** `IF v_coherence NOT LIKE '%derive_broker_dailies%api_key_id IS NOT NULL%'` became
`IF position('(kind = ''derive_broker_dailies''::text) AND (api_key_id IS NOT NULL)' IN v_coherence) = 0`, the
rendered-arm form arm K2 uses. The LIKE form was satisfied by the strategy arm's kind list followed by any later
`api_key_id IS NOT NULL` arm, so the arm could be dropped and the apply still passed.

**PROOF-01** (scratch copies of the migration with the `derive_broker_dailies` api_key arm line removed from the
coherence CHECK, run on the pg-lane against `test_deadleftovers_drop.sql`):
- OLD form, arm removed: the apply SUCCEEDED (vacuous guard); only gate arm K2 reddened (`LANE-EXIT 3`).
- NEW form, arm removed: the apply ABORTED with `Migration 20261128210000 failed: the derive_broker_dailies
  api_key arm regressed out of compute_jobs_kind_target_coherence` (`LANE-EXIT 3`).
- NEW form, unmodified migration: `LANE-EXIT 0`, all arms GREEN.
- The tracked migration was never neutered (scratch copies only), so no byte restore applies. The only tracked
  diff is the one line.
`lint-migration-data-dependence` `0 NEW`, `schema:functions:check` current, `extract-reference-inserts --audit` OK,
`compute-jobs-kind-check-csv-2026-05-25.test.ts` passes.

## Final verification, one full run on the clean committed tree

`node scripts/mutation-runner/run.mjs`, exit 0, `No defects. Every annotated arm bit its own arm first.`
- `scope: FULL 102/102 annotated files`, `coverage: files 102/129`
- `arms: 1128/1128/0`, `biting: 1128`, `lane-invocations: 1128` (the two tallies agree), `lane-blocked: 0`
- per-file: `test_log_audit_event_worker_only_deny.sql: sections 9 / ... / biting 9`,
  `test_deadleftovers_drop.sql: sections 12 / ... / biting 12`,
  `test_sync_status_analytics_scope.sql: sections 19 / ... / biting 19`
- `ARMS_FLOOR` 1128 and `FILES_FLOOR` 102 equal the printed values; `WAIVED_CEILING` stays 0.

Vitest (8 files: mutation-runner-floors, mutation-annotation-parser, lint-sql-gates, gate-family-meta,
drift-check-scripts, critical-regressions, ci-anti-skip-gate contract, compute-jobs-kind-check): 1524 passed.
`lint-sql-gates` 0 findings and self-test OK; `lint-migration-data-dependence` 0 NEW; `check-workflow-size` OK.

---

_Fixed: 2026-11-28_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
