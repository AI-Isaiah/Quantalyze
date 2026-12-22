---
phase: 294-keyremoval
plan: 05
subsystem: database
tags: [postgres, supabase, plpgsql, security-definer, tombstone, draft-sweep, gdpr, sql-gate, mutation-runner]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "plan 02 _tombstone_api_key and the tombstone CHECKs, plan 03 _api_key_feeds_strategy (the KEY-03 link predicate), plan 04 the migration with STEP 10-12 above the verify block"
provides:
  - "public._api_key_has_history(uuid) RETURNS boolean: private STABLE predicate (key-mode csv_daily_returns, api_key_nav_marks, allocator_equity_derived key_inputs:<id>); no API role holds EXECUTE (STEP 13)"
  - "public.delete_api_key_if_unreferenced(uuid) re-based on 20260602183000: owner gate byte-identical; a strategy-linked key (strategies or any strategy_keys row) and an existing tombstone are left alone; a key with history is tombstoned through _tombstone_api_key, a history-free key is still hard-deleted; returns 1 or 0 (STEP 14)"
  - "public.cleanup_abandoned_wizard_drafts() re-based on 20260713120000: steps 1 and 2 byte-identical (0 removed lines, measured), step 3's hard delete excludes keys with history, new step 4 tombstones them; swept_keys counts both (STEP 15)"
  - "public.sanitize_user(uuid) re-based on 20261201150000 with ONE added statement ahead of the api_keys delete: the subject's allocator_holdings go first, so erasure no longer fails 23503 on the RESTRICT holdings foreign key (STEP 16, D-02-1)"
  - "tombstone gate 41 -> 56 arms, all biting; orphan-sweep gate Case A split and Case G re-based as a tombstone case"
affects: [294-06, 294-07, 294-08, 294-12]

actuals:
  tokens: 24400
  tasks: 3
  commits: 3
plan_head_before: 5e37a43a0be0dbd467830755f67cf7e8b10d7967
plan_head_after: 2777edbd72c502a45a6710e04467a5a7b1dd02c9
commits: 3

tech-stack:
  added: []
  patterns:
    - "a lifecycle branch decided under a row lock: the sweep's owner gate moved into SELECT ... FOR UPDATE on the key row, then the link predicate, then the history branch, then delete or tombstone (the shipped body was one statement)"
    - "re-base proof by diff: the shipped body is extracted mechanically and `diff old new | grep -ac '^<'` prints 0 for the cron and for sanitize_user"
    - "a twin that needs a second arm to flip (the cron's two edits) so the history-free arm, not the history arm, names it first"
    - "an arm whose twin would be pre-empted by an earlier arm is placed BEFORE it (KD-SWEEP-NO-ENQUEUE before the cron arms, KD-SANITIZE-HOLDINGS before KD-ERASURE-SANITIZE)"

key-files:
  created: []
  modified:
    - supabase/migrations/20261221120000_key_lifecycle_tombstone.sql
    - supabase/tests/test_key_lifecycle_tombstone.sql
    - supabase/tests/test_cleanup_orphaned_api_keys_sweep.sql

key-decisions:
  - "A sweep tombstone enqueues no compose (phase-agent decision, reversible by a later migration): the cron has no caller identity, KEY-01's contract is the three user lifecycle RPCs, and the 00:40 UTC recompute reads the departure. Pinned by KD-SWEEP-NO-ENQUEUE."
  - "delete_api_key_if_unreferenced leaves an existing tombstone alone (deleted_at IS NULL in the lock statement): only account erasure removes one. Pinned by KD-SWEEP-IFUNREF-TOMBSTONE."
  - "sanitize_user D-02-1 is fixed in the erasure function, not in the tombstone (Rule 6). D-02-2 (allocator_equity_derived kept after sanitize) is NOT changed: pre-existing, a founder GDPR call."

patterns-established:
  - "KD-SWEEP-* / KD-HISTORY-* / ACL-HAS-HISTORY-* arms in test_key_lifecycle_tombstone.sql; pg_temp helpers kd_sweep, kd_cron, kd_seed_one, kd_old_draft"

requirements-completed: ["KEY-02"]

