---
phase: 294-keyremoval
plan: 01
subsystem: database
tags: [postgres, supabase, plpgsql, security-definer, compute-queue, sql-gate, mutation-runner]

requires:
  - phase: 287-findings
    provides: FIND-07 routed here as "a disconnect recomputes the book"
provides:
  - "public._enqueue_lifecycle_recompute(text, uuid): the private enqueue helper every lifecycle RPC of PR1 calls (fold, promote, retry once, raise LIFECYCLE_RECOMPUTE_RACED 40001, never refuse)"
  - "public.disconnect_allocator_api_key(uuid, text DEFAULT NULL): enqueues the allocator compose in its own transaction and stores the optional history choice in the same UPDATE"
  - "supabase/tests/test_key_lifecycle_recompute.sql: the KEY-01 gate, 26 arms, every one with a biting RED-UNDER twin"
  - "the measured RED-UNDER-SETUP list for plans 02 to 05"
affects: [294-02, 294-03, 294-04, 294-05, 294-06, 294-07, 294-08]

actuals:
  tokens: 19271
  tasks: 3
  commits: 3
plan_head_before: 4101bcb821c3713e02328856db256ae36e6e0856
plan_head_after: 6b83507b36499c8bcba1c1ca5c04408f34662ac7
commits: 3

tech-stack:
  added: []
  patterns:
    - "private SECURITY DEFINER helper with REVOKE ALL from PUBLIC, anon, authenticated and service_role and no GRANT"
    - "DROP + CREATE (never CREATE OR REPLACE) for a new defaulted trailing parameter, ACL pair re-issued"
    - "layered RED-UNDER-M twin where a handler makes a guard behaviourally redundant"

key-files:
  created:
    - supabase/migrations/20261221120000_key_lifecycle_tombstone.sql
    - supabase/tests/test_key_lifecycle_recompute.sql
  modified: []

key-decisions:
  - "Migration stamp 20261221120000 kept: highest stamp on any of 1776 refs after merging origin/main was 20261220150000"
  - "No explicit BEGIN/COMMIT; first statement SET LOCAL lock_timeout = '3s' (PATTERNS X2), left for migration-reviewer to confirm at ship time"
  - "Catalogue arms run before KR-FRESH and KR-NO-TRIGGER right after it, so no twin is pre-empted by an earlier arm"
  - "An extra arm KR-INCLUDE-BOGUS gives the 22023 validation its own twin (26 arms, plan floor 25)"

patterns-established:
  - "Helper locks claimable rows (pending, failed_retry) with a waiting FOR UPDATE, promotes a SOLE failed_retry, falls through on unique_violation, retries serialization_failure once, then raises 40001"
  - "Twin anchors carry a distinguishing comment line (DISCONNECT-ENQUEUE, DISCONNECT-UPDATE) so a later append cannot add a second occurrence"

requirements-completed: ["KEY-01"]

coverage:
  - id: D1
    description: "A disconnect enqueues exactly one in-flight derive_allocator_equity compose for the caller in the same transaction (created_at equals disconnected_at), called with the shipped UI's call shape"
    requirement: "KEY-01"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_recompute.sql#KR-FRESH (pg-lane runner RED/GREEN and local-stack psql)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The helper never refuses a lifecycle action: folds into pending and running composes, promotes a sole failed_retry in place, leaves a failed_retry beside a pending row and another tenant's untouched, retries one lost queue race and raises 40001 LIFECYCLE_RECOMPUTE_RACED on the second with the whole disconnect rolled back"
    requirement: "KEY-01"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_recompute.sql#KR-FOLD-PENDING,KR-FOLD-RUNNING,KR-RETRY-REUSE,KR-RETRY-BESIDE-PENDING,KR-TENANT,KR-RACE-ONCE,KR-RACE-TWICE"
        status: pass
    human_judgment: false
  - id: D3
    description: "disconnect exists exactly once as (uuid, text), SECURITY DEFINER with search_path public, pg_temp; PUBLIC and anon hold no EXECUTE, authenticated and service_role do; the private helper is closed to every API role"
    requirement: "KEY-01"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_recompute.sql#FN-ONE-DISCONNECT,FN-ARGS-DISCONNECT,FN-SECDEF-DISCONNECT,FN-PATH-DISCONNECT,ACL-DISCONNECT-*,ACL-HELPER-*,FN-PATH-HELPER"
        status: pass
    human_judgment: false
  - id: D4
    description: "No trigger on public.api_keys enqueues, and a direct UPDATE of sync_status, is_active or disconnected_at adds no compute_jobs row; the history choice is stored by the departing UPDATE or refused 22023; a repeated disconnect changes and enqueues nothing; only the owner may disconnect"
    requirement: "KEY-01"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_recompute.sql#KR-NO-TRIGGER,KR-INCLUDE-ARG,KR-INCLUDE-BOGUS,KR-IDEMPOTENT,KR-OWNER"
        status: pass
    human_judgment: false

