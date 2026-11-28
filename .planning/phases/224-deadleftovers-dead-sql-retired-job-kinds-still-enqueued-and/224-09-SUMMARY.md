---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
plan: 09
subsystem: sql-gate-corpus
tags: [dead-leftovers, pr-2, mutation-floors, anti-skip, census, retired-kind]
requires: ["224-08"]
provides:
  - "test_compute_analytics_kind_retired.sql part (d) asserts both compute_jobs CHECKs refuse the quoted literal 'compute_analytics' and still carry 'compute_analytics_from_csv'; proven RED without plan 08's migration and GREEN with it on the pg-lane"
  - "test_allocator_trade_reads.sql and test_api_keys_history_reconstruct_marker.sql deleted; ARM G1 of test_sync_status_analytics_scope.sql retired (sentinel ALL 19)"
  - "FILES_FLOOR 102 -> 101 and ARMS_FLOOR 1143 -> 1118 read off one full mutation run; ci.yml SENTINEL_FLOOR 42 -> 41 and ARMS_FLOOR 627 -> 618 re-derived by the anti-skip contract test, ci.yml 69 bytes smaller"
affects: [224-10]
tech-stack:
  added: []
  patterns: ["floors and censuses read off one run, never summed", "in-place ci.yml edits with net non-positive bytes"]
key-files:
  created: []
  modified:
    - supabase/tests/test_compute_analytics_kind_retired.sql
    - supabase/tests/test_enqueue_internal_destrict.sql
    - supabase/tests/test_sync_status_analytics_scope.sql
    - .github/workflows/ci.yml
    - scripts/mutation-floors.mjs
    - src/__tests__/drift-check-scripts.test.ts
    - src/__tests__/lint-sql-gates.test.ts
    - src/__tests__/mutation-annotation-parser.test.ts
    - src/__tests__/mutation-runner-floors.test.ts
    - src/__tests__/gate-family-meta.test.ts
  deleted:
    - supabase/tests/test_allocator_trade_reads.sql
    - supabase/tests/test_api_keys_history_reconstruct_marker.sql
decisions:
  - "ARM G1 retired (orchestrator resolution of Open Question 3): it inserted a compute_analytics job, which plan 08's CHECKs refuse, and only pinned the retired kind"
  - "test_compute_analytics_kind_retired.sql stays unannotated, so UNREACHABLE_27 and the unreachable count did not move (run printed unreachable: 27)"
  - "Part (d) matches the QUOTED literal, so compute_analytics_from_csv cannot mask the kind; parts (a) to (c) are byte-for-byte unchanged"
status: complete
commits: 3
plan_head_before: 909bd50032ee6f0fac19e8c5dd933773bd6db349
plan_head_after: 6395a47a4f31835ba27cde401e8ca9f1876f2620
actuals:
  tokens: 40000
  tasks: 3
  commits: 3
---

# Phase 224 Plan 09: the PR-2 corpus and census Summary

The retired-kind gate now asserts the founder ruling (both CHECKs refuse `'compute_analytics'`), the two gates and the one arm that pinned dropped objects or the retired kind are gone, and every floor and census moved off one measured full mutation run with no waiver.

## Commits

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | 71282f83d | part (d) flipped; `test_enqueue_internal_destrict.sql` message corrected; lane RED then GREEN |
| 2 | 15210b21f | two gates deleted, ARM G1 retired, ci.yml table, `SENTINEL_FLOOR` and `ARMS_FLOOR` moved in place, drift-check and lint pins |
| 3 | 6395a47a4 | `FILES_FLOOR` and `ARMS_FLOOR` off one full run, parser, floors and gate-family-meta pins |

Frontmatter `commits: 3` is the measured count from the recorded base (`git rev-list --count`); this SUMMARY's own commit is not counted.

## PROOF-01, verbatim

### Task 1: part (d), RED without the migration and GREEN with it

The file is unannotated, so the runner does not cover it; the proof is two pg-lane runs through a scratch wrapper around `bash scripts/pg-lane/run.sh --workdir <mktemp -d> --apply <list> --gate supabase/tests/test_compute_analytics_kind_retired.sql`. The apply list is the union of `test_deadleftovers_drop.sql`'s `RED-UNDER-SETUP` (60 entries, the migration last) and `test_enqueue_dedup_record_retract.sql`'s (40 entries), deduplicated, the missing 14 inserted by timestamp (migrations) or after their predecessor in the retract list (fixtures), 73 entries without the migration. The first union attempt failed on the bare lane at `scripts/pg-lane/fixtures/40-fixture-match-decisions-bridge-outcomes.sql:114: ERROR: 42703: column "id" referenced in foreign key constraint does not exist`, so that fixture and the three migrations that need it (`20261024120000_fan_in_graph_and_decision_cascade.sql`, `20261106120000_refusalrace_metadata_merge_rpcs.sql`, `20261114130000_enqueue_dedup_record_retract.sql`) were left out. Part (a) to (c) still found both overloads with the guard, so the list stands (69 entries for RED, 70 with the migration last for GREEN). No CI fallback was needed.