coverage:
  - id: D1
    description: "The draft route's sweep (delete_api_key_if_unreferenced) tombstones a key carrying a csv_daily_returns, api_key_nav_marks or key_inputs row (returns 1, credentials NULL, deleted_at set, the history row kept) and still hard-deletes a history-free key; a strategy-linked key (single link or composite member), another user's key and an existing tombstone are left alone"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-SWEEP-IFUNREF-HISTORY,KD-SWEEP-IFUNREF-NOHISTORY,KD-SWEEP-IFUNREF-LINKED,KD-SWEEP-IFUNREF-OWNER,KD-SWEEP-IFUNREF-TOMBSTONE,KD-HISTORY-NAV,KD-HISTORY-KEYINPUTS (pg-lane runner RED/GREEN and local-stack psql)"
        status: pass
    human_judgment: false
  - id: D2
    description: "cleanup_abandoned_wizard_drafts tombstones the member or single-link key of an abandoned draft when it carries history (history row kept), hard-deletes a history-free one, spares a fresh draft's key, and neither sweep creates a compute_jobs row"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-SWEEP-CRON-HISTORY,KD-SWEEP-CRON-NOHISTORY,KD-SWEEP-NO-ENQUEUE; supabase/tests/test_cleanup_orphaned_api_keys_sweep.sql Case A / Case G (local stack); supabase/tests/test_cleanup_wizard_drafts_race.sql (local stack)"
        status: pass
    human_judgment: false
  - id: D3
    description: "_api_key_has_history is callable by no API role (PUBLIC, anon, authenticated, service_role)"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#ACL-HAS-HISTORY-PUBLIC,ACL-HAS-HISTORY-ANON,ACL-HAS-HISTORY-AUTH,ACL-HAS-HISTORY-SVC"
        status: pass
    human_judgment: false
  - id: D4
    description: "D-02-1: sanitize_user erases a user whose keys carry holdings (live key and tombstone alike) instead of raising 23503"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-SANITIZE-HOLDINGS,KD-ERASURE-SANITIZE"
        status: pass
    human_judgment: false
  - id: D5
    description: "A concurrent wizard attach racing a sweep never leaves a strategy pointing at a tombstone: reasoned from the key-row lock plus the tombstone refusal of the link triggers, not measured with two backends"
    requirement: "KEY-02"
    verification: []
    human_judgment: true
    rationale: "No test runs two backends against each other; the single-session arms prove each branch and the link-trigger refusal (KD-LINK-TOMBSTONE-*) is the backstop."
---

# Phase 294 Plan 05: the draft sweeps keep a book history, and sanitize_user erases holdings first Summary

**Both draft sweeps (the draft route's `delete_api_key_if_unreferenced` and the cron's `cleanup_abandoned_wizard_drafts`) now tombstone a key that carries a book history through the private writer and still hard-delete a history-free key; a strategy-linked key is left alone; neither sweep enqueues anything; and (amendment D-02-1) `sanitize_user` deletes the subject's holdings before their keys, so account erasure no longer raises 23503. Tombstone gate 41 -> 56 arms, all biting; the other three gate files that apply the migration stay clean.**

## Performance

- **Duration:** wall clock about 3 h 50 min (a large share waiting on the mutation runner on a machine at load average 20+; each full tombstone-gate run took 25 to 60 min)
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files:** 3 modified, 0 created

## Accomplishments

