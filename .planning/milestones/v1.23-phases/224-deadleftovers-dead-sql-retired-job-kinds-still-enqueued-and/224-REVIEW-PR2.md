---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
pr: PR-2
reviewed: 2026-11-28T22:10:00Z
depth: deep
head: 3e2535e45
round_2_reviewed: 2026-11-28T23:55:00Z
round_2_head: fd16dfb6f
round_2_verdict: "no MEDIUM+; WR-01 and SFH M1-M3 closed; 5 new LOW/INFO (R2-IN-01..05)"
diff_base: 9012cfb28 (merge-base with origin/main; origin/main is 2 commits ahead, see IN-07)
files_reviewed: 33
files_reviewed_list:
  - .github/workflows/ci.yml
  - analytics-service/tests/test_resync_draft_dedup.py
  - docs/runbooks/compute-queue.md
  - scripts/baseline-content-drift-check.mjs
  - scripts/dump-sql-functions.ts
  - scripts/mutation-floors.mjs
  - src/__tests__/audit-coverage.test.ts
  - src/__tests__/compute-jobs-kind-check-csv-2026-05-25.test.ts
  - src/__tests__/drift-check-scripts.test.ts
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/lint-sql-gates.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
  - src/__tests__/status-bridge-side-kinds-drift.test.ts
  - src/app/api/admin/compute-jobs/route.ts
  - src/app/factsheet-share/[token]/page.test.tsx
  - src/lib/compute-state.test.ts
  - src/lib/compute-state.ts
  - src/lib/database.types.ts
  - src/lib/display-labels.ts
  - supabase/migrations/20261128210000_deadleftovers_drop.sql
  - supabase/migrations/down/20261128210000-rollback.sql
  - supabase/schema/functions/backfill_api_keys_history_reconstructed_at.sql
  - supabase/schema/functions/first_hop_enqueue_sweep.sql
  - supabase/schema/functions/get_admin_compute_jobs.sql
  - supabase/tests/test_allocator_trade_reads.sql
  - supabase/tests/test_api_keys_history_reconstruct_marker.sql
  - supabase/tests/test_compute_analytics_kind_retired.sql
  - supabase/tests/test_deadleftovers_drop.sql
  - supabase/tests/test_enqueue_internal_destrict.sql
  - supabase/tests/test_first_hop_enqueue_sweep.sql
  - supabase/tests/test_log_audit_event_worker_only_deny.sql
  - supabase/tests/test_sync_status_analytics_scope.sql
severity_scale: "critical = HIGH/CRITICAL, warning = MEDIUM, info = LOW/INFO"
findings:
  critical: 0
  warning: 0
  info: 14
  total: 14
  necessity: 0
status: issues_found
---

# Phase 224 PR-2: Code Review Report

**Reviewed:** 2026-11-28T22:10:00Z
**Depth:** deep
**Files Reviewed:** 32 (the branch's own diff from the merge-base; the other 21 files in `git diff origin/main HEAD` are origin/main's two newer commits showing as reversals, see IN-07)
**Status:** issues_found

## Summary

I reviewed the PR-2 diff: the migration and rollback, the new gate, the rewritten and narrowed gates, the deleted gates, the census and floor moves, the TS kind lists and labels, `database.types.ts`, the function snapshots and the runbook. I traced each floor move back to the arms it removed. I also checked what goes red on main once the migration applies.

**Severity scale.** The frontmatter keeps the GSD keys so the fixer can parse them: `critical` means HIGH/CRITICAL, `warning` means MEDIUM, and `info` means LOW/INFO.

**One MEDIUM (WR-01).** The floors are lowered further than the deletions justify. `test_api_keys_history_reconstruct_marker.sql` was deleted as a whole, as if every arm pinned a dropped object, but 9 of its 27 biting arms pin objects that PR-2 keeps:

- `public.log_audit_event`: it refuses worker-only audit actions and entity types to any caller other than `service_role`, and it has an EXECUTE ACL.
- `public.request_allocator_holdings_sync`: it enqueues no reconstruct job, and its prefetch list leaves out `failed_retry`.

No other gate in `supabase/tests`, `src` or `analytics-service/tests` covers that behaviour. `ARMS_FLOOR` 1143 -> 1118 locks the loss in.