duration: 18min
completed: 2026-12-20
status: complete
---

# Phase 294 Plan 01: key-lifecycle recompute tracer Summary

**Disconnecting a key now enqueues the allocator compose in its own transaction through a private, never-refusing helper (fold, promote a sole failed_retry, retry one lost race, then raise 40001), proven by a 26-arm gate on the pg-lane runner (26/26 biting) and green on the local Supabase stack.**

## Performance

- **Duration:** 18 min
- **Started:** 2026-12-20T16:09:00Z (the merge of origin/main)
- **Completed:** 2026-12-20T16:30:00Z
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files modified:** 2 (both new)

## Accomplishments

- `public._enqueue_lifecycle_recompute(p_kind, p_target)`: waiting `FOR UPDATE` on the target's `pending`/`failed_retry` rows, promotion of a SOLE `failed_retry` row to `pending` (same id, `attempts` untouched, claim columns NULL), `enqueue_compute_job` with no metadata (the dedup folds into an in-flight row), two-pass `serialization_failure` handler, `RAISE 'LIFECYCLE_RECOMPUTE_RACED' USING ERRCODE '40001'` on the second loss. No 55006 anywhere. No role holds EXECUTE.
- `public.disconnect_allocator_api_key(p_api_key_id uuid, p_history_inclusion text DEFAULT NULL)`: bare `DROP FUNCTION (uuid)` then `CREATE FUNCTION`, re-based on the `20260422101911` body; the history choice is validated (22023 `HISTORY_INCLUSION_INVALID`) before any write and stored by the same UPDATE that departs the key; the enqueue follows the UPDATE; ACL pair re-issued.
- Catalogue-only `DO $verify$` block (one overload, `(uuid, text)` resolves, definer, pinned path, anon/authenticated/PUBLIC posture; helper closed to PUBLIC, anon, authenticated, service_role). `lint-migration-data-dependence` 0 NEW, `lint-migration-role-switch` 0 refusals, `lint-sql-gates` 0 findings.
- The gate: 26 arms, no `SET ROLE` anywhere, caller impersonation by `request.jwt.claims` only.

## Task Commits

1. **Task 1: tracer, a disconnect enqueues the compose in its own transaction** - `f9be87685` (feat)
2. **Task 2: catalogue and ACL arms for disconnect and the private helper** - `ac631ad90` (test)
3. **Task 3: enqueue behaviour arms** - `6b83507b3` (test)

**Plan metadata:** the commit that adds this SUMMARY (docs).

## Stamp decision (Task 1 Step 0)

- `git fetch` + `git merge origin/main` done (merge commit `4101bcb82`, the ledger base).
- PROD ledger tip: NOT read. The Supabase MCP tools were not available to this agent. Bound taken from origin/main's newest stamp, as the plan allows. Plan 08 must re-check PROD.
- Highest stamp found on any ref: `20261220150000` (refs scanned: 1776 `refs/heads` + `refs/remotes`, `git ls-tree --name-only` per ref).
- `20261221120000` is above all of them: kept. File name, header and every `migration 20261221120000 failed:` string use it.

## The measured RED-UNDER-SETUP list (reusable by plans 02 to 05)