- **STEP 13** `public._api_key_has_history(uuid)`: plpgsql, STABLE, SECURITY DEFINER, `search_path public, pg_catalog`, `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role`, no grant. True for a key-mode `csv_daily_returns` row, an `api_key_nav_marks` row or an `allocator_equity_derived` row of kind `key_inputs:<id>`. Holdings are deliberately not history (their foreign key is RESTRICT, so such a key is never swept, as shipped).
- **STEP 14** `delete_api_key_if_unreferenced(uuid)` re-based (CREATE OR REPLACE, signature, SECURITY DEFINER, `search_path public, pg_temp`, `lock_timeout 3s` and the ACL pair as shipped). The owner gate predicate and its M-0347 / MED-8 comment are byte-identical (diff against the shipped body: the only removed lines are the old `DELETE ... NOT EXISTS (strategies)` statement). Order inside the body: lock the key row `FOR UPDATE` under the owner gate and `deleted_at IS NULL`, `_api_key_feeds_strategy`, `_api_key_has_history` (tombstone, return 1) else hard delete. The shipped single statement became lock-then-branch so the history decision and the delete cannot straddle a concurrent attach; the two-backend window is REASONED, NOT MEASURED.
- **STEP 15** `cleanup_abandoned_wizard_drafts()` re-based: steps 1 and 2 and the three `NOT EXISTS` clauses byte-identical (`diff shipped new | grep -ac '^<'` = 0, measured), step 3's hard delete gains `AND NOT public._api_key_has_history(k.id)`, a new step 4 loops the candidates that pass the same three clauses AND have history (`FOR UPDATE OF k`) and tombstones each through the private writer. `swept_keys` counts both. The body contains neither the single-axis sweep function's name nor the sanitize signal (the orphan-sweep gate reads `prosrc` for both).
- **STEP 16** `sanitize_user(uuid)` re-based on the newest body (20261201150000; no later migration redefines it): one statement added, the holdings delete ahead of the `api_keys` delete. `diff shipped new | grep -ac '^<'` = 0. ACL re-issued (service_role only).
- **Verify block** gained three nested catalogue-only blocks: `_api_key_has_history` exists once and no API role / PUBLIC holds EXECUTE; `delete_api_key_if_unreferenced` once with authenticated and service_role EXECUTE and none for anon; `cleanup_abandoned_wizard_drafts` once and service_role only; `sanitize_user` once, argument list `p_user_id uuid`, service_role only. No body text asserted.
- **Tombstone gate** 41 -> 56 arms: KD-SWEEP-IFUNREF-HISTORY (Task 1), then KD-SWEEP-IFUNREF-NOHISTORY, -LINKED, -OWNER, -TOMBSTONE, KD-HISTORY-NAV, KD-HISTORY-KEYINPUTS, KD-SWEEP-NO-ENQUEUE, KD-SWEEP-CRON-HISTORY, KD-SWEEP-CRON-NOHISTORY, ACL-HAS-HISTORY-PUBLIC/-ANON/-AUTH/-SVC (Task 2), KD-SANITIZE-HOLDINGS (Task 3; KD-ERASURE-SANITIZE now seeds holdings on a tombstone and a live key and asserts keys and holdings gone).
- **Orphan-sweep gate** `test_cleanup_orphaned_api_keys_sweep.sql`: Case A is now a history-free key (`key_h`, still SWEPT); Case G is a tombstone case (`key_a` with a `csv_daily_returns` row is TOMBSTONED, row kept, credentials NULL, all three children kept) and keeps the cascade-on-swept-key proof on `key_h` (`key_permission_audit` and `compute_jobs` children). Source checks (a) to (f) untouched.

## Task Commits

1. **Task 1 (tracer): the draft route's sweep tombstones a key with history** - `dd44c09a5` (feat)
2. **Task 2: the cron sweep, the remaining sweep arms, the orphan-sweep gate re-based** - `1b017be8a` (feat)
3. **Task 3 (orchestrator amendment D-02-1): sanitize_user deletes holdings before keys** - `2777edbd7` (fix)

`commits: 3` is `git rev-list --count 5e37a43a0..HEAD` taken from the persisted ledger.

## What the draft route does with the returned count

`src/app/api/strategies/draft/[id]/route.ts` reads `(revoked ?? 0) > 0` and on true writes the audit event `api_key.revoke` (reason `wizard_draft_cleanup`). The count is still 1 for a revoked key and 0 for a still-referenced or not-owned one, so the route is unchanged and keeps working; the audit event is now also written when the key was tombstoned rather than erased (the action name still means "credentials revoked"). Nothing in the route was edited.

## Verification (pasted)

### Task 1: runner, narrowed to the tombstone gate (the repo file is never edited; the runner mutates scratch copies)

```
node scripts/mutation-runner/run.mjs --file supabase/tests/test_key_lifecycle_tombstone.sql
  baseline  supabase/tests/test_key_lifecycle_tombstone.sql — exit 0 (9.3s)
  arm KD-SWEEP-IFUNREF-HISTORY exit   3  RED (identity ok)  (5.1s)
  restore   supabase/tests/test_key_lifecycle_tombstone.sql — exit 0 (5.6s)
arms: 42/42/0   (executed/annotated/waived)
biting: 42
lane-invocations: 42   (plus 1 baseline / 1 restore leg(s))
No defects in the narrowed scope.
```

Twin (neuter edit): in the sweep body `IF public._api_key_has_history(p_api_key_id) THEN` becomes `IF FALSE THEN` (find anchored on the `-- SWEEP-HISTORY-BRANCH` comment line, `occurrences` 1), so the history key is hard-deleted and its `csv_daily_returns` row cascades away. Local stack: `baseline-replay: 1 migration(s) newer than the dump: 20261221120000_key_lifecycle_tombstone.sql`, `schema_migrations` row count 1, and `ALL 42 ARMS EXECUTED`.

