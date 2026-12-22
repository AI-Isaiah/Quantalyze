---
phase: 294-keyremoval
plan: 07
subsystem: database
tags: [postgres, sql-snapshots, vac-04, baseline-content-drift, rollback, local-stack, vitest]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "plans 01 to 06: migration 20261221120000_key_lifecycle_tombstone.sql with steps 1 to 16 and the re-based SQL gates"
provides:
  - "thirteen regenerated supabase/schema/functions snapshots (five new, eight re-based) each naming 20261221120000"
  - "five snapshot-only NAME_SET_RATCHET rows, COMPARED_FLOOR 155 -> 160, baseline-content-drift findings 0 (13 awaiting-redump)"
  - "eight derived prod-body-ack pragmas on the migration"
  - "oneaccountonce-delete-sql-exec on a frozen PRE_294 hard-delete body; holdings census re-classified"
  - "supabase/migrations/down/20261221120000-rollback.sql, proven on the local stack, refuses by name when a tombstone exists"
affects: [294-08]

actuals:
  tokens: 21000
  tasks: 3
  commits: 3
plan_head_before: 161b502e711000b6ca3a5229aac567d602bb0df4
plan_head_after: 69744271d10caa5b9550a91617807d107d36c0f7
commits: 3

key-files:
  created:
    - supabase/schema/functions/_enqueue_lifecycle_recompute.sql
    - supabase/schema/functions/_tombstone_api_key.sql
    - supabase/schema/functions/_api_key_feeds_strategy.sql
    - supabase/schema/functions/_api_key_has_history.sql
    - supabase/schema/functions/get_allocator_recompute_state.sql
    - supabase/migrations/down/20261221120000-rollback.sql
  modified:
    - supabase/schema/functions/disconnect_allocator_api_key.sql
    - supabase/schema/functions/delete_allocator_api_key.sql
    - supabase/schema/functions/reconnect_allocator_api_key.sql
    - supabase/schema/functions/check_strategy_api_key_ownership.sql
    - supabase/schema/functions/enforce_strategy_keys_owner_coherence.sql
    - supabase/schema/functions/delete_api_key_if_unreferenced.sql
    - supabase/schema/functions/cleanup_abandoned_wizard_drafts.sql
    - supabase/schema/functions/sanitize_user.sql
    - scripts/dump-sql-functions.ts
    - scripts/baseline-content-drift-check.mjs
    - supabase/migrations/20261221120000_key_lifecycle_tombstone.sql
    - src/__tests__/oneaccountonce-delete-sql-exec.test.ts
    - src/__tests__/holdings-history-reader-census.test.ts

key-decisions:
  - "oneaccountonce-delete-sql-exec loads a named PRE_294_DELETE_ALLOCATOR_API_KEY_SQL constant (the origin/main snapshot minus its generated header, byte for byte, source migration 20261104120000) in place of the live snapshot. delete.sql ran once on PROD under that body and its [H-post-write] checks require the key row gone, which the tombstone body keeps by design; the live body is pinned by the census files. delete.sql and every other assertion are untouched, and one new assertion stops the constant from silently becoming the live body."
  - "The rollback does NOT re-grant DELETE on api_keys to anon. The shipped table had it through the inherited ALL grant, but api_keys_owner matches on auth.uid(), NULL for anon, so it never deleted a row. The plan named authenticated only."
  - "The five NAME_SET_RATCHET rows were added in the Task 1 commit, not Task 2: schema:functions:check (Task 1's verify) cannot exit 0 without them."

requirements-completed: ["KEY-01", "KEY-02", "KEY-03"]

coverage:
  - id: D1
    description: "The thirteen snapshots equal the migration's bodies and schema:functions:check is current"
    requirement: "KEY-02"
    verification:
      - kind: command
        ref: "npm run schema:functions:check -> SQL function snapshot is current (158 functions); git status of supabase/schema/functions = 8 M + 5 ??; grep -l 'source migration: 20261221120000' | wc = 13"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every TS pin that reads a re-based snapshot agrees with the new body, each seen RED first (oneaccountonce-delete-sql-exec, holdings-history-reader-census)"
    requirement: "KEY-02"
    verification:
      - kind: unit
        ref: "npx vitest run (the five pins + database-types-functions-have-schema-files + baseline-content-drift-allowlist): 7 files, 296 tests passed"
        status: pass
    human_judgment: false
  - id: D3
    description: "baseline-content-drift findings 0, eight derived VAC-04 pragmas, both migration lints clean, the four gate files that apply the migration stay clean under the narrowed runner"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "node scripts/baseline-content-drift-check.mjs; node scripts/mutation-runner/run.mjs --file <each of 4 files>: arms 46/46/0, 5/5/0, 38/38/0, 56/56/0, No defects in the narrowed scope"
        status: pass
    human_judgment: false
  - id: D4
    description: "The rollback restores the shipped shapes on the local stack and refuses by name when a tombstone exists"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/down/20261221120000-rollback.sql on scripts/local-stack/run.sh up: catalogue 110true; second lane with one RPC tombstone: ROLLBACK_REFUSED_TOMBSTONES_EXIST, nothing changed"
        status: pass
    human_judgment: false