**Measured as correct**, so these are not findings:

- **Floor arithmetic.** The arithmetic matches what was deleted (1143 - 8 - 27 - 1 + 11 = 1118; files 102 - 2 + 1 = 101; anti-skip 627 - 8 - 1 = 618 over 41 terms, re-summed from the ci.yml expression). The problem in WR-01 is which arms were inside the 27, not the sums.
- **Both CHECKs** are re-declared verbatim from `20261026120000` except for `compute_analytics`.
- **TS kind lists** (`FACTSHEET_CHAIN_KINDS`, `COMPUTE_JOB_KINDS`, `COMPUTE_JOB_KIND_LABELS`, `jobPhaseOf`) agree with the new CHECK. The status-bridge drift floor of 9 equals the real count: the strategy arm's 8 kinds plus `process_key_long`.
- **`database.types.ts`** removals match the dropped objects. No reader remains in `src` or `analytics-service` on HEAD or on origin/main.
- **K3** works on the full schema. `compute_jobs` has no BEFORE INSERT trigger, and `kind` is its only NOT NULL column without a default, so the CHECK is what refuses the row.
- **K4** holds on the `sql-tests` lane, because the lane replays the `compute_analytics` registry row (`scripts/restore-test-refdata-allowlist.txt:384`).
- **The restore reference-data leg** still holds after the apply. It refuses a CHECK that admits a kind the registry lacks; the registry now carries one kind more than the CHECK, which is the safe direction.
- **Rollback grants, RLS and FORCE RLS** match `baseline.sql`.
- **The new sweep sentence** contains "contact form", which `SyncProgress` turns into a link.

**Runs on HEAD:**

| Run | Result |
|---|---|
| vitest, 18 files: compute-state, display-labels, status-bridge drift, the kind-check guard, ci-anti-skip contract, mutation-runner-floors, gate-family-meta, audit-coverage, the factsheet-share pages, the database-types gate, drift-check-scripts, lint-sql-gates, the sec-005 projection, check-zod parity, baseline-content-drift-allowlist | 1519 passed |
| pytest, 6 files: legacy-allocator-jobs-retired, migration-108, resync-draft-dedup, dark-path-deleted, legacy-table-not-named, closed-sets | 84 passed, 1 skipped |
| `schema:functions:check` | current: 148 functions, 2 ratcheted |
| `lint-migration-data-dependence` | 0 NEW |
| `baseline-content-drift` | 1 expected finding (IN-05) |

`necessity-review.md` was read. No necessity findings.

## Warnings

### WR-01 [MEDIUM]: The deleted marker gate took 9 biting arms that pin `log_audit_event` and `request_allocator_holdings_sync`, both of which survive PR-2

**Files:**
- `supabase/tests/test_api_keys_history_reconstruct_marker.sql` (deleted; on origin/main GROUP D is at `:600-800`, D5 at `:803-822`, GROUP R at `:824-913`)
- `scripts/mutation-floors.mjs:1410` (`FILES_FLOOR`) and `:3610` (`ARMS_FLOOR`)

**Issue:** The gate had 27 arms. 18 of them pinned objects this migration drops: C1, B1-B12, A1-A3, K1 and F1, which cover the two marker columns, their grants, their CHECK, and the backfill with its grant. The other 9 pin objects that stay:

- **D1, D2, D4, D6, D7.** `public.log_audit_event` (migration `20261014120100`, still the live body: `supabase/schema/functions/log_audit_event.sql:50-55`) refuses these to any caller that is not `service_role`, with SQLSTATE 22023 and no row written:
  - `allocator.equity.%` actions
  - the three worker-only `allocator.holdings.*` actions
  - the `process_key` and `verification_requests_legacy_write` entity types

  The deleted arm messages name the risk: "Any signed-in user could forge the evidence…" and "could inflate the flag-monitor error-rate denominator and silence the alert".
- **D3** is the positive control: an authenticated session can still write `allocator.holdings.sync_requested`.
- **D5** pins the ACL: anon cannot EXECUTE `log_audit_event`, while authenticated and service_role can.
- **R3** proves `request_allocator_holdings_sync` (migration `20261103120000`) enqueues exactly one poll job and no `reconstruct_allocator_history` job.
- **R4** proves that a poll job sitting in `failed_retry` does not make the RPC answer `already_inflight`.