### Task 2: the final full-file runner over the tombstone gate (state at commit 1b017be8a)

```
  baseline  supabase/tests/test_key_lifecycle_tombstone.sql — exit 0 (19.7s)
  arm KD-SWEEP-IFUNREF-HISTORY   exit 3  RED (identity ok)  (86.0s)
  arm KD-SWEEP-IFUNREF-NOHISTORY exit 3  RED (identity ok)  (61.6s)
  arm KD-SWEEP-IFUNREF-LINKED    exit 3  RED (identity ok)  (36.8s)
  arm KD-SWEEP-IFUNREF-OWNER     exit 3  RED (identity ok)  (43.9s)
  arm KD-SWEEP-IFUNREF-TOMBSTONE exit 3  RED (identity ok)  (68.7s)
  arm KD-HISTORY-NAV             exit 3  RED (identity ok)  (55.6s)
  arm KD-HISTORY-KEYINPUTS       exit 3  RED (identity ok)  (38.4s)
  arm KD-SWEEP-NO-ENQUEUE        exit 3  RED (identity ok)  (42.9s)
  arm KD-SWEEP-CRON-HISTORY      exit 3  RED (identity ok)  (46.9s)
  arm KD-SWEEP-CRON-NOHISTORY    exit 3  RED (identity ok)  (45.7s)
  arm ACL-HAS-HISTORY-PUBLIC / -ANON / -AUTH / -SVC   each exit 3  RED (identity ok)
  restore   supabase/tests/test_key_lifecycle_tombstone.sql — exit 0 (35.7s)
arms: 55/55/0   biting: 55   lane-invocations: 55   No defects in the narrowed scope.
```

| Arm | Neuter edit (migration text, each `occurrences` 1) |
|---|---|
| KD-SWEEP-IFUNREF-NOHISTORY | history branch condition becomes `IF TRUE THEN` (every key tombstoned) |
| KD-SWEEP-IFUNREF-LINKED | `v_linked := public._api_key_feeds_strategy(...)` becomes a strategies-only `EXISTS` (composite member invisible) |
| KD-SWEEP-IFUNREF-OWNER | the owner gate block is removed from the lock statement |
| KD-SWEEP-IFUNREF-TOMBSTONE | `AND deleted_at IS NULL` removed from the lock statement (a history-free tombstone is hard-deleted) |
| KD-HISTORY-NAV / -KEYINPUTS | that one `OR EXISTS (...)` of `_api_key_has_history` becomes `OR FALSE` |
| KD-SWEEP-NO-ENQUEUE | an `_enqueue_lifecycle_recompute('derive_allocator_equity', ...)` call added to the cron's tombstone loop (placed BEFORE the other cron arms so the twin names it first) |
| KD-SWEEP-CRON-HISTORY | `AND NOT public._api_key_has_history(k.id)` removed from the cron's hard delete |
| KD-SWEEP-CRON-NOHISTORY | two edits: that clause becomes `AND FALSE`, and the tombstone step's `AND public._api_key_has_history(k.id)` is removed (every candidate tombstoned) |
| ACL-HAS-HISTORY-* | post-apply `GRANT EXECUTE ... TO PUBLIC / anon / authenticated / service_role` |

The four-file loop after the last Task 2 append (each `RED-UNDER-SETUP` applies the migration):

```
test_api_keys_exchange_not_user_writable.sql   arms: 5/5/0     No defects in the narrowed scope.
test_key_lifecycle_recompute.sql               arms: 38/38/0   No defects in the narrowed scope.
test_api_keys_account_identity.sql             arms: 46/46/0   No defects in the narrowed scope.
test_key_lifecycle_tombstone.sql               arms: 55/55/0   No defects in the narrowed scope.
gate files re-run: 4
```

Local stack (`scripts/local-stack/run.sh up`, the migration replayed on the dump; `baseline-replay: 1 migration(s) newer than the dump: 20261221120000_key_lifecycle_tombstone.sql`), all `exit 0`: `test_key_lifecycle_tombstone.sql` (`ALL 55 ARMS EXECUTED`), `test_cleanup_orphaned_api_keys_sweep.sql` (Part 1, 2 and 3 OK), `test_cleanup_wizard_drafts_race.sql` (Parts 1 to 4 OK), `test_key_lifecycle_recompute.sql` (`ALL 38 ARMS EXECUTED`). Then `run.sh down` and `--assert-teardown` -> `surviving quantalyze containers -> 0`.