Started from `test_api_keys_account_identity.sql`'s list (fixtures 01, 15, 02, 03, 05, 07, 11, 20, 21, 24, 36, 04 and every migration through `20261126140500`) with `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql` appended LAST. **No change, addition or reorder was needed:** the narrowed runner applied it on the first try (baseline exit 0). Plans 02 to 05 will need to add the migrations their arms read (`20260624120000` per-key `csv_daily_returns`, `20261029120000` `api_key_nav_marks`, `20261101120000` flow prices) ahead of this file.

## PROOF-01 (V-2): runner output

The runner mutates a scratch COPY of the corpus per arm (the repo file is never edited, so there is nothing to restore by hand; `git status` is clean of migration changes), requires the named arm to be the FIRST `TEST FAILED`, then re-runs the pristine copy. Command (narrowed diagnostic run, exits 2 when clean by design):

```
node scripts/mutation-runner/run.mjs --file supabase/tests/test_key_lifecycle_recompute.sql
```

Verbatim, final bytes (`6b83507b3`):

```
scope: DIAGNOSTIC supabase/tests/test_key_lifecycle_recompute.sql
  baseline  supabase/tests/test_key_lifecycle_recompute.sql — exit 0 (7.7s)
  arm FN-ONE-DISCONNECT        exit   3  RED (identity ok)  (5.1s)
  arm FN-ARGS-DISCONNECT       exit   3  RED (identity ok)  (5.2s)
  arm FN-SECDEF-DISCONNECT     exit   3  RED (identity ok)  (3.5s)
  arm FN-PATH-DISCONNECT       exit   3  RED (identity ok)  (3.6s)
  arm ACL-DISCONNECT-PUBLIC    exit   3  RED (identity ok)  (3.8s)
  arm ACL-DISCONNECT-ANON      exit   3  RED (identity ok)  (2.6s)
  arm ACL-DISCONNECT-AUTH      exit   3  RED (identity ok)  (2.8s)
  arm ACL-DISCONNECT-SVC       exit   3  RED (identity ok)  (3.1s)
  arm ACL-HELPER-PUBLIC        exit   3  RED (identity ok)  (3.0s)
  arm ACL-HELPER-ANON          exit   3  RED (identity ok)  (3.1s)
  arm ACL-HELPER-AUTH          exit   3  RED (identity ok)  (3.0s)
  arm ACL-HELPER-SVC           exit   3  RED (identity ok)  (3.9s)
  arm FN-PATH-HELPER           exit   3  RED (identity ok)  (3.4s)
  arm KR-FRESH                 exit   3  RED (identity ok)  (2.7s)
  arm KR-NO-TRIGGER            exit   3  RED (identity ok)  (3.0s)
  arm KR-FOLD-PENDING          exit   3  RED (identity ok)  (2.9s)
  arm KR-FOLD-RUNNING          exit   3  RED (identity ok)  (3.7s)
  arm KR-RETRY-REUSE           exit   3  RED (identity ok)  (3.0s)
  arm KR-RETRY-BESIDE-PENDING  exit   3  RED (identity ok)  (2.6s)
  arm KR-TENANT                exit   3  RED (identity ok)  (2.6s)
  arm KR-RACE-ONCE             exit   3  RED (identity ok)  (2.6s)
  arm KR-RACE-TWICE            exit   3  RED (identity ok)  (2.6s)
  arm KR-INCLUDE-ARG           exit   3  RED (identity ok)  (2.7s)
  arm KR-INCLUDE-BOGUS         exit   3  RED (identity ok)  (3.2s)
  arm KR-IDEMPOTENT            exit   3  RED (identity ok)  (3.2s)
  arm KR-OWNER                 exit   3  RED (identity ok)  (2.6s)
  restore   supabase/tests/test_key_lifecycle_recompute.sql — exit 0 (2.5s)
arms: 26/26/0   (executed/annotated/waived)
biting: 26   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 26   (arm lanes actually spawned — tallied inside runLane, independent of the 26 the verdict loop counted; plus 1 baseline / 1 restore leg(s))
No defects in the narrowed scope.
```