Live code relies on the refusal: `src/app/api/allocator/scenario/commit/route.ts:800-803` says the poll events are service-written because `log_audit_event` refuses them to every other caller.

Coverage measured on HEAD:

- In `supabase/tests`, only `test_log_audit_event_service_ceiling.sql` names `log_audit_event`. It tests the 32 KB ceiling of `log_audit_event_service`, a different function.
- No `src` or `analytics-service/tests` file asserts the deny list.
- `src/__tests__/request-allocator-holdings-sync-queued.test.ts` covers the in-flight prefetch and the disconnect refusal, but neither the no-reconstruct property (R3) nor the `failed_retry` property (R4).

So after this PR, nothing keeps the deny list or the RPC's two properties from being lost to a stale `CREATE OR REPLACE` re-base. That has happened to this exact RPC three times (see the lineage in that TS test's header). `ARMS_FLOOR` 1143 -> 1118 and `FILES_FLOOR` 102 -> 101 record the loss as if the deletions explained it. The LOWERED block at `mutation-floors.mjs` and the plan 09 SUMMARY both describe the two deleted gates as pinning only dropped objects, and that is not true for this file.

**Fix (minimal):** Bring back GROUP D, ARM D5 and GROUP R as a gate file of their own, for example `supabase/tests/test_log_audit_event_worker_only_deny.sql`.

1. Lift the blocks verbatim. Neither group names a marker column: SETUP D and SETUP R insert `api_keys` rows without them, and the deleted header says so ("SETUP R names no M1 column").
2. Give the file the `RED-UNDER-SETUP` entries those arms need: the deleted file's list, which already carries `20261014120100` and `20261103120000`.
3. Keep the arm order D1, D2, D3, D4, D6, D7, D5, R3, R4 and their twins byte-for-byte. Each twin edits `20261014120100` or `20261103120000`, or is a `sql` step.
4. Re-read every census off ONE full mutation run, never summed: `FILES_FLOOR`, `ARMS_FLOOR`, the parser pins (`armsSeen`, `stepsSeen`/`needles.length`, `filesTotal`, `filesAnnotated` and the by-name list), the lint-sql-gates `scanned N file`, the `gate-family-meta` keys and the synthetic logs in `mutation-runner-floors.test.ts`. Expect +1 file and +9 arms.
5. Correct the LOWERED comments so they state which arms left with the dropped objects and which moved.

## Info

### IN-01 [LOW]: H2 and H3 of the sweep gate no longer pin the whole sentence the sweep writes

**File:** `supabase/tests/test_first_hop_enqueue_sweep.sql:173, 325, 364`
**Issue:** H2 and H3 now check only the stem, `left(v_an_error, length(c_stem))`. C1 and C2 in `test_deadleftovers_drop.sql` read the function BODY with `pg_get_functiondef`, not the written row. A body that still declares `c_named_state_copy` but writes a different tail would pass every arm.
**Fix:** In H2 and H3, compare against either full sentence: `v_an_error IN (<20261124120400 sentence>, <20261128210000 sentence>)`. That stays green on both bodies (the mutation lane stops at `20261124120400`, the sql-tests lane replays the new body) and pins the whole string again.

### IN-02 [LOW]: The new `RETIRED_PRIOR_KINDS` exemption skips the kind but never asserts it is gone

**File:** `src/__tests__/compute-jobs-kind-check-csv-2026-05-25.test.ts:60-62, 138-139`
**Issue:** From `20261128210000` on, `compute_analytics` is skipped rather than asserted absent. K1 of the new gate covers the catalogue, so nothing is unguarded. The static guard is simply one-sided.
**Fix (optional):** At and after `retiredAt`, add `expect(body).not.toMatch(new RegExp(\`'${kind}'\`))`.

### IN-03 [LOW]: The D5 column-privilege check in the new gate only looks at `authenticated`

**File:** `supabase/tests/test_deadleftovers_drop.sql:135-139`
**Issue:** The migration's own verify block counts a privilege held by any grantee on the two dropped names. The gate counts only `cp.grantee = 'authenticated'`. Once both columns are gone this cannot matter, because the D5 column check runs first.
**Fix (optional):** Drop the `grantee` filter so the check matches the verify block.