Re-based orphan-sweep gate, RED then GREEN on the local stack (it carries no `RED-UNDER` markers, so the neuter is the shipped cron body applied to the lane DB, then the new body re-applied):

```
--- RED (shipped hard-delete cron body on the lane):
ERROR:  CLEAN-02 Case G: key_a (csv_daily_returns history) was not TOMBSTONED with its credentials wiped (matching rows=0)
--- GREEN (re-based body re-applied):
CLEAN-02 Part 1 OK ... / Part 2 OK: A (history-free) and F swept, G key_a (csv history) TOMBSTONED with its three children kept ... / Part 3 OK
```

Acceptance greps: `sed -n '/FUNCTION public.delete_allocator_api_key(/,/^\$\$;/p' <migration> | grep -avE '^[[:space:]]*--' | grep -acE 'DELETE[[:space:]]+FROM'` prints `0`; `grep -ac '_tombstone_api_key\|TOMBSTONED' supabase/tests/test_cleanup_orphaned_api_keys_sweep.sql` prints `8`; every existing `RED-UNDER-M` `find` string in all gate files still counts its declared `occurrences` in the migration (60 edits checked, 0 mismatches, script run after each append). Lints: `lint-sql-gates` 0 findings (138 files), `lint-migration-role-switch` 0 refusals, `lint-migration-data-dependence` 83 refusals all allowlisted, 0 NEW.

### Task 3: D-02-1 fixed (RED names 23503, then GREEN)

Final full-file runner over the tombstone gate at commit 2777edbd7 and the three other files:

```
  baseline  supabase/tests/test_key_lifecycle_tombstone.sql — exit 0 (52.9s)
  arm KD-SANITIZE-HOLDINGS     exit   3  RED (identity ok)  (111.5s)
  restore   supabase/tests/test_key_lifecycle_tombstone.sql — exit 0 (146.6s)
arms: 56/56/0   biting: 56   lane-invocations: 56   No defects in the narrowed scope.
test_api_keys_exchange_not_user_writable.sql  5/5/0      test_key_lifecycle_recompute.sql  38/38/0
test_api_keys_account_identity.sql            46/46/0    (each: No defects in the narrowed scope.)
```

Twin: the added line `  DELETE FROM allocator_holdings WHERE allocator_id = p_user_id;` is removed (`occurrences` 1). The runner's RED is the arm failing first. The message the arm prints, read on the local stack by applying the shipped `sanitize_user` body (without the statement) to the lane DB and running the gate:

```
--- RED (shipped sanitize_user body, no holdings delete) on the lane:
ERROR:  TEST FAILED (KD-SANITIZE-HOLDINGS): sanitize_user did not erase a user whose live key has a holdings row (raised 23503 (update or delete on table "api_keys" violates foreign key constraint "allocator_holdings_api_key_id_fkey" on table "allocator_holdings"), returned NULL, key rows left 2 expected 0, holdings left 1 expected 0).
--- GREEN (STEP 16 body restored): ALL 56 ARMS EXECUTED
```