---

# Phase 294 Plan 07: snapshots, ratchets, VAC-04 acknowledgements and the manual rollback Summary

**The thirteen function snapshots are regenerated from the migration, the two TS pins that read them agree with the new bodies (the one-time delete.sql fixture on a frozen pre-294 body), content-drift reads findings 0 with each new name ratcheted and each re-based body carrying a derived `prod-body-ack`, and a manual rollback exists that refuses by name over a tombstone and restores the shipped shapes on a real stack.**

## Performance

- **Duration:** about 75 min wall clock, most of it the narrowed mutation runner on a loaded machine (the 56-arm tombstone gate alone took 23 min)
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files:** 6 created, 13 modified. No STATE.md, ROADMAP.md, CHANGELOG.md, VERSION or package.json touched.

## Task Commits

1. **Task 1 (tracer): snapshots and the pins that read them** - `14bfcc4a3` (feat)
2. **Task 2: COMPARED_FLOOR and the eight VAC-04 acknowledgements** - `7de6d9ec7` (chore)
3. **Task 3: the manual rollback** - `69744271d` (feat)

`commits: 3` is `git rev-list --count 161b502e7..HEAD` from the persisted ledger (this SUMMARY's own commit follows).

## Task 1: snapshots and pins

`git status --short supabase/schema/` after `npm run schema:functions` (158 files written):

```
 M supabase/schema/functions/check_strategy_api_key_ownership.sql
 M supabase/schema/functions/cleanup_abandoned_wizard_drafts.sql
 M supabase/schema/functions/delete_allocator_api_key.sql
 M supabase/schema/functions/delete_api_key_if_unreferenced.sql
 M supabase/schema/functions/disconnect_allocator_api_key.sql
 M supabase/schema/functions/enforce_strategy_keys_owner_coherence.sql
 M supabase/schema/functions/reconnect_allocator_api_key.sql
 M supabase/schema/functions/sanitize_user.sql
?? supabase/schema/functions/_api_key_feeds_strategy.sql
?? supabase/schema/functions/_api_key_has_history.sql
?? supabase/schema/functions/_enqueue_lifecycle_recompute.sql
?? supabase/schema/functions/_tombstone_api_key.sql
?? supabase/schema/functions/get_allocator_recompute_state.sql
```

Exactly the thirteen the contract names. `schema:functions:check` before the ratchet rows: exit 1, five `snapshot-only:` findings (the five new names). After: `SQL function snapshot is current (158 functions).` and `DRIFT-05 gate (a): baseline 153 name(s) vs migration-replay 158 name(s) -- agree, with 5 ratcheted disagreement(s) carried.`

RED against the new snapshots (before any pin was touched), `Test Files 3 failed | 3 passed (6), Tests 8 failed | 269 passed (277)`:

```
oneaccountonce-delete-sql-exec  (6 failed)
  AssertionError: stderr=psql:<stdin>:279: ERROR:  column "deleted_at" does not exist
  QUERY:  SELECT user_id, deleted_at FROM public.api_keys ... CONTEXT: PL/pgSQL function delete_allocator_api_key(uuid,boolean,text) line 15
holdings-history-reader-census  (1 failed)
  count: supabase/schema/functions/cleanup_abandoned_wizard_drafts.sql is classified existence-or-count at 0 call(s) / 1 name(s) but the walk found 0 / 2
  unclassified: supabase/schema/functions/sanitize_user.sql reads allocator_holdings (0 call(s), 1 name(s)) and has no SQL CENSUS row
  stale: SQL CENSUS row supabase/schema/functions/delete_allocator_api_key.sql (sql-write-or-trigger) names a file the walk no longer finds reading allocator_holdings
legacyretire-runbook-forms  (1 failed)  Error: Test timed out in 5000ms  (load flake, see Deviations)
```

What each fix is:

- **oneaccountonce-delete-sql-exec**: new `PRE_294_DELETE_ALLOCATOR_API_KEY_SQL` constant (declaration plus use, so `grep -ac` prints 4), the origin/main snapshot minus the generated header, first confirmed to name `20261104120000_drop_allocator_equity_snapshots.sql`, with no backtick, `${` or backslash in the body, so nothing needed escaping. It is loaded where the test loaded the delete snapshot (`fn("delete_allocator_api_key.sql")` count is now 0). New assertion: the constant contains `p_cascade_holdings boolean DEFAULT false` and not `_tombstone_api_key`. `delete.sql` and every other assertion are unchanged; `git diff --name-only origin/main -- docs/runbooks/oneaccountonce/` prints 0. The header comment of the test records why.
- **holdings-history-reader-census**: the sweep's row moves to `names: 2` (its two `NOT EXISTS` probes, hard-delete step and tombstone step), the `delete_allocator_api_key.sql` row is dropped with a comment (the tombstone body no longer names the table), and `sanitize_user.sql` gains a `sql-write-or-trigger` row with `names: 1` (the D-02-1 holdings delete). Nothing loosened.

PROOF-01 for the new constant assertion (neuter, RED, byte restore, GREEN):

```
backup: cp src/__tests__/oneaccountonce-delete-sql-exec.test.ts scratchpad/oao.bak ; cmp -> backup-ok
neuter: sed appends " _tombstone_api_key" to the constant's "-- source migration: 20261104120000_drop_allocator_equity_snapshots.sql" line
npx vitest run src/__tests__/oneaccountonce-delete-sql-exec.test.ts -t "frozen delete body"
  RED   × the frozen delete body is still the pre-294 hard delete: the two-argument signature, no tombstone helper
        AssertionError: expected '-- source migration: 20261104120000_d…' not to contain '_tombstone_api_key'
restore: cp oao.bak -> test file ; cmp -> restored ; git status of the file: clean
  GREEN Tests  1 passed | 43 skipped (44)
```

Green after: the five pins plus `database-types-functions-have-schema-files` plus `baseline-content-drift-allowlist`, `--testTimeout 60000`: `Test Files 7 passed (7), Tests 296 passed (296)`.

## Task 2: ratchets and VAC-04

`node scripts/baseline-content-drift-check.mjs` BEFORE any edit of this plan (snapshots regenerated, floor still 155):

```
baseline-content-drift: functions compared 160 -- MATCH 144, DRIFT 11, SNAPSHOT_MISSING 5, SNAPSHOT_ONLY 0, UNCOMPARABLE 0
baseline-content-drift: allowlisted rows 3 -- check_fan_in_ready/1, reject_sentinel_writes/0, retention_delete_guard/0
baseline-content-drift: findings 0
baseline-content-drift: awaiting-redump 13
```

AFTER (identical, floor now 160): same four lines, `findings 0`, and the script lists `awaiting get_allocator_recompute_state/0 -- SNAPSHOT_MISSING, source migration 20261221120000_key_lifecycle_tombstone.sql is not carried by the dump yet` beside the other twelve. `--self-test`: `67 assertions (declared 67)`.

- **Ratchet rows added** (`scripts/dump-sql-functions.ts`, `NAME_SET_RATCHET`, each `side: "snapshot-only"`, `capturedAt: "2026-12-21"`, `clearedBy` the re-dump taken after the migration applied to PROD): `_enqueue_lifecycle_recompute`, `_tombstone_api_key`, `_api_key_feeds_strategy`, `_api_key_has_history`, `get_allocator_recompute_state`. They were required by `schema:functions:check`, which is why they sit in the Task 1 commit. The two arity changes (`disconnect` 1 to 2, `delete` 2 to 3) did NOT produce a name-set finding (the name is unchanged), so no row was added for them, as the plan's "exactly the rows the script names" requires.
- **COMPARED_FLOOR 155 -> 160**, the `functions compared 160` the script printed, with a dated Phase 294 comment in the file's existing form.
- **Pragmas**: eight `-- prod-body-ack: <sha256>` lines at the top of the migration (comment lines only; `git diff -U0` shows 25 added lines, all comments). Derivation for each, `git show origin/main:supabase/schema/functions/<fn>.sql > scratch; node scripts/sql-body-normalize.mjs --diff-bodies supabase/schema/functions/<fn>.sql scratch`, origin/main at `c4b74f1c8`, the fifth column (`live`) pasted:

```
DRIFT reconnect_allocator_api_key             1  d44a7b97...  f2e69a2d7d582c25af13b2fe97fc333b999610bb9f5ef7b6dacc4408ee693340  8
DRIFT check_strategy_api_key_ownership        0  b9574c7c...  273d57147f6ce728b57e0c89a8595b1185b36e344d592d66b0b25e9a485c3858  20
DRIFT enforce_strategy_keys_owner_coherence   0  ee4dd13d...  eaf212f179b5d01ae1b048c453b76d70631b08be4c968988502329f080969dae  8
DRIFT delete_api_key_if_unreferenced          1  bd722bc3...  474d80fd5c553b4e2484232deef9c8484d41b9b0316211665e96eae6787a897d  23
DRIFT cleanup_abandoned_wizard_drafts         0  7cf521e3...  53888e9d49853ca0f4cc2438a19e464d6c57a48f72a853e19653538f3b718631  17
DRIFT sanitize_user                           1  1f53e384...  404f0f4c8d5c6f7f82a355f6d283695bc8345ce2375087e33d8bb7bce935ba9e  1
DRIFT disconnect_allocator_api_key            1  0aac0093...  2887372ab0c2c958bbc99b36cad97198a465c60804d4281daa932d4102fdb4af  19
DRIFT delete_allocator_api_key                2  b80fa14b...  c6780b8ed5e9b508760ad735024e146cb97537a2215d689b3c50cb4d50dc0ecc  39
```

The derivation DID name the dropped-and-recreated `disconnect` and `delete` (they are existing names on PROD with a different argument list), so they carry pragmas: eight, not the plan's floor of six. They are origin/main's bodies standing in for PROD: each is earned only when VAC-04 on the PR reports the same hash for PROD; none was typed from a gate log.

- `grep -ac '^-- prod-body-ack: [0-9a-f]\{64\}$'` prints 8. `lint-migration-data-dependence: ... 83 refusal(s), 83 allowlisted, 0 NEW.` `lint-migration-role-switch: ... 0 refusal(s).`
- `git diff --name-only -- supabase/schema/baseline.sql supabase/schema/baseline-carried-migrations.txt` prints 0.
- **The four gate files that RED-UNDER-SETUP-apply the migration**, `node scripts/mutation-runner/run.mjs --file <F>`, all `No defects in the narrowed scope.`:

```
test_api_keys_account_identity.sql           arms: 46/46/0  biting: 46  lane-invocations: 46
test_api_keys_exchange_not_user_writable.sql arms: 5/5/0    biting: 5   lane-invocations: 5
test_key_lifecycle_recompute.sql             arms: 38/38/0  biting: 38  lane-invocations: 38
test_key_lifecycle_tombstone.sql             arms: 56/56/0  biting: 56  lane-invocations: 56
```

(The first file was run twice: the first run reported only `dirty-checkout` because I created the rollback file while it ran. The re-run on a still tree is the figure above.) No census or floor value was edited; those are plan 08's.

## Task 3: the rollback

`supabase/migrations/down/20261221120000-rollback.sql`, one transaction, header in the shape of `down/20261220120000-rollback.sql` (manual, WHAT IT UNDOES, WHAT ROLLING BACK COSTS, ORDER, the ledger-row warning, the marker query). Body: a guard that raises `ROLLBACK_REFUSED_TOMBSTONES_EXIST` (55000) when any `api_keys.deleted_at` is set; CREATE OR REPLACE of the six re-based bodies (reconnect, the two link triggers, `delete_api_key_if_unreferenced`, `cleanup_abandoned_wizard_drafts`, `sanitize_user`) from the origin/main snapshots, each with its ACL and shipped COMMENT re-issued; DROP then CREATE of the one-argument disconnect and two-argument delete with the shipped ACL pair; drop of the five new functions; `GRANT DELETE ON public.api_keys TO authenticated`; revoke of the two column grants; drop of the three CHECKs; `api_key_encrypted` NOT NULL back; drop of both columns; a catalogue verify (overloads, ACLs, bodies naming no Phase 294 helper or column, columns, constraints, NOT NULL, DELETE). `grep -ac ORDER` prints 1.

Proof on `scripts/local-stack/run.sh up` (migration replayed on the dump), lane one:

```
psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/down/20261221120000-rollback.sql
NOTICE:  rollback 20261221120000: the shipped function shapes, ACLs and api_keys columns are back.   COMMIT
catalogue:  110true
  (disconnect pronargs=1: 1, delete pronargs=2: 1, deleted_at column: 0, authenticated DELETE: true)
five new functions: 0 ; reconnected_at column: 0 ; tombstone CHECKs: 0 ; api_key_encrypted attnotnull: t ; anon DELETE: f
proacl, all eight re-created functions, anon absent everywhere:
  disconnect(uuid) {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
  delete(uuid,boolean) {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
  reconnect(uuid), delete_api_key_if_unreferenced(uuid): same three grantees
  cleanup_abandoned_wizard_drafts(), sanitize_user(uuid), the two link triggers: {postgres, service_role}
teardown: run.sh down -> "down complete"; run.sh --assert-teardown -> "surviving quantalyze containers -> 0"
```

Lane two (fresh replay, so no rolled-back lane was left behind): one user and one live key seeded, `delete_allocator_api_key(<key>, false, NULL)` called through the RPC with the owner's `request.jwt.claims`, giving `tombstoned t, creds_wiped t`; then the rollback:

```
psql:supabase/migrations/down/20261221120000-rollback.sql:96: ERROR:  ROLLBACK_REFUSED_TOMBSTONES_EXIST: 1 api_keys row(s) carry deleted_at. Their credentials are already wiped and cannot be restored; the shipped NOT NULL on api_key_encrypted cannot hold them. Nothing was changed.
after: delete_allocator_api_key pronargs=3: 1, deleted_at column: 1   (nothing changed)
teardown: down complete; --assert-teardown -> 0 surviving containers
```

## Deviations from Plan

**1. [Rule 3 - Blocking] The NAME_SET_RATCHET rows landed in the Task 1 commit.** Task 1's verify is `schema:functions:check` exit 0, which cannot pass without the five rows (Task 2's file). Moved, not changed. Commit `14bfcc4a3`.