`baseline ... exit 0` and `restore ... exit 0` are the pristine GREEN legs either side of the 26 RED legs. The tracer run (Task 1) printed `arms: 2/2/0`, `biting: 2`, `lane-invocations: 2`; Task 2 printed `14/14/0`.

### Neuter edit per arm (kind, target, measured `occurrences`; all `edit` twins target the new migration, every `find` counted with `str.count` on the final file = 1)

| Arm | Twin |
|---|---|
| FN-ONE-DISCONNECT | `sql`: create the old `disconnect_allocator_api_key(uuid)` overload |
| FN-ARGS-DISCONNECT | `sql` x2: drop the two-argument function, create one with first parameter `p_key_id` |
| FN-SECDEF-DISCONNECT / FN-PATH-DISCONNECT | `sql`: `ALTER FUNCTION ... SECURITY INVOKER` / `RESET search_path` |
| ACL-DISCONNECT-PUBLIC / -ANON / -AUTH / -SVC | `sql`: `GRANT ... TO PUBLIC` / `TO anon`, `REVOKE ... FROM authenticated` / `FROM service_role` |
| ACL-HELPER-PUBLIC / -ANON / -AUTH / -SVC | `sql`: `GRANT EXECUTE ... TO PUBLIC` / `anon` / `authenticated` / `service_role` |
| FN-PATH-HELPER | `sql`: `ALTER FUNCTION ... RESET search_path` on the helper |
| KR-FRESH | `edit` (1): delete the `PERFORM public._enqueue_lifecycle_recompute(...)` line, anchored on the `-- targeting the caller's own uid and never a parameter.` comment |
| KR-NO-TRIGGER | `sql` x2: a function that inserts a derive_allocator_equity job and an AFTER UPDATE trigger on `api_keys` |
| KR-FOLD-PENDING | `edit` (1): replace the allocator-branch `enqueue_compute_job(` call with a direct insert (23505 against the pending row) |
| KR-FOLD-RUNNING | `edit` (1): add a 55006 refusal when a running row exists, before the `A SOLE failed_retry row is REUSED` comment |
| KR-RETRY-REUSE | `edit` (1): `cj.status = 'failed_retry'` -> `FALSE` in the allocator promotion lookup |
| KR-RETRY-BESIDE-PENDING | `edit` (1) + `edit` (1), LAYERED: drop the `NOT EXISTS` narrowing AND catch `division_by_zero` instead of `unique_violation` |
| KR-TENANT | `edit` (1): `WHERE cj.allocator_id = p_target` -> `WHERE TRUE` |
| KR-RACE-ONCE | `edit` (1): `FOR v_attempt IN 1..2 LOOP` -> `1..1` |
| KR-RACE-TWICE | `edit` (1): the final `RAISE 'LIFECYCLE_RECOMPUTE_RACED'` -> `RETURN NULL` |
| KR-INCLUDE-ARG | `edit` (1): `COALESCE(p_history_inclusion, history_inclusion)` -> `history_inclusion` |
| KR-INCLUDE-BOGUS | `edit` (1): the value validation `IF` -> `IF FALSE` |
| KR-IDEMPOTENT | `edit` (1): enqueue before the idempotent `RETURN false` |
| KR-OWNER | `edit` (1): drop the `v_owner <> v_uid` leg |

No `neuter` entry was needed anywhere (the order below removes every pre-emption instead).

## Local stack (Task 1 Step 3, Task 3 teardown)

Fresh `bash scripts/local-stack/run.sh up` on the committed bytes, then the gate with `psql -X -v ON_ERROR_STOP=1 -f`:

```
baseline-replay: 1 migration(s) newer than the dump: 20261221120000_key_lifecycle_tombstone.sql
supabase_migrations.schema_migrations rows for 20261221120000: 1
psql: exit 0
NOTICE:  ALL 26 ARMS EXECUTED (FN-ONE-DISCONNECT, FN-ARGS-DISCONNECT, FN-SECDEF-DISCONNECT, FN-PATH-DISCONNECT, ACL-DISCONNECT-PUBLIC, ACL-DISCONNECT-ANON, ACL-DISCONNECT-AUTH, ACL-DISCONNECT-SVC, ACL-HELPER-PUBLIC, ACL-HELPER-ANON, ACL-HELPER-AUTH, ACL-HELPER-SVC, FN-PATH-HELPER, KR-FRESH, KR-NO-TRIGGER, KR-FOLD-PENDING, KR-FOLD-RUNNING, KR-RETRY-REUSE, KR-RETRY-BESIDE-PENDING, KR-TENANT, KR-RACE-ONCE, KR-RACE-TWICE, KR-INCLUDE-ARG, KR-INCLUDE-BOGUS, KR-IDEMPOTENT, KR-OWNER): ...
```

