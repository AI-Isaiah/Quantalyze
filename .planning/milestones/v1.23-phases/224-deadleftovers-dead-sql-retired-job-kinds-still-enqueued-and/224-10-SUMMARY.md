---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
plan: 10
subsystem: records-and-ship-gate
tags: [dead-leftovers, pr-2, todos, ship-gate, schema-push-pending]
requires: ["224-08", "224-09"]
provides:
  - "TODOS.md no longer carries [169-DEAD-ADMIN-JOBS-RPC], 176-RECONSTRUCT-CAP-MARKER-INERT, [222-FIRST-HOP-SWEEP-CONTACT-SUPPORT] or the retired-kinds enqueue entry"
  - "TODOS.md carries [224-RETIRED-KIND-ROWS], due on or after 2027-01-21 (founder ruling 2026-11-28)"
  - "PR-2 whole-tree gate readings on the tree at 3181de76d (all green except the recorded local-environment failures)"
affects: []
tech-stack:
  added: []
  patterns: ["delete the closed entries in the closing PR and census the pointers"]
key-files:
  created: []
  modified:
    - TODOS.md
  deleted: []
decisions:
  - "The Phase 162 section's count line 'Two items remain' became 'One item remains' (its other item, StrategyGrid's sync-badge gate, is unrelated), so deleting the retired-kinds bullet leaves no stale count."
  - "The new entry sits in a new '## Phase 224 (DEADLEFTOVERS) — routed items' section at the end of TODOS.md, in the heading style the neighbouring Phase 176 to 199 sections use."
status: complete
commits: 1
plan_head_before: 3e2535e45396c038762fe8a42b5ccf078f6007f4
plan_head_after: 3181de76dc061ee42bdd7d7256c24e83b9c7a78b
actuals:
  tokens: 4000
  tasks: 2
  commits: 1
---

# Phase 224 Plan 10: Records, whole-tree gate and the pending schema push Summary

TODOS closes four entries and books the one later retired-kind-rows change; PR-2's whole-tree gate is green on the tree. Task 3, the blocking schema push (census re-take, merge, `apply-test` and `apply` run ids, TEST and PROD catalogue reads), is PENDING WITH THE ORCHESTRATOR. This executor touched neither PROD nor TEST.

Commit counting: `commits: 1` counts the task commits measured from the ledger (Task 1 `3181de76d`; Task 2 is a gate run and edited nothing). The SUMMARY's own docs commit follows it and is not counted in `plan_head_after`.

## Task 1 (tracer): records. Commit 3181de76d

Deleted whole (heading and every sub-bullet), by line range, verified against the diff (1 insertion, 47 deletions before the new entry):

- `[222-FIRST-HOP-SWEEP-CONTACT-SUPPORT]` (INT-01, closed by plan 08 Task 4)
- `[169-DEAD-ADMIN-JOBS-RPC]` (DEAD-01)
- the entry headed "Retired job kinds still carry a live daily enqueue that has fired nothing since 2026-06-14" (its `compute_analytics` half closes here; its `poll_positions` half is not acted on, per F-8)
- `176-RECONSTRUCT-CAP-MARKER-INERT` (DEAD-04)

`[164.5-STALE-GENERATED-TYPES]` and `176-INERT-LEFTOVERS` were already deleted in PR-1 (plans 05 and 07).

Added `[224-RETIRED-KIND-ROWS]` (booked 2026-11-28, founder ruling "Block it, delete later (Recommended)"). It names the three registry rows (`compute_analytics`, `reconstruct_allocator_history`, `refresh_allocator_equity_daily`), the extractor `delete:` class in `scripts/extract-reference-inserts.mjs` (`SELF_TEST_KINDS_FLOOR` moves), the two Phase 176 kinds' CHECK entries and their two partial unique in-flight indexes, the 2027-01-21 trigger with its retention arithmetic, and the close condition (the migration applied to PROD).

Census, run in the worktree:

```
git grep -nE '169-DEAD-ADMIN-JOBS-RPC|176-INERT-LEFTOVERS|176-RECONSTRUCT-CAP-MARKER-INERT|164\.5-STALE-GENERATED-TYPES|222-FIRST-HOP-SWEEP-CONTACT-SUPPORT|Retired job kinds still carry a live daily enqueue' -- . ':!.planning' ':!CHANGELOG.md'
(no output)
grep-exit=1
```

Acceptance counts: `224-RETIRED-KIND-ROWS` 1, `2027-01-21` 1, `222-FIRST-HOP-SWEEP-CONTACT-SUPPORT` 0, the three INT-01 phrases 0, `contact support` 0 in TODOS.md. `verify-plan-anchors.mjs` on this plan: exit 0, 3 claims checked.

Deleted-file check after commit: no files deleted by the commit.

## Task 2: PR-2 whole-tree gate (tree at 3181de76d, working tree clean)

Branch base: `3e2535e45` (plans 01 to 09). `origin/main` is 2 commits ahead (`992cdbc15` Phase 262 PR-2, `f4d11cdf3` Phase 259); neither touches `supabase/migrations/**`. Gates were run on this tree as dispatched, not on a rebase onto those two commits. The orchestrator's pre-merge rebase (step 3) must re-read floors if the rebase moves any of them.