```
### RED (69-entry list without 20261128210000_deadleftovers_drop.sql)
psql:supabase/tests/test_compute_analytics_kind_retired.sql:114: ERROR:  P0001: retired-kind: constraint compute_jobs_kind_check still admits the retired compute_analytics kind (Phase 224 DEAD-02: both CHECKs must refuse it)
### GREEN (same list, the migration last)
psql:supabase/tests/test_compute_analytics_kind_retired.sql:114: NOTICE:  00000: Part 1 OK: both overloads reject compute_analytics via invalid_parameter_value; SECDEF + search_path intact; neither compute_jobs CHECK admits the retired kind (Phase 224).
DO
```

Acceptance: `grep -c "position('compute_analytics' IN" ...` prints 0 (was 1); `grep -c "compute_analytics_from_csv" ...` prints at least 1; `node scripts/lint-sql-gates.mjs`: `scanned 130 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`, exit 0 (the file's R2 ALLOWLIST count of 6 still holds, no change needed).

### Task 2: the static censuses

```
wc -c .github/workflows/ci.yml     before 406613   after 406544   (69 bytes smaller)
grep -c 'test_allocator_trade_reads.sql' .github/workflows/ci.yml     before 3   after 2   (the two left are dated prose)
grep -c "'compute_analytics'" supabase/tests/test_sync_status_analytics_scope.sql     before 4   after 0
test -e supabase/tests/test_api_keys_history_reconstruct_marker.sql; echo $?     1
node scripts/check-workflow-size.mjs     workflow-size: OK, 18 file(s) at or under the 460800-byte ceiling; largest ci.yml at 406544 bytes.
node scripts/lint-sql-gates.mjs     lint-sql-gates: scanned 128 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).
```

The ci.yml edits, in place and inside the contiguous table block: the trade-reads row deleted, the analytics_scope row `20` -> `19`, `SENTINEL_FLOOR=42` -> `41`, `ARMS_FLOOR=627` -> `618`, the sum expression loses its leading `8 +` term and its `20` becomes `19`. `npx vitest run src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts` passed 33 of 33 on those values (the test re-derives the table and both floors from the corpus; the values were chosen from the plan's named moves and confirmed by that test, not by arithmetic on a run). `drift-check-scripts.test.ts` has its `it` retitled and both grep literals moved to 41 and 618. Vitest on the three files: 3 files, 1064 tests passed.

### Task 3: one full mutation run

Run 1 (the measurement, floors still stale-high, nothing edited while it ran; exit 1 with exactly the two floor defects it is meant to print):

```
scope: FULL 101/101 annotated files
scope-reason: no derivation reason supplied (a direct invocation)
lane-concurrency: 4   (gate files in flight at once: ... at most 4 for this run's 101 target file(s) ...)
coverage: files 101/128
unreachable: 27 file(s) raise outside the runner's identity idiom — ... test_compute_analytics_kind_retired.sql ... (TODOS [REDUNDER-NONIDIOM])
lane-blocked: 0 file(s) probe pg_extension for pg_cron and are not yet annotated — (none; ...)
lane-probe: pg_cron AVAILABLE — lane-blocked class is empty, as a hosting lane requires
arms: 1118/1118/0   (executed/annotated/waived)
biting: 1118   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 1118   (arm lanes actually spawned — tallied inside runLane, independent of the 1118 the verdict loop counted; plus 101 baseline / 101 restore leg(s))
  file test_deadleftovers_drop.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11
  file test_first_hop_enqueue_sweep.sql: sections 14 / judged 23 / annotated 23 / waived 0 / biting 23
  file test_sync_status_analytics_scope.sql: sections 19 / judged 19 / annotated 19 / waived 0 / biting 19
per-arm lane time: mean 1.7s over 1118 arm run(s)
❌ 2 defect(s):
      FILES_FLOOR regression: 101 annotated file(s) < floor 102
      ARMS_FLOOR regression: 1118 biting arm(s) < floor 1143
```

The two gates the plan names matched before any floor moved: `test_deadleftovers_drop.sql` at biting 11 and `test_first_hop_enqueue_sweep.sql` at biting 23. The two tallies agree (1118 and 1118).

Floors moved to the printed figures (`FILES_FLOOR = 101`, `ARMS_FLOOR = 1118`), each under a dated LOWERED block naming the moves; `WAIVED_CEILING = 0` untouched (`grep -c 'export const WAIVED_CEILING = 0;'` prints 1). Run 2, the same command on the committed tree after the floors moved, to confirm the verdict:

```
scope: FULL 101/101 annotated files
coverage: files 101/128
arms: 1118/1118/0   (executed/annotated/waived)
biting: 1118   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 1118   (... plus 101 baseline / 101 restore leg(s))
  file test_deadleftovers_drop.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11
  file test_first_hop_enqueue_sweep.sql: sections 14 / judged 23 / annotated 23 / waived 0 / biting 23
per-arm lane time: mean 1.7s over 1118 arm run(s)
✅ No defects. Every annotated arm bit its own arm first.
exit=0
```

`git status --short` was clean after both runs (the runner restored every file it mutated).

Pins moved to the run's printed values (each read off a failing assertion, `--parse-only` (`coverage: files 101/128`, `arms: 0/1118/0`) or the run, never summed): `mutation-annotation-parser.test.ts` `armsSeen` 1143 -> 1118, `stepsSeen` and the rule-3b needle count 1266 -> 1259, `filesTotal` 129 -> 128 (two sites), `filesAnnotated` and `annotatedFiles` 102 -> 101, the by-name list loses the two deleted gates and gains `test_deadleftovers_drop.sql`; `mutation-runner-floors.test.ts` `totalAnchored` and the synthetic FULL and SUBSET logs (every 1143 -> 1118, derived offsets 1142/1144 -> 1117/1119, files 102 -> 101, coverage 102/129 -> 101/128, per-file rows: two deleted, analytics_scope 20 -> 19, `test_deadleftovers_drop.sql` added at 11); `gate-family-meta.test.ts` `KNOWN_THRESHOLD_SITES` keys `FILES_FLOOR=101` and `ARMS_FLOOR=1118`. `UNREACHABLE_27` did not move. Vitest on the three files: 3 files, 262 tests passed. A wider sweep (`src/__tests__/contracts`, `critical-regressions`, and the mutation, sql-gate, lint-sql, gate-family, drift-check, workflow and compute-jobs-kind tests): 23 files, 2257 tests passed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] the apply-list union did not apply with fixture 40**
- **Found during:** Task 1 PROOF-01
- **Issue:** the plan's union of the two setup lists failed on `40-fixture-match-decisions-bridge-outcomes.sql` (the deadleftovers list builds `strategies` and `profiles` from other fixtures than the retract list expects).
- **Fix:** dropped that fixture and the three fan-in and retract migrations that need it; the retired-kind gate only needs both `_enqueue_compute_job_internal` overloads and the CHECKs, which the remaining entries build. Recorded rather than silently trimmed.
- **Files modified:** none (scratch list outside the repo)

**2. [Rule 3 - Blocking] census pins the plan did not list**
- **Found during:** Task 3
- **Issue:** `gate-family-meta.test.ts` (listed) and the synthetic logs of `mutation-runner-floors.test.ts` (listed file, more literals than named) needed moving; `drift-check-scripts.test.ts` and `lint-sql-gates.test.ts` took one comment each. All are inside the plan's `files_modified`; no file outside it was touched.

### Judgement calls inside the plan's latitude

- **Retirement note instead of a roster line.** G1's header roster lines are removed; the unknown-kind paragraph says once that the case retired with the kind in Phase 224, because no live strategy-scoped kind is both unlisted and uncounted. The "ALL 19 ARMS EXECUTED" sentinel drops G1 and the clause about the retired kind.
- **Attribution trailers.** The commit tool's attribution reminder asks for trailers; the dispatch brief and the project memory forbid AI attribution, so the three commits carry none.
- **Pre-commit branch assertion:** HEAD was `wt/224-p09` (not protected). The agent-namespace allow-list half was not applied because the orchestrator names this branch; recorded here rather than skipped silently.

### Pre-existing, out of scope

- `src/lib/factsheet/compute.conventions.test.ts`: 2 local float-snapshot failures, not touched by this phase (not re-run here; ignored per the brief).
- Local venv quantstats 0.0.81 against the pinned 0.0.86: 18 local pytest failures in `test_metrics.py` / `test_qstats_gate.py`; not run, unrelated.
- No Docker was needed: every lane and runner step ran on the local pg-lane. CI `sql-tests` on the PR head remains the binding record of the replayed migration on the corpus.

## Known Stubs

None.

## Threat Flags

None. Only test files, a floors file and a CI table moved; no endpoint, auth path or file access was added.

## Self-Check: PASSED

Deleted files absent (`test_allocator_trade_reads.sql`, `test_api_keys_history_reconstruct_marker.sql`); modified files present; commits `71282f83d`, `15210b21f` and `6395a47a4` are ancestors of HEAD; `git rev-list --count 909bd5003..HEAD` printed 3 before this SUMMARY. No STATE.md or ROADMAP.md change.