**2. [Observation, no change] Three of the five named pins did not red on the snapshots.** `audit-coverage.test.ts` and `strategies-published-sole-writer-guard.test.ts` do not read the regenerated snapshot files and passed unchanged, so they are not edited (an edit to pass would be a loosening). `legacyretire-runbook-forms.test.ts` failed once on the default 5000 ms timeout (`placeholder __VERSION__ is refused with "202611011200000"`, a spawned-process test) with the machine at load average 12 to 15; it is green, 185/185, at `--testTimeout 60000` and unrelated to the snapshots. Not changed.

**3. [Rule 3 - Blocking, shared resource, REPORT TO THE ORCHESTRATOR] My first `local-stack run.sh up` collided with another worktree's stack.** The Supabase local stack uses the fixed project id `quantalyze` and fixed ports, so only one can exist on the machine. At about 03:50 SAST another executor (worktree `quantalyze-289-p07v`, `.stack-env` written 03:49) had just booted one; my `up` printed "supabase start is already running", failed its baseline load (`type "match_decision_kind" already exists`) and its failure handler tore the stack down (`[local-stack] tearing down (exit=3)`). That worktree's lane was killed from under it. I did not start or stop anything of theirs afterwards; my two later boots were started and stopped by me, each with `docker ps` empty beforehand, and both are torn down (0 containers). If plan 289's executor reports a lost stack around 03:50 SAST, this is why. Two parallel executors cannot both use `run.sh up`; a lock is the durable fix and is not in this plan.

**4. [Decision] DELETE on `api_keys` is re-granted to `authenticated` only,** as the plan says, not to `anon` (see key-decisions). If a byte-identical ACL is wanted, add `anon` to that one GRANT.

**Total deviations:** 1 auto-fixed (Rule 3), 1 shared-resource incident, 2 recorded decisions/observations. **Impact:** none on the contract; the incident cost the other plan a lane restart.

## Authentication Gates

None.

## Known Stubs

None.

## Threat Flags

None. The rollback adds no network endpoint, auth path or table; it is a manual file off the auto-apply path.

## Next Phase Readiness

Ready for plan 08 (census): `mutation-runner-floors`, `lint-sql-gates` and `mutation-annotation-parser` census assertions are expected red until it moves them, as the orchestrator noted. This plan did not run the full runner.

## Self-Check: PASSED

- 13 snapshot files carry `source migration: 20261221120000`; `schema:functions:check` current; `baseline-content-drift: findings 0`.
- Commits `14bfcc4a3`, `7de6d9ec7`, `69744271d` are ancestors of HEAD; `git status --short | grep -v '^??'` is empty; STATE.md and ROADMAP.md untouched.
- `docker ps -q` prints nothing; both lanes torn down and `--assert-teardown` measured 0.