The stack was also up earlier and passed the 2-arm and 14-arm versions. Teardown: `bash scripts/local-stack/run.sh down` then `--assert-teardown` printed `SELF-TEST: surviving quantalyze containers -> 0`. No Docker container of this session survives. Nothing ran against PROD or shared TEST; `supabase db push`, `db reset --linked`, `--project-ref` and `--db-url` were never used.

Acceptance greps: `grep -avE '^[[:space:]]*--' <migration> | grep -ac 55006` = 0; `grep -acE '^[[:space:]]*SET[[:space:]]+(LOCAL[[:space:]]+)?ROLE' <gate>` = 0; `grep -ac LIFECYCLE_RECOMPUTE_RACED <migration>` = 4; `grep -ac "TEST FAILED (ACL-HELPER-" <gate>` = 4; `grep -ac "TEST FAILED (KR-" <gate>` = 13.

## Files Created/Modified

- `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql` - helper, disconnect re-creation, catalogue verify. Plans 02 to 07 append STEP sections above the single verify block.
- `supabase/tests/test_key_lifecycle_recompute.sql` - the KEY-01 gate.

## Decisions Made

- **Stamp and frame** as above. `SET LOCAL lock_timeout` prints `WARNING: SET LOCAL can only be used in transaction blocks` on the local-stack replay (psql applies it outside a transaction); Supabase wraps each migration, so it is in effect there. Same as the four api_keys-family migrations that cite invariant 14.
- **Layered twin for KR-RETRY-BESIDE-PENDING.** MEASURED: a twin that drops only the `NOT EXISTS` narrowing reports `NO-RED` (temporary gate copy with the single guard edit, `--arm KR-RETRY-BESIDE-PENDING`, then deleted). The `unique_violation` handler falls through to the same dedup, so the narrowing is behaviourally redundant while the handler stands. The arm therefore carries both edits, which names the failure the two layers prevent (a raw 23505 reaching the caller).
- **No `RETURN` NULL guard on an impossible NULL job id.** `enqueue_compute_job` returns a uuid or raises on every path; an extra named error would be untestable.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Helper guard let a NULL `p_kind` through**
- **Found during:** Task 1 (re-reading the migration before the first run)
- **Issue:** `p_kind NOT IN (...) OR p_target IS NULL` evaluates NULL for a NULL kind, so the 22023 raise was skipped.
- **Fix:** `p_kind IS NULL OR p_kind NOT IN (...) OR p_target IS NULL`.
- **Files modified:** the migration. **Commit:** `f9be87685` (never committed in the broken form).

**2. [Rule 3 - Blocking] Sentinel string had an unescaped apostrophe**
- **Found during:** Task 3 (pristine baseline exit 3, `syntax error at or near "s"`)
- **Fix:** `tenant''s` in the `RAISE NOTICE` text. **Commit:** `6b83507b3`.

### Plan-vs-execution adjustments (ordering and additions, each named)