Every gate that names `sanitize_user` (`grep -al sanitize_user supabase/tests/*.sql`: 10 files) plus the sweep-race and recompute gates, run on the local stack with the final migration: all `exit 0`. `grep -ac 'DELETE FROM allocator_holdings WHERE allocator_id = p_user_id' <migration>` prints `1`. The ordering the twins needed: KD-SANITIZE-HOLDINGS seeds LIVE keys only and sits BEFORE KD-ERASURE-SANITIZE, so the holdings twin names it first and the keep-tombstone twin (which only skips rows with `deleted_at` set) cannot reach it; no `neuter` was needed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] KD-SWEEP-IFUNREF-OWNER arm added**
- **Found during:** Task 2 (advisor review before writing)
- **Issue:** the private writer checks no owner and `authenticated` holds EXECUTE on `delete_api_key_if_unreferenced`, so the tombstone branch must sit behind the same dual-mode owner gate; no planned arm held that.
- **Fix:** the owner gate is in the lock statement in front of both branches; arm KD-SWEEP-IFUNREF-OWNER (another signed-in user's call on a history key and a plain key returns 0, both untouched) with a twin that removes the gate.
- **Files modified:** migration, tombstone gate. **Commit:** 1b017be8a

**2. [Rule 2 - Missing critical functionality] a tombstone is left alone, KD-SWEEP-IFUNREF-TOMBSTONE**
- **Found during:** Task 1 design
- **Issue:** the shipped delete would hard-delete a history-free tombstone, contradicting "only account erasure removes a tombstone".
- **Fix:** `AND deleted_at IS NULL` in the lock statement and an arm with a twin that removes it.
- **Commit:** dd44c09a5 (code), 1b017be8a (arm)

**3. [Rule 3 - Blocking] the tombstone gate's setup list needed the draft columns on the pg-lane**
- **Found during:** Task 2 (baseline `exit 3`, `column "created_at" of relation "strategies" does not exist`)
- **Fix:** `scripts/pg-lane/fixtures/13-fixture-csv-finalize-fold.sql` appended after fixture 05 in `RED-UNDER-SETUP` (the fixture itself untouched). It also creates a profile on every `auth.users` insert, which made `kd_user`'s `ON CONFLICT DO NOTHING` leave a NULL display name and `sanitize_user` read the user as already erased, so `kd_user` now writes the profile with `ON CONFLICT DO UPDATE` (a real stack behaves the same). In Task 3 the holdings seed's symbol gained the key id prefix, because the pg-lane's holdings uniqueness is per owner (the per-key migration is not on that lane) and two keys of one owner now hold rows.
- **Files modified:** `supabase/tests/test_key_lifecycle_tombstone.sql`. **Commits:** 1b017be8a, 2777edbd7

**Total deviations:** 3 auto-fixed (2 Rule 2, 1 Rule 3). **Impact:** none on the locked contract; the gate set is 5 arms above the plan floor (53 expected after Task 2, 55 delivered, 56 after Task 3).

### Not claimed

The two-backend interleavings (a concurrent wizard attach against a sweep; two sweeps against each other) are reasoned from the key-row `FOR UPDATE` plus the tombstone refusal of the link triggers, not measured (coverage D5).

## Open items for the orchestrator

- **Plan 07 inventory (the amendment was added after plan 07 was written).** Plan 07 lists exactly twelve `supabase/schema/functions` snapshots and a `prod-body-ack` per re-based function. `sanitize_user` is a thirteenth: `supabase/schema/functions/sanitize_user.sql` must be regenerated (`npm run schema:functions`), the `schema:functions:check` and "exactly twelve files" assertions become thirteen, and the migration needs a `-- prod-body-ack:` pragma for it derived with `scripts/sql-body-normalize.mjs --diff-bodies` against the snapshot origin/main carries (the 20261201150000 header documents the recipe). The rollback file (plan 07) must restore the shipped bodies of `delete_api_key_if_unreferenced`, `cleanup_abandoned_wizard_drafts` and `sanitize_user` and drop `_api_key_has_history`. STEP 16's header comment already says this.
- **Census (plan 08):** the tombstone gate is now 56 arms (annotated `RED-UNDER-M`), `test_cleanup_orphaned_api_keys_sweep.sql` still carries no markers.
- **D-02-2** (`allocator_equity_derived` rows of a sanitised user are still kept; they cascade from `auth.users` only) is unchanged here and stays a founder GDPR call.
- **Docker:** the lane was started and torn down three times (`down` + `--assert-teardown` -> 0 containers each time); Docker Desktop itself was not running at the start and is left running (other sessions share this machine). Pulled images stay cached.

## Known Stubs

None.

## Threat Flags

None. T-294-17 (a draft sweep erasing a book history) is closed by KD-SWEEP-IFUNREF-HISTORY, KD-SWEEP-CRON-HISTORY, KD-HISTORY-NAV, KD-HISTORY-KEYINPUTS and the re-based Case G; T-294-18 by the tombstone wiping credentials in the same statement; T-294-19 by ACL-HAS-HISTORY-*. The owner-gate exposure of the new tombstone branch is closed by KD-SWEEP-IFUNREF-OWNER.

## Self-Check: PASSED

- `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql`, `supabase/tests/test_key_lifecycle_tombstone.sql`, `supabase/tests/test_cleanup_orphaned_api_keys_sweep.sql`: present and modified.
- Commits `dd44c09a5`, `1b017be8a`, `2777edbd7`: ancestors of HEAD.
- STATE.md and ROADMAP.md not modified.