### IN-04 [INFO]: Two dated comments now overstate how the registry and the kind CHECK line up

**Files:** `scripts/restore-test-from-baseline.sh:389-397`, `scripts/restore-test-refdata-allowlist.txt:346-352`
**Issue:** Both still say the latest `compute_jobs_kind_check` is `20261026120000` and that it admits exactly the registry's 17 kinds. After this migration the CHECK admits 16 and the registry holds 17. The leg only refuses CHECK-not-in-registry, so that direction is still safe. Both comments say to re-derive rather than trust them.
**Fix:** Add a dated note naming `20261128210000` and the intended 16-vs-17 asymmetry (founder ruling, registry row kept).

### IN-05 [INFO]: baseline-content-drift stays red with one finding until the post-apply re-dump

**File:** `supabase/schema/functions/first_hop_enqueue_sweep.sql`
**Issue:** `baseline-content-drift: findings 1` (`DRIFT first_hop_enqueue_sweep/0`). That is expected: no allowlist row was added, and it clears at the re-dump, together with the two `NAME_SET_RATCHET` rows in `scripts/dump-sql-functions.ts:395-412`. The re-dump PR must delete those two rows.
**Fix:** None in this PR. Track it in the re-dump PR.

### IN-06 [INFO]: Retiring G1 departs from CONTEXT's "move the fixture to a live kind", and the departure is justified

**File:** `supabase/tests/test_sync_status_analytics_scope.sql` (G1 removed)
**Issue:** CONTEXT says fixtures move to a live strategy-scoped kind that keeps the test's meaning. G1 was retired instead. No live kind can stand in:
- Every strategy-carrying kind is now classified as side, chain or stitch, and `status-bridge-side-kinds-drift.test.ts` enforces that.
- S5 (`stitch_composite`) and G3 (`compute_analytics_from_csv`) carry G1's exact mutation class: adding a kind to the side list.

The ratchet drop of 1 is explained.
**Fix:** None. The orchestrator's resolution should be recorded in the phase log.

### IN-07 [INFO]: The branch is 2 commits behind origin/main

**Issue:** origin/main carries #1431 and #1432 on top of the merge-base `9012cfb28`. `git merge-tree` is clean, and neither commit touches job kinds, the dropped objects, `FACTSHEET_CHAIN_KINDS` or any census pin. `git diff origin/main HEAD` therefore shows 21 unrelated files as reversals.
**Fix:** Rebase before the single CI run, as the ship process already requires.

### IN-08 [INFO]: A tracked SQL comment cites a planning artifact instead of a file

**File:** `supabase/tests/test_compute_analytics_kind_retired.sql:19-20`
**Issue:** "plan 08's gate pins that the row is still there". A reader of the repo cannot resolve "plan 08".
**Fix:** Name `supabase/tests/test_deadleftovers_drop.sql` ARM K4.

### IN-09 [INFO]: The TODOS deletions and the new dated entry are not in this diff yet

**Issue:** Four entries are still in `TODOS.md`: `[169-DEAD-ADMIN-JOBS-RPC]`, `176-RECONSTRUCT-CAP-MARKER-INERT`, `[222-FIRST-HOP-SWEEP-CONTACT-SUPPORT]` and the retired-kinds entry. The `224-RETIRED-KIND-ROWS` (2027-01-21) entry is not there yet. Plan 10 Task 1 owns both. A census of the six closed ids outside `TODOS.md`, `.planning` and `CHANGELOG.md` prints nothing.
**Fix:** None here. Confirm in plan 10.

---

_Reviewed: 2026-11-28T22:10:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

---

## Round 2 (re-review after fixer round 1)

**Re-reviewed:** 2026-11-28T23:55:00Z
**Head:** `fd16dfb6f` (fix range `dcf6b02b0..fd16dfb6f`, six commits: `8e84a7ed8`, `e790ec35b`, `5585c6e55`, `0ec7ed4a0`, `34dac8d8e`, `fd16dfb6f`)
**Depth:** deep
**Scope:** the fix diff, `git diff dcf6b02b0 fd16dfb6f -- . ':!.planning'`. It touches **9** files, not the 10 the brief stated. I also made a sanity pass over `git diff origin/main...HEAD -- . ':!.planning'` (34 files).
**Verdict:** **no MEDIUM or higher.** WR-01 and SFH M1, M2 and M3 are closed. Five new LOW/INFO items are below, and none blocks.