| Gate | Result |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | exit 0 |
| `npm run lint` | exit 0 (planning hygiene rules 1, 6, 7 OK) |
| `npx vitest run` | `Test Files  1 failed \| 1308 passed \| 20 skipped (1329)`, `Tests  2 failed \| 28519 passed \| 313 skipped (28834)`. The 2 failures are the known local float snapshots, `compute.conventions.test.ts` fixture B and fixture C (D-36 frozen byte-identity). Every other file passed, including `mutation-runner-floors` (floors not stale). |
| pytest FULL with coverage | `19 failed, 18178 passed, 104 skipped, 2 xfailed`; `Required test coverage of 80% reached. Total coverage: 95.13%`. 18 of the 19 are the known venv quantstats 0.0.81 vs 0.0.86 failures (`test_metrics.py` x17, `test_qstats_gate.py` x1; includes `test_rank05_quantstats_pin_is_still_0_0_86`). The 19th, `test_csv_validation_off_event_loop_170_1.py::test_legacy_route_keeps_the_loop_responsive_during_a_slow_validation`, is a load-sensitive timing test: the pytest run shared the machine with a full vitest run, and the file re-run alone gave `7 passed`. |
| mypy strict (CI command) | `Success: no issues found in 150 source files` |
| `node scripts/mutation-runner/run.mjs` FULL | exit 0. `scope: FULL 101/101 annotated files`; `coverage: files 101/128`; `arms: 1118/1118/0`; `biting: 1118`; `lane-invocations: 1118` (tallies agree); `lane-blocked: 0 file(s)`; `lane-probe: pg_cron AVAILABLE`; `✅ No defects. Every annotated arm bit its own arm first.` |
| `extract-reference-inserts.mjs --audit` | `audit OK: 23 entr(ies), 20 file(s), 8 table(s), 24 statement(s)`; `audit C5 OK: 6 update statement(s) ... 0 unaccounted`; `grep -c FAILED` prints 0 |
| `extract-reference-inserts.mjs --self-test` | `self-test OK: 67 kinds, red+green each.` |
| `npm run schema:functions:check` | `SQL function snapshot is current (148 functions).` DRIFT-05 gate (a): baseline 150 vs replay 148, agree with 2 ratcheted disagreements carried. |
| `baseline-content-drift-check.mjs` | exit 1 with exactly the one expected finding: `DRIFT first_hop_enqueue_sweep/0` (the body plan 08 Task 4 redefines, INT-01; clears at the bot re-dump). `MATCH 146, DRIFT 4, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; 3 allowlisted rows (`check_fan_in_ready/1`, `reject_sentinel_writes/0`, `retention_delete_guard/0`); `findings 1`. No other finding. |
| `lint-migration-data-dependence.mjs` | `83 refusal(s), 83 allowlisted, 0 NEW.` |
| `lint-sql-gates.mjs --self-test` then scan | `self-test OK: 7 rules, red+green each.`; `scanned 128 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).` |
| `check-workflow-size.mjs` | `workflow-size: OK, 18 file(s) at or under the 460800-byte ceiling; largest ci.yml at 406544 bytes.` |
| `verify-plan-anchors.mjs --pending` | `claims: 31 checked`, `OK: 9 plan file(s), no stale claims.` |

Migration timestamp: PR-2's `20261128210000_deadleftovers_drop.sql` vs the newest on origin/main `20261128120000_compute_job_seed_hold.sql` (and `20261127220100` before it). The 6 open PRs (`gh pr list --state open`) add no migration (`git diff --name-only origin/main...origin/<head> -- supabase/migrations` empty for every one). `20261128210000` sorts last.

Caller re-census (plan 07 Task 3 symbol set, `-- src analytics-service ':!*.md'`), 4 hits, all accounted for:
- `analytics-service/tests/test_legacy_allocator_jobs_retired.py:214` (`report_orphaned_capped_reconstructs`) and `:219`, `:220` (`services.trade_read_store`): removal pins asserting the names are gone.
- `analytics-service/tests/test_okx_close_precision.py:146`: a lineage docstring naming `opening_agrees`.

`git grep -nw get_admin_compute_jobs -- src scripts analytics-service supabase/tests`, 9 hits, none a caller:
- lineage comments: `src/app/api/admin/compute-jobs/route.ts:88`, `route.test.ts:7`, `supabase/tests/test_compute_jobs_rpc_error_clear_and_fanin.sql:7`, `scripts/baseline-content-drift-check.mjs:432` (the floor-lowering note naming the dropped function)
- the `NAME_SET_RATCHET` `baseline-only` row: `scripts/dump-sql-functions.ts:405`
- removal pins: `analytics-service/tests/test_legacy_table_not_named.py:45` (the ban list), `supabase/tests/test_deadleftovers_drop.sql:33`, `:41`, `:44`, `:48`, `:50` (ARM D1, the gate that asserts the function is absent)

## Task 3: [BLOCKING] schema push. PENDING WITH THE ORCHESTRATOR

Not attempted. The orchestrator owns, in this order: (1) PR-1 merged and its Railway and Vercel deploys live; (2) migration-reviewer and rls-policy-auditor clean (SC-5); (3) PR-2 rebased on current origin/main (it is 2 commits behind at the time of this SUMMARY), `<TS>` still last, floors re-read if main moved, VAC-04 acknowledging `first_hop_enqueue_sweep/0` with the matching `prod-body-ack:` pragma (HALT if PROD's hash differs); (4) immediately before merge, on PROD via the Supabase MCP with the marker query first: census Q5, Q6 and Q8 plus the count of rows equal to the old sweep sentence; (5) the `apply-test` and `apply` run ids for the merge SHA; (6) TEST and PROD catalogue reads, marker first (four absences, kept `compute_analytics` registry row, the sweep body with the contact-form sentence and no `contact support`, SECURITY DEFINER, owner-only EXECUTE, 0 rows equal to the old sentence, Q8 equal to the pre-merge non-exact count); (7) the post-re-dump records PR that deletes the two `baseline-only` `NAME_SET_RATCHET` rows.

The orchestrator's readings belong here when taken. Placeholders, none filled by this executor:

- PR-1 deploy: #1429 merged as 9012cfb2 (v0.133.123.0); Railway (both services) SUCCESS on that commit; Vercel status success.
- migration-reviewer: 0 MEDIUM+ on the migration at 909bd5003 (its one MEDIUM was the corpus precondition plan 09 closed) and 0 findings on the fixer delta; rls-policy-auditor: 0 MEDIUM+ (recorded in 224-REVIEW-PR2.md).
- VAC-04 on the PR-2 head 55df2149b: `first_hop_enqueue_sweep/0 DRIFTS from PROD (snapshot 43a75596… vs prod 5cc6183b61dc6dea57aae1cf10d6694e74f5c257c23e8c2438b35a2951ebf905, 2 differing line(s)) — acknowledged by a matching '-- prod-body-ack:' pragma.` The PROD hash equals the ack.
- Pre-merge re-take (2026-11-28 21:55Z), marker line naming PRODUCTION: Q5 `compute_analytics` rows 0; Q6 trade-read rows 0; Q8 "contact support" rows 0, exact old sentence 0; ledger tip 20261128120000. TEST (marker names TEST), 21:40Z: Q5 0, Q6 0, Q8 0, tip 20261128120000.
- PR-2 #1436 merged as 07fd2c9c (v0.133.127.0). Supabase Migrate run 46194005679: `apply-test` success (job 141130981845), `apply` success (job 141131143856), re-dump pushed as v0.133.127.1 (b0b33a481).
- Post-apply catalogue, marker first, identical on TEST and PROD: `get_admin_compute_jobs` and `backfill_api_keys_history_reconstructed_at` absent (0); both trade-read tables NULL by `to_regclass`; 0 marker columns on `api_keys`; neither kind CHECK contains the quoted `'compute_analytics'`, both still contain `'compute_analytics_from_csv'`; `compute_job_kinds` still holds the `compute_analytics` row (1); ledger holds 20261128210000; `first_hop_enqueue_sweep` body carries "use the contact form if this persists." and no "contact support", `prosecdef` true, `search_path=public, pg_catalog`, comment begins "Phase 227 / plan 05 (HEAL-01):", ACL `{postgres=X/postgres}` (owner only); 0 `strategy_analytics` rows hold "contact support". PROD: `enqueue_poll_positions_for_all_strategies` still present (F-8).
- After the re-dump: `baseline-content-drift-check` findings 0; `dump-sql-functions.ts --check` current with 0 ratcheted disagreements once the two Phase 224 `NAME_SET_RATCHET` rows were deleted (records PR).

Ship-time CHANGELOG (orchestrator): name all six closed ids (`[169-DEAD-ADMIN-JOBS-RPC]`, `176-INERT-LEFTOVERS`, `176-RECONSTRUCT-CAP-MARKER-INERT`, `[164.5-STALE-GENERATED-TYPES]`, `[222-FIRST-HOP-SWEEP-CONTACT-SUPPORT]`, the retired-kinds enqueue entry), name F-8 as why the `poll_positions` half is not acted on, and name the new `[224-RETIRED-KIND-ROWS]`.

## Deviations from Plan

- **[Rule 1 - stale count]** The Phase 162 filings section opened with "Two items remain"; deleting the retired-kinds bullet made it false, so it now reads "One item remains" (the correction date in that parenthetical moved from 2026-11-23 to 2026-11-28). One edit in TODOS.md beside the plan's write scope, in the same hunk-neighbourhood and caused by this task's own deletion. Commit 3181de76d.
- **Commit-path note:** the worktree branch is `wt/224-p10`, not in the `agent-*` namespace the generic allow-list expects. The dispatch named this branch and worktree explicitly (manual plan worktree), so only the protected-branch half of the pre-commit assertion applied; it passed (HEAD on `wt/224-p10`, base `3e2535e45` an ancestor).
- No AI attribution trailers were added to the commit (founder rule and this dispatch).

## Known local-environment failures (recorded, not fixed)

- pytest: 18 failures in `tests/test_metrics.py` and `tests/test_qstats_gate.py` (venv quantstats 0.0.81 vs the pinned 0.0.86).
- vitest: 2 float snapshots in `src/lib/factsheet/compute.conventions.test.ts`.
- pytest: 1 timing test (`test_csv_validation_off_event_loop_170_1.py`) failed only under load and passed alone.

## Known Stubs

None.

## Threat Flags

None. TODOS.md text only; no new network, auth or file-access surface.

## Self-Check: PASSED

- TODOS.md edited and committed: FOUND (commit 3181de76d is an ancestor of HEAD).
- Census over tracked text outside `.planning` and `CHANGELOG.md`: empty, exit 1.
- New entry present once: `grep -c '224-RETIRED-KIND-ROWS' TODOS.md` prints 1.

## Task 3 (orchestrator, 2026-11-29)

Done; readings above. Nothing was written to PROD or TEST by hand: the merge was the only push.
