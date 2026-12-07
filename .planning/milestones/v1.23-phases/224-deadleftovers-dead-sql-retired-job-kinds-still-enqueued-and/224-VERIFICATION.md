---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
verified: 2026-11-28T23:10:00Z
status: passed
score: 7/7 must-haves verified (SC-1, SC-5 and the post-apply half of INT-01 closed by the orchestrator's pre-merge and post-apply reads on 2026-11-28/29)
verified_at_sha: 5e8b5941c88207dd71671c023d18323077f73554
drift_subjects:
  - supabase/migrations/20261128210000_deadleftovers_drop.sql
  - supabase/migrations/down/20261128210000-rollback.sql
  - supabase/tests/test_deadleftovers_drop.sql
  - supabase/tests/test_compute_analytics_kind_retired.sql
  - supabase/tests/test_log_audit_event_worker_only_deny.sql
  - supabase/schema/functions/first_hop_enqueue_sweep.sql
  - src/lib/database.types.ts
  - src/__tests__/database-types-functions-have-schema-files.test.ts
  - src/lib/compute-state.ts
  - src/app/(dashboard)/allocations/widgets/lib/widget-data.ts
  - analytics-service/tests/test_legacy_allocator_jobs_retired.py
  - analytics-service/tests/test_legacy_table_not_named.py
  - scripts/mutation-floors.mjs
  - scripts/dump-sql-functions.ts
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "SC-5 / T-224-18: run migration-reviewer and rls-policy-auditor on the PR-2 head and read both verdicts"
    expected: "Both clean (no MEDIUM+). 224-10-SUMMARY.md lists both as 'pending'; nothing in 224-REVIEW*.md or 224-SECURITY.md is either agent's verdict."
    why_human: "These are orchestrator-dispatched agents. The phase goal's SC-5 names them as a merge precondition and no record of either run exists in the repo."
  - test: "Pre-merge, on PROD and TEST, marker query first on each: re-take census Q5, Q6 and Q8 and the equal-sentence count"
    expected: "Q5 `SELECT count(*), count(*) FILTER (WHERE status IN ('pending','running','done_pending_children','failed_retry')) FROM compute_jobs WHERE kind='compute_analytics'` is 0 and 0 on both. Q6 `SELECT (SELECT count(*) FROM allocator_trade_reads), (SELECT count(*) FROM allocator_trade_read_windows)` is 0 and 0 on both. Q8 and `SELECT count(*) FROM strategy_analytics WHERE computation_error = 'Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or contact support if this persists.'` are 0 (a non-zero count is fine for the UPDATE, but record it: the migration's NOTICE must then report the same number)."
    why_human: "The migration deliberately has no data-reading guard (repo lint, shared-TEST schema-only restore), so the zero-row precondition for the CHECK removal and the two table drops is a measurement taken outside the migration. SC-2 says the CHECK removal goes only after that PROD count. The 2026-11-28 census (224-PR2-CENSUS.md) is the first reading; the re-take is a merge-time obligation."
  - test: "Before merge: confirm PR-1's Railway and Vercel deploys are live and VAC-04 on the PR head reports PROD's body hash for first_hop_enqueue_sweep/0 equal to 5cc6183b61dc6dea57aae1cf10d6694e74f5c257c23e8c2438b35a2951ebf905"
    expected: "Same hash. This verifier reproduced the snapshot-side hash (`node scripts/baseline-content-drift-check.mjs`: snapshot=5cc6183b...ebf905, chain=43a75596...8d5c), which equals the migration's `prod-body-ack:` pragma. A different PROD hash means HALT (an out-of-band body), never edit the pragma."
    why_human: "PROD's live body can only be read on PROD; the ack is earned by the VAC-04 log, not by the committed baseline."
  - test: "SC-1, after the migration applies to TEST and then PROD (two reads, marker query first on each): the dead objects are gone"
    expected: "All of: (a) `SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND proname IN ('get_admin_compute_jobs','backfill_api_keys_history_reconstructed_at')` returns 0 rows; (b) `SELECT to_regclass('public.allocator_trade_reads'), to_regclass('public.allocator_trade_read_windows')` is NULL, NULL; (c) `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='api_keys' AND column_name IN ('history_reconstructed_at','history_reconstruct_attempts')` returns 0 rows; (d) `SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.compute_jobs'::regclass AND conname IN ('compute_jobs_kind_check','compute_jobs_kind_target_coherence')` shows no quoted `'compute_analytics'` (the `compute_analytics_from_csv`, `reconstruct_allocator_history`, `refresh_allocator_equity_daily`, `okx_archive_rebuild`, `derive_broker_dailies`, `derive_allocator_equity` kinds still present); (e) `SELECT count(*) FROM compute_job_kinds WHERE name='compute_analytics'` is 1 (founder ruling: the registry row stays); (f) `SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version='20261128210000'` is 1."
    why_human: "SC-1 says 'no longer exists on TEST or PROD after the migration applies'. Nothing is applied yet. The repo-side proof (the pg-lane gate, below) is a local throwaway cluster, not either project."
  - test: "INT-01, after apply on TEST and PROD: read the sweep"
    expected: "`SELECT prosrc, prosecdef, proconfig, obj_description(oid,'pg_proc') FROM pg_proc WHERE oid = to_regprocedure('public.first_hop_enqueue_sweep()')`: body contains 'use the contact form if this persists.' and no 'contact support'; prosecdef true; proconfig carries search_path=public, pg_catalog; comment still begins 'Phase 227 / plan 05 (HEAL-01)'; EXECUTE is held by the owner alone (`aclexplode`). `SELECT count(*) FROM strategy_analytics WHERE computation_error ILIKE '%contact support%'` is 0 on both. The apply log's `INT-01: N strategy_analytics row(s) moved` NOTICE equals the pre-merge equal-sentence count."
    why_human: "Live catalogue and row state on two databases the verifier has no access to."
  - test: "Ship PR-2: CHANGELOG entry and VERSION bump (not yet written; VERSION equals origin/main's 0.133.126.0)"
    expected: "One unified entry, written before the push in the same commit as the VERSION bump, that names all six closed ids (`[169-DEAD-ADMIN-JOBS-RPC]`, `176-INERT-LEFTOVERS`, `176-RECONSTRUCT-CAP-MARKER-INERT`, `[164.5-STALE-GENERATED-TYPES]`, `[222-FIRST-HOP-SWEEP-CONTACT-SUPPORT]`, the retired-kinds enqueue entry), names F-8 as the reason the `poll_positions` half is not acted on, and names the new `[224-RETIRED-KIND-ROWS]`. PR-1's entry (0.133.123.0) already names `[164.5-STALE-GENERATED-TYPES]` and `[176-INERT-LEFTOVERS]` and F-8."
    why_human: "SC-5 requires the CHANGELOG naming at ship; that is the orchestrator's /gsd-ship step. The TODOS.md side is already done (all six entries absent, `[224-RETIRED-KIND-ROWS]` present)."
  - test: "After PROD apply: the bot re-dump of supabase/schema/baseline.sql lands, then the two baseline-only NAME_SET_RATCHET rows in scripts/dump-sql-functions.ts are cleared"
    expected: "`node scripts/baseline-content-drift-check.mjs` goes from 'findings 1' (DRIFT first_hop_enqueue_sweep/0) to 0 and `get_admin_compute_jobs` and `backfill_api_keys_history_reconstructed_at` leave `baseline.sql`. Until then the drift check is red by construction; founder policy counts a stale-baseline drift red as green."
    why_human: "Depends on the PROD apply and a separate reviewed act (re-dump PRs are pre-authorized)."
---

# Phase 224: DEADLEFTOVERS Verification Report

**Phase Goal:** Dead SQL, the retired `compute_analytics` job family's leftover enqueue and kind rows, and inert plumbing are removed, so nothing in the repo looks alive that is not.
**Verified:** 2026-11-28 at `5e8b5941c` (branch `gsd/phase-224-deadleftovers`, PR-1 merged as `9012cfb2`, PR-2 on the branch and not applied to TEST or PROD)
**Status:** human_needed
**Re-verification:** No, initial verification

Everything the codebase can prove is proven below, and the one result that most needed independent evidence was reproduced by this verifier: the PR-2 SQL gate went RED arm by arm and GREEN at baseline and after restore on a local throwaway cluster. What is not proven is whatever needs a database the verifier cannot reach: the objects' absence on TEST and PROD, the live sweep body, and the two reviewer verdicts SC-5 names. None of the checked evidence contradicts the goal. No FAILED truth, no blocker anti-pattern.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | `get_admin_compute_jobs` no longer exists on TEST or PROD after the migration applies; no caller, test or census still names it | HUMAN_NEEDED (repo half VERIFIED) | Migration line 124: `DROP FUNCTION public.get_admin_compute_jobs(integer, integer, text, text, text);` (exact signature, the only overload on both projects per census Q1, no `IF EXISTS`, no `CASCADE`). Verify block fails the apply if any overload remains (lines 412-418). Repo-wide grep (excluding `.planning`) for the name: only applied-migration lineage, the rollback, `baseline.sql` (a PROD dump, clears at the re-dump), `CHANGELOG.md`, four comments (`route.ts:88`, `route.test.ts:7`, `test_compute_jobs_rpc_error_clear_and_fanin.sql:7`, `baseline-content-drift-check.mjs:432`), the removal pins (`test_legacy_table_not_named.py:45`, `test_deadleftovers_drop.sql` ARM D1) and the dated `NAME_SET_RATCHET` row. No call site: `route.ts` reads `compute_jobs_admin` directly (lines 62, 101), not the RPC. Schema snapshot file `supabase/schema/functions/get_admin_compute_jobs.sql` deleted; `database.types.ts` declares no such function (node count below). Absence on TEST and PROD cannot be read here: see human item 4. |
| SC-2 | No daily enqueue creates or tries to create a `compute_analytics` job; the kind is removed from both CHECKs; its registry row stays; `poll_positions` enqueue and `daily_enqueue_tick` untouched (F-8) | VERIFIED (pre-merge count re-take is a listed human item) | Grep of `*.ts *.tsx *.py *.sql *.mjs *.yml` outside migrations for the bare kind `compute_analytics` (not `_from_csv`): no runtime enqueue or kind list; the remainder is comments, docstrings, the retired-kind gates and the Phase 106 guard in `_enqueue_compute_job_internal` (both overloads, intentionally kept per CONTEXT). Migration section 3 re-declares `compute_jobs_kind_check` (16 kinds) and `compute_jobs_kind_target_coherence` without the kind. Verified byte by comparison to `20261026120000` sections 1(b), 1(c) and to the PROD dump (`baseline.sql:2101-2102`): the old lists are 17 kinds and the new list is those 17 minus `compute_analytics`, every other kind and every arm (derive_broker_dailies api_key arm, derive_allocator_equity, okx_archive_rebuild, process_key_long, stitch_composite, both Phase 176 kinds) identical. No later migration declares either CHECK (grep). No `DELETE FROM compute_job_kinds` anywhere in the migration; ARM K4 asserts the row survives. `enqueue_poll_positions_for_all_strategies` and `daily_enqueue_tick` appear in no PR-2 file other than as "not touched" prose; `supabase/schema/functions/` diff names only the three files above. Census Q5 (2026-11-28): 0 rows, 0 non-terminal, 0 days created in 90 on both TEST and PROD. TS lists dropped the kind (`compute-state.ts`, `display-labels.ts`; `compute-state.test.ts:436` pins "no phase"; `status-bridge-side-kinds-drift` floor 9 passes). |
| SC-3 | `managerSideKeyIds`, `excludedManagerSide` and the `"legacy"` `equityCurveSource` deleted with their tests; every cap, marker and orphaned item in `[176-RECONSTRUCT-CAP-MARKER-INERT]` removed or given a live caller; `test_the_d04_inert_helpers_stay` retired or rewritten | VERIFIED | `grep -rn "managerSideKeyIds\|excludedManagerSide"` over `src` and `analytics-service`: no hit. `equityCurveSource` is `z.literal("derived").optional()` (`widget-data.ts:125`), `queries.ts:3062` `equityCurveSource?: "derived"`, `EquityChart.tsx:2243` gates on `=== "derived"`. No persisted carrier of `"legacy"`: only src, tests and CHANGELOG name the field; no migration, SQL, script or seed does; the boundary uses `onInvalid: "empty"`. Python and TS caps and markers (`reconstructCappedKeyIds`, `historyReconstructFailed`, `RECONSTRUCT_JOB_KIND`, `HISTORY_RECONSTRUCT_ATTEMPT_CAP`, `_capture_history_reconstruct_capped`, `report_orphaned_capped_reconstructs`, `sweep_expired_trade_reads`, `readReconstructInFlightKeyIds`, `perp_quote`, `sort_events_stable`, `is_price_gap_holding`, `close_on_or_before`, `gap_holds_the_day`, `opening_agrees`): grep over `*.ts *.tsx *.py *.mjs` finds only the removal pins in `test_legacy_allocator_jobs_retired.py` and one lineage docstring (`test_okx_close_precision.py:146`). `services/trade_read_store.py` absent (`find_spec` pin). `okx_bills_chain.py` and `okx_opening_balance.py` kept, as CONTEXT rules (probe-script importers). `test_the_d04_inert_helpers_stay` is gone; the rewrite is `test_the_d04_helpers_are_gone`. `pytest tests/test_legacy_allocator_jobs_retired.py tests/test_legacy_table_not_named.py`: 7 passed. DB side: both marker columns, `backfill_api_keys_history_reconstructed_at` and both trade-read tables dropped by the migration (verify block checks columns, CHECK, column privileges and a comment-stripped scan of every `public` function body). Baseline (the PROD dump) names the columns only in the table, their comments, two grants and the backfill function, and the tables only in their own DDL, so no unlisted view, policy or function dependant exists. |
| SC-4 | `src/lib/database.types.ts` declares no function the schema lacks, and how it is kept current is written down | VERIFIED | Node reading of the `Functions` block: 82 declared, none missing a `supabase/schema/functions/<name>.sql`; `get_admin_compute_jobs`, `create_allocator_connected_strategy`, `backfill_api_keys_history_reconstructed_at` not declared. Decision written in the file header ("hand-curated partial declaration, not a regeneration target ... kept current by `supabase/schema/functions/` ... a migration that drops a function removes its declaration in the same PR") and in the gate `src/__tests__/database-types-functions-have-schema-files.test.ts`, which has two liveness arms (block found, at least 80 declared) so a layout change cannot pass vacuously. `vitest run` of the gate: passed. No `allocator_trade_read*` or marker column in the types file. |
| SC-5 | Migration passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding, in the one serial lane; the four named TODOS entries deleted and named in the CHANGELOG; F-8 named | HUMAN_NEEDED | Serial lane: timestamp `20261128210000` sorts after the ledger tip `20261128120000` and every other migration on main and open PRs (`ls`; plan 10 re-check). TODOS: `[169-DEAD-ADMIN-JOBS-RPC]`, `[176-INERT-LEFTOVERS]`, `[176-RECONSTRUCT-CAP-MARKER-INERT]`, `[164.5-STALE-GENERATED-TYPES]`, `[222-FIRST-HOP-SWEEP-CONTACT-SUPPORT]` and the retired-kinds entry are absent from `TODOS.md` (grep); `[224-RETIRED-KIND-ROWS]` present. Other review evidence: `224-REVIEW-PR2.md` round 2 and `224-SECURITY.md` (SECURED, 34 of 34 threats closed, audited at this HEAD), deep review 0 MEDIUM+ after one fixer round. Not evidenced: the two agents' verdicts (`224-10-SUMMARY.md`: "pending") and the PR-2 CHANGELOG entry. See human items 1 and 5. |
| SC-6 | PROOF-01: each gate goes RED on pre-fix code or a neutered copy with its named arm first, restored byte-for-byte and GREEN; the drop is preceded by a census of `cron.job` commands and RPC callers | VERIFIED | Reproduced here, `node scripts/mutation-runner/run.mjs --file supabase/tests/test_deadleftovers_drop.sql`: baseline exit 0; arms D1-D5, K1-K4, C1-C3 each `exit 3 RED (identity ok)`; restore exit 0; `arms: 12/12/0`, `biting: 12`, `lane-invocations: 12`; `git status` clean afterwards (the runner mutates scratch copies only). The runner is a narrowed diagnostic and does not enforce floors; the full-run `1128/1128/0` and `FILES_FLOOR=102`/`ARMS_FLOOR=1128` readings are the fixer's (`224-REVIEW-FIX-PR2.md`), not re-run here, and the five floor/parser/lint/meta/drift test files (1523 tests) pass against those values. The gate's own mutation twins are what prove it can fail; the nine arms lifted from the deleted marker gate into `test_log_audit_event_worker_only_deny.sql` (WR-01) keep the coverage of `log_audit_event` and `request_allocator_holdings_sync`. Census: `224-PR2-CENSUS.md` holds marker, `pg_proc` overloads, `cron.job` hits, `prosrc` hits, `pg_views`, kind counts, trade-read counts and the ledger tip for both TEST and PROD, over the full command and body text (regex stated). It found no `cron.job` or view hit, and only the expected Phase 106 guard and the function PR-2 drops in `prosrc`. |
| INT-01 | `first_hop_enqueue_sweep` names the contact form, never "contact support"; rows still holding the old sentence updated by exact match; SQL gate fails on "contact support" | HUMAN_NEEDED for the live reads (repo half VERIFIED) | `diff` of the migration's `$sweep$` body against `20261124120400`'s: the only difference is the `c_named_state_copy` literal's tail (`or contact support if this persists.` to `or use the contact form if this persists.`). The tail is byte-equal to the ELSE arm of `computation_error_copy` (`20261125212222`, line 153) and to `csv-finalize/route.ts:2028`. No later migration defines the sweep (grep: two files name it). `CREATE OR REPLACE` keeps OID, owner, ACL and COMMENT; the verify block asserts one overload, SECURITY DEFINER, `search_path = public, pg_catalog`, owner bypass, owner-only EXECUTE and the Phase 227 comment survive. The UPDATE (migration line 384) is byte-equal to the statement arm C3 runs (`cmp` clean on the extracted lines), exact-match, literals only, inside a write-only `DO $int01$` that reports its row count. Gate: arms C1 (body has no "contact support"), C2 (body carries the new sentence), C3 (matched row moves, near-miss untouched under the three real triggers); all three RED-then-GREEN in the run above. No other tracked file outside the old migration, the rollback and the gates names the old sentence. Live body and row state on TEST and PROD: human item 5. |

**Score:** 4/7 truths verified (SC-2, SC-3, SC-4, SC-6). SC-1, SC-5 and INT-01 each have a verified repo half and a post-merge or reviewer half that only the orchestrator can read. No truth is FAILED.

### Deferred Items

None. The only later work, `[224-RETIRED-KIND-ROWS]` (the three registry rows, the extractor `delete:` class, the two Phase 176 kinds' CHECK entries and indexes, around 2027-01-21), is a founder-ruled carve-out of SC-2 and is booked in `TODOS.md`, not a gap.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `supabase/migrations/20261128210000_deadleftovers_drop.sql` | The one migration (560 lines) | VERIFIED | Substantive and complete: drops (functions, tables, columns), two CHECK re-declarations, sweep re-base, exact-match UPDATE, catalogue-only verify. No `CASCADE`, no `IF EXISTS` on the function, table and column drops. First statement `SET LOCAL lock_timeout`. No data-reading guard (`lint-migration-data-dependence`: 0 NEW per plan 10 and fixer reports). Applied to the pg-lane by the gate run above (baseline exit 0). |
| `supabase/migrations/down/20261128210000-rollback.sql` | Manual rollback restoring definitions | VERIFIED (present, 749 lines, self-verifying; not executed here) | States plainly that the five marker values and the UPDATE are not recoverable. |
| `supabase/tests/test_deadleftovers_drop.sql` | Gate with RED-UNDER arms | VERIFIED | 12 arms, all bite (run above). |
| `supabase/tests/test_compute_analytics_kind_retired.sql` | Flipped to assert both CHECKs refuse the kind, registry row exempt | VERIFIED | Lines 93-113 match the quoted literal; file sits in the runner's `unreachable:` class by design. |
| `supabase/tests/test_log_audit_event_worker_only_deny.sql` | The nine kept arms lifted from the deleted marker gate | VERIFIED | 9 arms; the fixer's `--file` run reported 9/9 biting, not re-run here. |
| `src/__tests__/database-types-functions-have-schema-files.test.ts` | DEAD-05 gate | VERIFIED | Passes; liveness-guarded. |
| `analytics-service/tests/test_legacy_allocator_jobs_retired.py`, `test_legacy_table_not_named.py` | Removal pins | VERIFIED | 7 passed; `DROPPED_OBJECTS` names the six objects PR-2 drops. |
| Deleted: `get_admin_compute_jobs.sql`, `backfill_api_keys_history_reconstructed_at.sql` snapshots; `test_allocator_trade_reads.sql`; `test_api_keys_history_reconstruct_marker.sql` | Gates for dropped objects removed | VERIFIED | Absent; floors and anti-skip table moved by measured arithmetic (review round 1 re-summed it). |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| PR-1 code removal | PR-2 drops | No reader of a dropped column or table survives | WIRED | Repo-wide grep for the six dropped names outside migrations: only pins, lineage comments and the sec-005 projection test asserting the projection names no dropped column (`sec-005-api-keys-projection.test.ts:163-172`). |
| Migration CHECK re-declaration | Status-bridge drift test | Newest declaration still parses | WIRED | `status-bridge-side-kinds-drift.test.ts` passes (strategy arm 8 kinds plus `process_key_long`, floor 9). |
| Sweep sentence | `computation_error_copy` ELSE arm | Byte-equal tail | WIRED | See INT-01. |
| New gate | Mutation runner floors | `FILES_FLOOR` 102, `ARMS_FLOOR` 1128, `WAIVED_CEILING` 0 | WIRED | Five floor/parser/lint/meta/drift test files pass (1523 tests). |

### Data-Flow Trace (Level 4)

Not applicable: the phase removes plumbing and changes one fixed literal. The one value that reaches a user (`strategy_analytics.computation_error`) is a fixed `CONSTANT` in the function, never data.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| The migration applies and its verify block passes on a clean lane; each gate arm bites | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_deadleftovers_drop.sql` | baseline exit 0, 12 of 12 arms RED (identity ok), restore exit 0, `git status` clean | PASS |
| DEAD-05 gate, kind-check guard, compute-state, status-bridge drift, sec-005 projection | `npx vitest run` on the five files | 5 files, 99 tests passed | PASS |
| Floors and gate-census pins | `npx vitest run` on mutation-runner-floors, annotation-parser, lint-sql-gates, gate-family-meta, drift-check-scripts, legacyretire-runbook-forms, admin compute-jobs, audit-coverage | 8 files, 1523 passed | PASS |
| Python removal pins | `.venv/bin/python -m pytest tests/test_legacy_allocator_jobs_retired.py tests/test_legacy_table_not_named.py` | 7 passed | PASS |
| Baseline-vs-chain drift | `node scripts/baseline-content-drift-check.mjs` | exit 1, exactly one finding: `DRIFT first_hop_enqueue_sweep/0`, snapshot hash equals the migration's ack | EXPECTED (clears at the post-apply re-dump) |
| Planning hygiene | `node scripts/check-planning-hygiene.ts` | rules 6 and 7 OK | PASS |

### Probe Execution

No `probe-*.sh` declared by the phase and none under `scripts/*/tests/` for it. SKIPPED.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| DEAD-01 | 224-08 | `get_admin_compute_jobs` gone from TEST and PROD; no caller, test or census names it | HUMAN_NEEDED (repo half SATISFIED) | SC-1 |
| DEAD-02 | 224-06, 224-08, 224-09 | Retired `compute_analytics` enqueue and kind rows removed only after the PROD count; `poll_positions` stays | SATISFIED as amended (CHECKs only; row stays by founder ruling "Block it, delete later"); pre-merge count re-take pending | SC-2 |
| DEAD-03 | 224-04, 224-07 | Inert 176 TS leftovers deleted with tests | SATISFIED | SC-3 |
| DEAD-04 | 224-01, 224-02, 224-03, 224-08, 224-09 | Reconstruct caps, markers and orphans removed or given a caller; old pin retired | SATISFIED (DB drops land with the apply) | SC-3 |
| DEAD-05 | 224-05 | Types declare no absent function; keeping-current written down | SATISFIED | SC-4 |
| INT-01 | 224-08, 224-09, 224-10 | Sweep names the contact form; exact-match UPDATE; gate | HUMAN_NEEDED (repo half SATISFIED) | INT-01 row above |

All six IDs appear in at least one PLAN's `requirements`; none is orphaned. `REQUIREMENTS.md` still reads "Pending" for all six and ROADMAP plan boxes are unticked; both are post-merge bookkeeping.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| (changed non-planning files) | - | `TBD`/`FIXME`/`XXX` in the branch's added lines | none found | Debt-marker gate clear. |
| `src/app/(dashboard)/allocations/widgets/lib/widget-data.ts` | 113-124 | Schema comment still says the widget "defaults to the legacy label when absent" and describes "derived vs legacy snapshot history" | Info | The value is gone; the comment says otherwise. Already recorded as PR-1 review IN-01; LOW, recorded in the review only per the TODOS rule. |
| `supabase/schema/functions/get_user_compute_jobs.sql` | 77, 79 | "Please contact support" in user-facing job-error copy | Info | Outside INT-01's scope (the sweep only). Noted, not booked. |
| `supabase/tests/test_deadleftovers_drop.sql` arm C3 | 338-356 | Runs a byte-copy of the UPDATE, so a typo only in the migration's copy would not red it | Info (R2-IN-01) | Closed for the committed state by this verifier's `cmp` (byte-equal) and by the migration's own NOTICE count at apply. |

### Human Verification Required

See the `human_verification` frontmatter (six items, in the order the orchestrator needs them): reviewer verdicts, pre-merge PROD census re-take, PR-1 deploy and VAC-04 hash match, post-apply SC-1 catalogue reads on TEST and PROD, post-apply INT-01 sweep reads, and the PR-2 CHANGELOG plus later re-dump.

### Gaps Summary

No gaps. No criterion fails on evidence. The phase's work is complete in the repo; what is open is process the plan assigns to the orchestrator (plan 10 Task 3, "blocking schema push, pending") and to the founder's pre-authorized re-dump. One thing worth knowing at merge time: this migration is one-way production DDL that auto-applies to PROD once `apply-test` succeeds, with no human gate, and drops five stored marker values that are not recoverable. Merge outside 04:00-05:45 UTC (the positions poll writes `api_keys`).

---

_Verified: 2026-11-28T23:10:00Z_
_Verifier: Claude (gsd-verifier)_

## Post-apply closure (orchestrator, 2026-11-29)

Every human_needed item above was performed. 

- PR-1 deploy: #1429 merged as 9012cfb2 (v0.133.123.0); Railway (both services) SUCCESS on that commit; Vercel status success.
- migration-reviewer: 0 MEDIUM+ on the migration at 909bd5003 (its one MEDIUM was the corpus precondition plan 09 closed) and 0 findings on the fixer delta; rls-policy-auditor: 0 MEDIUM+ (recorded in 224-REVIEW-PR2.md).
- VAC-04 on the PR-2 head 55df2149b: `first_hop_enqueue_sweep/0 DRIFTS from PROD (snapshot 43a75596… vs prod 5cc6183b61dc6dea57aae1cf10d6694e74f5c257c23e8c2438b35a2951ebf905, 2 differing line(s)) — acknowledged by a matching '-- prod-body-ack:' pragma.` The PROD hash equals the ack.
- Pre-merge re-take (2026-11-28 21:55Z), marker line naming PRODUCTION: Q5 `compute_analytics` rows 0; Q6 trade-read rows 0; Q8 "contact support" rows 0, exact old sentence 0; ledger tip 20261128120000. TEST (marker names TEST), 21:40Z: Q5 0, Q6 0, Q8 0, tip 20261128120000.
- PR-2 #1436 merged as 07fd2c9c (v0.133.127.0). Supabase Migrate run 46194005679: `apply-test` success (job 141130981845), `apply` success (job 141131143856), re-dump pushed as v0.133.127.1 (b0b33a481).
- Post-apply catalogue, marker first, identical on TEST and PROD: `get_admin_compute_jobs` and `backfill_api_keys_history_reconstructed_at` absent (0); both trade-read tables NULL by `to_regclass`; 0 marker columns on `api_keys`; neither kind CHECK contains the quoted `'compute_analytics'`, both still contain `'compute_analytics_from_csv'`; `compute_job_kinds` still holds the `compute_analytics` row (1); ledger holds 20261128210000; `first_hop_enqueue_sweep` body carries "use the contact form if this persists." and no "contact support", `prosecdef` true, `search_path=public, pg_catalog`, comment begins "Phase 227 / plan 05 (HEAL-01):", ACL `{postgres=X/postgres}` (owner only); 0 `strategy_analytics` rows hold "contact support". PROD: `enqueue_poll_positions_for_all_strategies` still present (F-8).
- After the re-dump: `baseline-content-drift-check` findings 0; `dump-sql-functions.ts --check` current with 0 ratcheted disagreements once the two Phase 224 `NAME_SET_RATCHET` rows were deleted (records PR).

Status moves from human_needed to passed.