### Fix-by-fix verification

**WR-01: CLOSED.** `supabase/tests/test_log_audit_event_worker_only_deny.sql`:

- **The body is byte-faithful.** `diff` of new lines 67-371 against the deleted file's lines 600-904 on `origin/main` differs on exactly one line: the closing `RAISE NOTICE`, which now names the new file and reads `D1 through R4`.
- **These are the right arms.** They are GROUP D (D1-D4, D6, D7), ARM D5 and GROUP R (R3, R4). Every one pins `public.log_audit_event` or `public.request_allocator_holdings_sync`, which PR-2 keeps. Both are still at their latest definitions: `20261014120100` and `20261103120000` are the last migrations that define them. The migration under review touches neither.
- **No hidden earlier state.** The deleted file's lines 116-600 contain no `set_config`, `SET`, `CREATE`, temp table or GUC that GROUP D or GROUP R relied on. Every `request.jwt.claims` setting the lifted arms need is set inside their own blocks.
- **The setup omission is safe.**
  - The `RED-UNDER-SETUP` list differs from the deleted file's by exactly one entry, `20261014120000_api_keys_history_reconstruct_marker.sql`. I compared the two lists item by item.
  - `history_reconstruct` appears in the new gate only in its comments, at lines 2 and 6. No twin `find` or `replace` names a marker column.
  - `20261014120100` and `20261103120000` name the marker only in comments.
  - The one other thing `20261014120000` defined was an older `request_allocator_holdings_sync` body, which `20261103120000` replaces anyway.
- **Ran it myself.** `node scripts/mutation-runner/run.mjs --file supabase/tests/test_log_audit_event_worker_only_deny.sql` gave baseline exit 0, then D1, D2, D3, D4, D6, D7, D5, R3 and R4 each `exit 3 RED (identity ok)`, then restore exit 0. Tallies: `arms: 9/9/0`, `biting: 9`, `lane-invocations: 9`, `No defects in the narrowed scope`.

**SFH M1: CLOSED, with the fixer's stated limitation confirmed and rated LOW (R2-IN-01).**

- **The migration change is sound.** The UPDATE now sits in `DO $int01$`, which runs it, reads `ROW_COUNT` and emits a NOTICE. The block reads no row and raises nothing. Measured on this tree:
  - `lint-migration-data-dependence`: `83 refusal(s), 83 allowlisted, 0 NEW`.
  - `extract-reference-inserts --audit`: `audit OK` and `C5 OK: 6 update statement(s) ... 0 unaccounted`. C5 scope traces writes inside a DO body too.
- **The literals were compared three ways, by script.** The byte-copy blind spot only matters if a literal is wrong in both copies, so I compared every copy:
  - **Old sentence:** the migration's `WHERE` and C3's `c_old` both equal `c_named_state_copy` in `20261124120400_first_hop_enqueue_sweep.sql:181-182`.
  - **New sentence:** the UPDATE's `SET`, the self-verify `position(...)` literal and C3's `c_new` all equal the new sweep constant at `20261128210000:207-208`.
  - **Old against new:** the two sentences differ only in `contact support` -> `use the contact form`.
  - The UPDATE in the migration and in C3 is byte-equal.