- **Catalogue arms come BEFORE KR-FRESH, not appended after it** (the plan said "append after KR-FRESH" but also made order load-bearing). The FN-ARGS-DISCONNECT twin replaces the function with one that enqueues nothing, which would have turned KR-FRESH red first. Reordered; no `neuter` used.
- **KR-NO-TRIGGER sits right after KR-FRESH, not last.** Its twin (an AFTER UPDATE trigger that inserts a pending job) would otherwise be pre-empted by KR-RETRY-REUSE (a pending twin beside the failed_retry row).
- **KR-INCLUDE-ARG and the new KR-INCLUDE-BOGUS run before KR-IDEMPOTENT**, so the COALESCE twin is named by the include arm, and KR-IDEMPOTENT compares the second call's values against the first call's rather than against the literal `include`.
- **Extra arm KR-INCLUDE-BOGUS** (the plan listed 11 behaviour arms): the 22023 validation had no twin of its own. 26 arms total, plan floor 25.
- **Two unique comment anchors written into the migration** (`-- DISCONNECT-ENQUEUE:` and `-- DISCONNECT-UPDATE:`) so the `KR-FRESH` and `KR-INCLUDE-ARG` finds stay `occurrences: 1` after plans 02 to 05 append similar statements.
- **Census edits NOT made here (plan 08 owns them, PATTERNS section 4):** this plan's `files_modified` is the two files. A new annotated file with 26 arms turns three `src/__tests__/mutation-runner-floors.test.ts` assertions RED on this branch until plan 08 raises `FILES_FLOOR` (109 -> 110) and `ARMS_FLOOR` (1269 -> 1295) in `scripts/mutation-floors.mjs` and adds the `ci.yml` anti-skip row (`test_key_lifecycle_recompute.sql  26`) with the `SENTINEL_FLOOR`/`ARMS_FLOOR` terms. Measured with `npx vitest run src/__tests__/mutation-runner-floors.test.ts src/__tests__/ci-anti-skip-gate.contract.test.ts` (3 failed there, all three the ratchet messages above). Plan 08 must take the floors from ONE full `node scripts/mutation-runner/run.mjs`, not from these numbers.

**Total deviations:** 2 auto-fixed (1 bug, 1 blocking) plus the named ordering and census adjustments. **Impact:** none on the contract; no scope added beyond one extra gate arm.

## Issues Encountered

- Supabase MCP not available to this agent, so PROD's ledger tip was not read (see Stamp decision).
- `git merge origin/main` (the plan's prescribed way) created merge commit `4101bcb82`; it is the ledger base, so `commits:` counts only this plan's three commits.

## Known limits (recorded, not fixed)

- Two-backend interleavings are REASONED, NOT MEASURED (a worker claiming between the helper's lock and the commit; the lock wait; a real second transaction under the flip). The single-session gate proves each handler branch with a test-local trigger standing in for the second backend.
- A compose already RUNNING is not locked: the change is folded into it and picked up by the worker's marker re-read (app-backend PR). The window between that re-read and the worker's save is accepted (CONTEXT [C1, OQ-1]).
- The helper's `derive_broker_dailies` / `api_key` branch is written but not yet exercised by an arm; plan 04 (reconnect) is its caller and carries the arm.

## Threat Flags

None. The new surface is the private helper (closed to every API role, four arms plus verify) and the re-created disconnect RPC (ACL pair re-issued, ownership from `auth.uid()`, target never a parameter). T-294-01 to T-294-04 are mitigated and gated as the register says.

## Known Stubs

None.

## Next Phase Readiness

Ready for 294-02 (tombstone delete). Contract for later plans: append STEP sections to the migration ABOVE the `STEP 3` verify block and add checks INSIDE it; never rewrite a line this plan wrote (the twins carry `find` strings over them). Open items for the shipping plan (08), none a code gap here: a `prod-body-ack` pragma per changed function body that VAC-04 reports (disconnect is re-created with a new arity), regeneration of `supabase/schema/functions/*.sql` and the `NAME_SET_RATCHET` row, `COMPARED_FLOOR`, the census floors above, and `migration-reviewer` confirming the no-`BEGIN`/`COMMIT` frame. P-12: this plan moves no MT5 figure.

## Self-Check: PASSED

- FOUND: `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql`, `supabase/tests/test_key_lifecycle_recompute.sql`
- FOUND commits: `f9be87685`, `ac631ad90`, `6b83507b3` (all ancestors of HEAD)
- `git rev-list --count 4101bcb82..HEAD` = 3 before this commit; `git diff --name-only 4101bcb82..HEAD` lists only the two files
- STATE.md and ROADMAP.md untouched (orchestrator-owned); no CHANGELOG, VERSION or package.json change