- **C3 bites.** My own `--file` run of `test_deadleftovers_drop.sql` gave baseline exit 0, all 12 arms D1-D5, K1-K4, C1, C2, C3 `exit 3 RED (identity ok)`, and restore exit 0. Tallies: `arms: 12/12/0`, `biting: 12`, `lane-invocations: 12`.
- **C3 has not run on the full-schema `sql-tests` lane** (no Docker, here or in the fixer's round). I read its seed against `baseline.sql` and found no concrete refusal:
  - `strategies` has no AFTER INSERT trigger that pre-creates a `strategy_analytics` row, so there is no unique clash.
  - `guard_strategies_publish_transition` only blocks `status='published'`.
  - `strategy_analytics` CHECKs allow `failed` with both `computation_error_*` markers NULL.
  - The `auth.users` + `profiles ... ON CONFLICT (id) DO UPDATE SET role` seed is the idiom already used by the green `sql-tests` files `test_allocator_equity_derived_rls.sql` and `test_bridge_outcomes_decision_delete_cascade.sql`.

**SFH M2: CLOSED.** I re-ran `node scripts/baseline-content-drift-check.mjs` on this tree. It printed `functions compared 150 — MATCH 146, DRIFT 4, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `allowlisted rows 3 — check_fan_in_ready/1, reject_sentinel_writes/0, retention_delete_guard/0` and `findings 1` (`DRIFT first_hop_enqueue_sweep/0`). The corrected comment at `scripts/baseline-content-drift-check.mjs:437-445` matches that output word for word.

**SFH M3: CLOSED.**

- **The guard is now exact.** `position('(kind = ''derive_broker_dailies''::text) AND (api_key_id IS NOT NULL)' IN v_coherence)` matches the arm's rendered form. The kind-list arm renders as `kind = ANY (ARRAY[...])`, so it cannot satisfy the guard.
- **It passes on a clean apply.** My `--file` run applied the unmodified migration, self-verify included, with no error.
- **The sibling LIKE guards are not vacuous in the same way.** `'%okx_archive_rebuild%api_key_id IS NOT NULL%'` and `'%derive_allocator_equity%allocator_id IS NOT NULL%'` name kinds that appear in exactly one arm of the CHECK each, not in the strategy kind list (`20261128210000:170-186`). Dropping either arm removes the kind name, so its guard fires.

**Floors and censuses: CONFIRMED.**

- **Static parse.** `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 102/129`, `arms: 0/1128/0`, `No static defects`. Per file: `test_deadleftovers_drop.sql: 12 prose / 12 twin(s)` and `test_log_audit_event_worker_only_deny.sql: 9 prose / 9 twin(s)`.
- **Floors.** `scripts/mutation-floors.mjs` holds `FILES_FLOOR = 102` (`:1410`), `ARMS_FLOOR = 1128` (`:3612`) and `WAIVED_CEILING = 0`.
- **Vitest.** `mutation-runner-floors`, `mutation-annotation-parser`, `lint-sql-gates`, `gate-family-meta`, `drift-check-scripts`, `critical-regressions` and `compute-jobs-kind-check-csv-2026-05-25`: 7 files, 1491 passed. `contracts/ci-anti-skip-gate.contract.test.ts`: 33 passed.
- **Lints.** `lint-sql-gates`: `scanned 129 file(s); 0 finding(s)`. `lint-app-guc`: `findings 0`.
- **No ci.yml anti-skip row.** Neither new gate declares a sentinel, so neither needs a row in the ci.yml anti-skip table.

**Whole-PR sanity pass.**

- **No surviving reference to a dropped object.** Outside lineage comments and absence pins, `analytics-service/` and `src/` name none of the dropped objects (`history_reconstruct*`, `allocator_trade_read*`, `trade_read_store`, `get_admin_compute_jobs`).
- **Nothing in `baseline.sql` depends on a dropped object** other than the objects themselves (the backfill body and the two tables), so the non-CASCADE `DROP COLUMN` and `DROP TABLE` statements cannot be blocked by a view or another function.
- **The ci.yml anti-skip edit is arithmetically right**: 42 -> 41 sentinels and 627 -> 618 arms. The contract test passes.

**Not run, stated plainly:**

- the FULL mutation corpus (only the two touched gates were run with `--file`);
- the `sql-tests` full-schema lane (no Docker);
- pytest.

CI's `sql-mutation` FULL and `sql-tests` are the runs that settle these.

### Round 2 Info (LOW/INFO; recorded here only, per the TODOS rule)

#### R2-IN-01 [LOW]: C3 cannot catch a literal typo that exists only in the migration's copy of the UPDATE

**File:** `supabase/tests/test_deadleftovers_drop.sql:332-372`, `supabase/migrations/20261128210000_deadleftovers_drop.sql:379-387`
**Issue:** This is the fixer's own stated limitation, and it is confirmed. C3 runs a byte-copy of the statement. The three-way comparison above shows every literal correct today, and an applied migration cannot drift afterwards, so the exposure exists only before the merge and only if someone edits the migration's copy alone.
**Fix (optional):** Until merge, a vitest that extracts both UPDATE lines and asserts they are equal. Or accept it as is: after merge the migration's NOTICE is the only signal, and on PROD it should read `0 row(s)` per the Q8 census.

#### R2-IN-02 [LOW]: C3's near-miss half has no twin that proves it bites

**File:** `supabase/tests/test_deadleftovers_drop.sql:368`
**Issue:**
- **What the twin covers.** It adds a NOT VALID CHECK, which makes the UPDATE raise and reddens C3 through `v_err`.
- **What it leaves unproven.** A widened `WHERE` (a `LIKE` prefix, or `rtrim`) would move the near-miss row. No twin demonstrates that `v_near IS DISTINCT FROM c_old || ' '` catches it, because the statement lives in the gate file and the twin edits only the environment. `v_rows < 1` (rather than `<> 1`) also lets an extra matched row through, but the near-miss assertion covers that case.

**Fix (optional):** None needed for ship. If wanted, a second `sql` twin could pre-insert a third row holding the old sentence with different trailing text and assert it stays. That would still not mutate the statement itself.

#### R2-IN-03 [INFO]: The FILES_FLOOR MEASURED note still says the drop gate has 11 sections

**File:** `scripts/mutation-floors.mjs:1409`
**Issue:** The note reads `test_deadleftovers_drop.sql: sections 11 / ... / biting 11`. That was true for the run it records, which preceded C3. The ARMS_FLOOR block at `:3611` records the 1127 -> 1128 raise for C3, so the corpus as a whole is described correctly, but a reader of the FILES block alone sees a stale count.
**Fix (optional):** Append `(12 after C3, see ARMS_FLOOR)` to that line.

#### R2-IN-04 [INFO]: IN-07 is stale; a merge with origin/main now conflicts in `TODOS.md`

**Issue:**
- **What moved.** origin/main has moved to `07e663aa5` (#1434, on top of #1428). Its non-planning delta is `CHANGELOG.md`, `TODOS.md`, `VERSION` and `package.json`.
- **The conflicts.** `git merge-tree --write-tree origin/main HEAD` now reports CONFLICT in `TODOS.md` and in `.planning/ROADMAP.md`.
- **Round 1 is out of date.** Round 1's "`git merge-tree` is clean" no longer holds.

**Fix:** Rebase before the single CI run, which the ship process already requires, and resolve the `TODOS.md` hunks so that both PR-2's deletions and #1434's edits survive.

#### R2-IN-05 [INFO]: Two applied migrations still name the retired gate file in comments

**Files:** `supabase/migrations/20261014120100_log_audit_event_deny_worker_only_actions.sql:195`, `supabase/migrations/20261103120000_request_allocator_holdings_sync_no_reconstruct.sql:71`
**Issue:** Both point readers to `test_api_keys_history_reconstruct_marker.sql`, whose surviving arms now live in `test_log_audit_event_worker_only_deny.sql`. Both migrations are applied and immutable. The fixer noted `:71`; `:195` is the second instance.
**Fix:** None in the migrations. Optionally, `docs/sql-gate-lineage.md` could record the move.

### Round 1 count correction

Round 1's frontmatter said `info: 8`, but its body lists nine items, IN-01 through IN-09. The updated frontmatter counts nine. The counts are now **critical 0, warning 0 (WR-01 resolved), info 14** (IN-01..IN-09 plus R2-IN-01..R2-IN-05), total 14. IN-07 stays listed, superseded by R2-IN-04.

---

_Round 2 reviewed: 2026-11-28T23:55:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Migration-reviewer and rls-policy-auditor verdicts (orchestrator record, 2026-11-28)

- migration-reviewer at 909bd5003: 0 CRITICAL, 0 HIGH, 1 MEDIUM, 3 LOW. The MEDIUM was a merge precondition on the corpus (the gates contradicting the migration), closed by plan 09 at 3e2535e45. LOW line 164 (the persisted CHECK comment misnamed the Phase 176 kinds) was fixed in e2702ffcd, before any apply.
- rls-policy-auditor at 909bd5003: 0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW. No leak scopes.
- migration-reviewer re-review of the fixer delta (909bd5003..fd16dfb6f, migration only): 0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW. `lint-migration-data-dependence` reports 0 NEW and `extract-reference-inserts --audit` is OK.
