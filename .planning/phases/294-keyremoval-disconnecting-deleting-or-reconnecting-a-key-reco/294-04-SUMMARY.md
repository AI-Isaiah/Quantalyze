---
phase: 294-keyremoval
plan: 04
subsystem: database
tags: [postgres, supabase, plpgsql, security-definer, reconnect, tombstone, sql-gate, mutation-runner, acl]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "plan 01 _enqueue_lifecycle_recompute (key-scope path), plan 02 the tombstone and the three CHECKs, plan 03 fixture 49 and the 82-entry setup pattern"
provides:
  - "api_keys.reconnected_at timestamptz and GRANT SELECT (reconnected_at) TO authenticated (STEP 10, nothing in PR1 reads it from the app)"
  - "reconnect_allocator_api_key re-based on 20261126140500 with lines ADDED only (0 removed lines, measured): stamps reconnected_at = now(), raises KEY_DELETED 55000 on a tombstone, enqueues the key's derive_broker_dailies in the same transaction, enqueues no compose (STEP 11)"
  - "public.get_allocator_recompute_state() RETURNS TABLE(kind text, api_key_id uuid, status text, created_at timestamptz): STABLE SECURITY DEFINER, caller only, newest derive_allocator_equity of the caller plus the newest derive_broker_dailies of each of the caller's keys with reconnected_at set, empty without a sub claim, PUBLIC and anon hold no EXECUTE (STEP 12)"
  - "recompute gate 26 -> 38 arms, tombstone gate 40 -> 41 arms, account-identity gate 45 -> 46 arms, all biting"
affects: [294-05, 294-06, 294-08, 294-12]

actuals:
  tokens: 14700
  tasks: 3
  commits: 3
plan_head_before: 4588d75becb8e08e20494ecdce46bd36f6557a93
plan_head_after: 71c32449e1c94a7ea136d8dc18d3155d44791d81
commits: 3

tech-stack:
  added: []
  patterns:
    - "re-base by addition: the shipped function body is copied byte for byte and only lines are inserted, placed so no neighbouring twin's multi-line find string loses its adjacency (reconnected_at sits ahead of sync_status, not between sync_status and history_inclusion)"
    - "a status read over a deny-all table: definer, auth.uid() only, four columns, empty set without a sub claim, no error"
    - "twins that need a 'newest' decision seed explicit created_at values, because a gate file is one transaction and every default created_at is the same instant"

key-files:
  created: []
  modified:
    - supabase/migrations/20261221120000_key_lifecycle_tombstone.sql
    - supabase/tests/test_key_lifecycle_recompute.sql
    - supabase/tests/test_key_lifecycle_tombstone.sql
    - supabase/tests/test_api_keys_account_identity.sql

key-decisions:
  - "reconnected_at is placed ahead of sync_status in the UPDATE's SET list. Placed after history_inclusion it would force a comma onto that line (a removed line in the diff and a broken RECON-hist find); placed between sync_status and history_inclusion it breaks RECON-hist's two-line find. Ahead of sync_status both stay intact."
  - "The tombstone refusal is a plain (non-locking) SELECT of deleted_at, as the plan says. A delete that commits between that read and the UPDATE is stopped by api_keys_tombstone_is_departed, which refuses an UPDATE that clears disconnected_at on a tombstone (23514, whole reconnect rolled back). Not measured with two backends."
  - "No setup addition was needed for test_api_keys_account_identity.sql: its list is identical to the recompute gate's list minus the migration, and the recompute gate already applies the migration on it. The migration was appended LAST and nothing else."

patterns-established:
  - "Status-read gate recipe: kr_state(p_sub) returns the rows as one jsonb array ordered by kind; an exact jsonb equality catches an extra column, an extra row and a wrong tenant in one comparison"

requirements-completed: ["KEY-01", "KEY-02"]

coverage:
  - id: D1
    description: "A reconnect stamps reconnected_at with the transaction time and enqueues exactly one in-flight derive_broker_dailies for the key (api_key_id set, allocator_id NULL, created_at equal to reconnected_at) and no derive_allocator_equity; a sole failed_retry key derive is promoted in place and a pending one is reused"
    requirement: "KEY-01"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_recompute.sql#KR-RECONNECT,KR-RECONNECT-FOLD (pg-lane runner RED/GREEN and local-stack psql)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A reconnect of a tombstone raises 55000 KEY_DELETED, changes nothing (deleted_at, disconnected_at, credentials, reconnected_at) and enqueues nothing"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-RECONNECT-REFUSED"
        status: pass
    human_judgment: false
  - id: D3
    description: "The status read answers the signed-in caller only, with exactly the four columns, the newest job per target, no error text, no metadata, no job id, an empty set without a sub claim; PUBLIC and anon hold no EXECUTE"
    requirement: "KEY-01"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_recompute.sql#FN-STATUS-SHAPE,FN-STATUS-SECDEF,FN-STATUS-STABLE,FN-STATUS-PATH,ACL-STATUS-PUBLIC,ACL-STATUS-ANON,ACL-STATUS-AUTH,KR-STATUS-OWNER,KR-STATUS-COLUMNS,KR-STATUS-NEWEST"
        status: pass
    human_judgment: false
  - id: D4
    description: "The re-based reconnect still proves the shipped refusal behaviour: the nine RECON twins now edit the new migration's body and each still bites its own arm; deleting a holder through the RPC keeps the dependent's share identity pointing at the tombstone"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_api_keys_account_identity.sql#RECON-twin,RECON-ok,RECON-hist,RECON-tenant,RECON-other-exchange,RECON-server-other,RECON-server-null,RECON-server-keynull,RECON-server-same,ACCT-j,ACCT-j-TOMB"
        status: pass
    human_judgment: false
  - id: D5
    description: "A reconnect racing a delete (two backends) never revives a tombstone: reasoned from the CHECK api_keys_tombstone_is_departed, not measured"
    requirement: "KEY-02"
    verification: []
    human_judgment: true
    rationale: "No test runs two backends against each other; the single-session arms prove the refusal and the CHECK is the backstop for the interleaving."
---

# Phase 294 Plan 04: reconnect recomputes, refuses a tombstone, and the owner-scoped status read Summary

**A reconnect now stamps `reconnected_at`, refuses a tombstone with 55000 `KEY_DELETED` and enqueues the key's own `derive_broker_dailies` in the same transaction; `get_allocator_recompute_state()` gives the signed-in owner, and only the owner, four columns of job state; the re-based reconnect body is the shipped one plus added lines (0 removed, measured), and every gate that edits or applies it bites: 38/38 recompute, 41/41 tombstone, 46/46 account identity, 5/5 exchange-not-writable.**

## Performance

- **Duration:** wall clock not recorded precisely (about 1 h 15 min including a 4-file mutation re-run of about 12 min)
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files:** 4 modified, 0 created

## Accomplishments

- **STEP 10** `ALTER TABLE public.api_keys ADD COLUMN reconnected_at timestamptz`, a `COMMENT ON COLUMN` (the last reconnect; a key keeps only its latest change), and `GRANT SELECT (reconnected_at) ON public.api_keys TO authenticated` with the DEPLOY ORDER sentence (the app reads it only after PROD has applied this).
- **STEP 11** `reconnect_allocator_api_key(uuid)` copied byte for byte from `20261126140500`; ADDED: the `v_deleted_at` declaration; right after the ownership check a separate `SELECT deleted_at INTO` and `RAISE EXCEPTION 'KEY_DELETED' USING ERRCODE = '55000'` (constant message, before any write and before the venue refusal); `reconnected_at  = now(),` in the UPDATE's SET list; `PERFORM public._enqueue_lifecycle_recompute('derive_broker_dailies', p_api_key_id);` after the UPDATE. No compose is enqueued (RESEARCH Q2). The `KEY_VENUE_ALREADY_CONNECTED` block is untouched. The ACL pair is re-issued.
- **STEP 12** `get_allocator_recompute_state()`: plpgsql, STABLE, SECURITY DEFINER, `search_path = public, pg_catalog`; `auth.uid()` NULL returns nothing; part (a) the caller's newest `derive_allocator_equity`, part (b) a lateral newest `derive_broker_dailies` for each of the caller's keys with `reconnected_at` set. Four columns; `COMMENT ON FUNCTION` carries the empty-without-sub warning. Verify block asserts one overload, the result string, `prosecdef`, `provolatile = 's'`, the search_path and the ACL, catalogue only.
- **Verify block** gained a nested block for `reconnected_at` (exists, authenticated column SELECT true via the column-level probe, anon false) and the reconnect (one overload, definer, pinned path, ACL, no PUBLIC EXECUTE), and one for the status read.
- **Recompute gate** 26 -> 38 arms: KR-RECONNECT, FN-STATUS-SHAPE, FN-STATUS-SECDEF, FN-STATUS-STABLE, FN-STATUS-PATH, ACL-STATUS-PUBLIC, ACL-STATUS-ANON, ACL-STATUS-AUTH, KR-STATUS-OWNER, KR-STATUS-COLUMNS, KR-STATUS-NEWEST, KR-RECONNECT-FOLD.
- **Tombstone gate** 40 -> 41 arms: KD-RECONNECT-REFUSED.
- **Account-identity gate** 45 -> 46 arms: setup gains the migration LAST; the nine RECON twins are re-pointed; ACCT-j now proves the FK action with a true `DELETE` as the session owner; ACCT-j-TOMB is new.

## Task Commits

1. **Task 1 (tracer): a reconnect stamps reconnected_at and enqueues the key's derive** - `d166f954c` (feat)
2. **Task 2: status read, its arms, the fold arm and the tombstone refusal arm** - `4d34669fc` (feat)
3. **Task 3: account-identity gate re-based** - `71c32449e` (test)

`commits: 3` is `git rev-list --count 4588d75be..HEAD` (measured from the persisted ledger).

## Verification (pasted)

### The nine RECON `find` occurrence counts in the new migration (script: each `find` string counted in `20261221120000_key_lifecycle_tombstone.sql`, taken before the re-point)

```
RECON-twin count=1 declared=1
RECON-ok count=1 declared=1
RECON-hist count=1 declared=1
RECON-tenant count=1 declared=1
RECON-other-exchange count=1 declared=1
RECON-server-other count=1 declared=1
RECON-server-null count=1 declared=1
RECON-server-keynull count=1 declared=1
RECON-server-same count=1 declared=1
```

### The reconnect body diff (acceptance)

```
git show origin/main:supabase/migrations/20261126140500_api_keys_venue_server_index.sql > recon-shipped.sql   (exit 0)
diff <(shipped reconnect body) <(new reconnect body) | grep -ac '^<'        -> 0   (shipped body: 73 lines; all 73 kept)
```

### Recompute gate, narrowed runner (the repo file is never edited; the runner mutates scratch copies, so there is nothing to restore by hand and `git status` was clean before and after every run)

```
node scripts/mutation-runner/run.mjs --file supabase/tests/test_key_lifecycle_recompute.sql
  baseline  supabase/tests/test_key_lifecycle_recompute.sql — exit 0
  arm KR-RECONNECT             exit   3  RED (identity ok)
  arm FN-STATUS-SHAPE          exit   3  RED (identity ok)
  arm FN-STATUS-SECDEF         exit   3  RED (identity ok)
  arm FN-STATUS-STABLE         exit   3  RED (identity ok)
  arm FN-STATUS-PATH           exit   3  RED (identity ok)
  arm ACL-STATUS-PUBLIC        exit   3  RED (identity ok)
  arm ACL-STATUS-ANON          exit   3  RED (identity ok)
  arm ACL-STATUS-AUTH          exit   3  RED (identity ok)
  arm KR-STATUS-OWNER          exit   3  RED (identity ok)
  arm KR-STATUS-COLUMNS        exit   3  RED (identity ok)
  arm KR-STATUS-NEWEST         exit   3  RED (identity ok)
  arm KR-RECONNECT-FOLD        exit   3  RED (identity ok)
  restore   supabase/tests/test_key_lifecycle_recompute.sql — exit 0
arms: 38/38/0   (executed/annotated/waived)
biting: 38
lane-invocations: 38   (plus 1 baseline / 1 restore leg(s))
No defects in the narrowed scope.
```

(The 26 earlier arms each also read `exit 3  RED (identity ok)`; Task 1's own run printed `arms: 27/27/0`, `biting: 27`, `lane-invocations: 27`, `arm KR-RECONNECT exit 3 RED (identity ok)`.) The baseline line is the GREEN (pristine copy exit 0); the `restore` line is the second GREEN after every arm.

### Tombstone gate

```
arms: 41/41/0   biting: 41   lane-invocations: 41   (plus 1 baseline / 1 restore leg(s))
  baseline  supabase/tests/test_key_lifecycle_tombstone.sql — exit 0
  arm KD-RECONNECT-REFUSED     exit   3  RED (identity ok)
  restore   supabase/tests/test_key_lifecycle_tombstone.sql — exit 0
No defects in the narrowed scope.
```

### Account-identity gate

```
arms: 46/46/0   biting: 46   lane-invocations: 46   (plus 1 baseline / 1 restore leg(s))
  baseline  ... exit 0
  arm ACCT-j          exit 3  RED (identity ok)
  arm ACCT-j-TOMB     exit 3  RED (identity ok)
  arm RECON-twin / -ok / -hist / -tenant / -other-exchange / -server-other / -server-null / -server-keynull / -server-same
                      each exit 3  RED (identity ok)
  restore   ... exit 0
No defects in the narrowed scope.
```

Before this plan the file carried 45 `RED-UNDER-M` lines, now 46; `grep -a 'RED-UNDER-M:' ... | grep -ac 20261126140500` prints `0`, `... | grep -ac 20261221120000` prints `10` (nine RECON plus ACCT-j-TOMB).

### The neuter edits (named arm RED first; the exact `find`/`replace` JSON is in each arm's `RED-UNDER-M` line)

| Arm | Edit |
|---|---|
| KR-RECONNECT | remove `PERFORM public._enqueue_lifecycle_recompute('derive_broker_dailies', p_api_key_id);` from the reconnect body |
| KR-RECONNECT-FOLD | key-scope flip lookup in the helper gains `AND FALSE` in place of `AND cj.status = 'failed_retry'` |
| FN-STATUS-SHAPE | layered, two edits: `last_error text` added to `RETURNS TABLE` and to the migration's own verify string |
| FN-STATUS-SECDEF / -STABLE / -PATH | post-apply `ALTER FUNCTION ... SECURITY INVOKER` / `VOLATILE` / `RESET search_path` |
| ACL-STATUS-PUBLIC / -ANON / -AUTH | post-apply `GRANT ... TO PUBLIC` / `GRANT ... TO anon` / `REVOKE ... FROM authenticated` |
| KR-STATUS-OWNER | drop `WHERE cj.allocator_id = v_uid` from part (a) |
| KR-STATUS-COLUMNS | part (a) selects `COALESCE(cj.last_error, cj.status)` (same column count and types, so FN-STATUS-SHAPE stays green; the error text leaks through `status`) |
| KR-STATUS-NEWEST | part (a) `ORDER BY cj.created_at ASC, cj.id ASC` |
| KD-RECONNECT-REFUSED | `IF v_deleted_at IS NOT NULL THEN` becomes `IF FALSE THEN` (the CHECK then answers 23514, which the arm names as a failure) |
| ACCT-j-TOMB | `_tombstone_api_key`'s UPDATE becomes a `DELETE FROM public.api_keys WHERE id = p_api_key_id AND deleted_at IS NULL` |
| RECON-* (nine) | their original find/replace pairs, unchanged, now against the new migration's reconnect body |

### Every gate file whose `RED-UNDER-SETUP` applies this migration, re-run after the last append (plan third verify; 4 found)

```
clean: test_api_keys_account_identity.sql            arms: 46/46/0
clean: test_api_keys_exchange_not_user_writable.sql  arms: 5/5/0
clean: test_key_lifecycle_recompute.sql              arms: 38/38/0
clean: test_key_lifecycle_tombstone.sql              arms: 41/41/0
gate files re-run: 4
```

### Local stack (`scripts/local-stack/run.sh up`, this migration replayed on the dump; torn down afterwards)

```
test_key_lifecycle_recompute.sql   exit 0   ALL 38 ARMS EXECUTED
test_key_lifecycle_tombstone.sql   exit 0   ALL 41 ARMS EXECUTED
test_api_keys_account_identity.sql exit 0   PASS (ACCT behavioural) / (ACCT/HIST grants) / (HIST behavioural) / (RECON behavioural)
privileges: has_column_privilege(authenticated, api_keys.reconnected_at, SELECT)=t, has_table_privilege(authenticated, api_keys, SELECT)=f, has_column_privilege(anon, ..., reconnected_at)=f
get_allocator_recompute_state() result: TABLE(kind text, api_key_id uuid, status text, created_at timestamp with time zone)
run.sh down -> down complete;  --assert-teardown -> surviving quantalyze containers -> 0;  docker ps | grep -c supabase -> 0
```

Lints: `lint-sql-gates` 0 findings (138 files), `lint-migration-role-switch` 0 refusals, `lint-migration-data-dependence` 83 refusals all allowlisted, 0 NEW, `lint-app-guc` 0 findings.

## Account-identity re-base (Task 3 report)

- **Setup additions:** none beyond the migration itself, appended LAST. This file's list is identical to the recompute gate's list minus the migration, and the recompute gate already applies the migration on it; the baseline ran green on the first attempt.
- **Nine re-pointed arm ids:** RECON-twin, RECON-ok, RECON-hist, RECON-tenant, RECON-other-exchange, RECON-server-other, RECON-server-null, RECON-server-keynull, RECON-server-same (the `file` field only; `find` and `replace` strings untouched).
- **RECON assertions changed:** none. No RECON arm asserted the absence of a `compute_jobs` row.
- **ACCT-j** keeps proving the `ON DELETE SET NULL` action and the kind-clearing trigger: its holder delete is now `DELETE FROM api_keys WHERE id = k_h` as the session owner, its assertion and its twin unchanged except the failure text.
- **ACCT-j-TOMB** (new, right after ACCT-j): a fresh holder and dependent, the holder deleted through `delete_allocator_api_key`; the holder row survives with `deleted_at` set and the dependent still names it with `account_share_kind = 'duplicate'`.

### Interim-window note (KEY-04 / Phase 295)

After a holder key is deleted through the RPC, a dependent key's kept `account_share_kind` marker (for example `duplicate`) points at a TOMBSTONE, and ACCT-j-TOMB pins that on purpose (identity kept, CONTEXT "The tombstone"). How a tombstone holder is counted once is owned by Phase 295 (KEY-04) and is out of scope here: named, not changed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] KR-STATUS-COLUMNS arm added**
- **Found during:** Task 2
- **Issue:** the plan's must_haves prohibition (T-294-13, privacy) resolves to "gate arms KR-STATUS-OWNER and KR-STATUS-COLUMNS", but Task 2's arm list names no KR-STATUS-COLUMNS arm. FN-STATUS-SHAPE alone cannot catch a leak through an existing column.
- **Fix:** KR-STATUS-COLUMNS seeds a failed compose and a failed key derive carrying a `last_error` and metadata, and asserts no secret string and no job id appears anywhere in the answer and that every row carries exactly the four keys. Its twin (the `COALESCE(cj.last_error, cj.status)` edit) leaves the result type unchanged, so it is the arm that fires first. Recompute gate is 38 arms (plan floor 36).
- **Files modified:** `supabase/tests/test_key_lifecycle_recompute.sql`
- **Commit:** 4d34669fc

**2. [Rule 1 - Bug] Plan's expected result string was not what Postgres prints**
- **Found during:** Task 2
- **Issue:** the plan says `pg_get_function_result` equals `TABLE(... created_at timestamptz)`; Postgres prints `timestamp with time zone`.
- **Fix:** the verify block and FN-STATUS-SHAPE compare against the printed form, measured on the real stack. The `RETURNS TABLE` declaration still uses `timestamptz`.
- **Commit:** 4d34669fc

**Total deviations:** 2 (1 Rule 2, 1 Rule 1). **Impact:** none on the contract.

### Notes (not deviations)

- The first `scripts/local-stack/run.sh up` after a `down` failed once with `supabase_analytics_quantalyze container is not ready: unhealthy`; a second `up` after `--assert-teardown` (0 containers) succeeded. A local container-health flake, unrelated to this change.
- P-12 (155.2 freeze), recorded for the coordinator as the plan asks: an MT5 reconnect now runs the key's `derive_broker_dailies` on demand instead of waiting for the nightly 00:40 UTC fan-out. It is the same derive code under the same frozen rules; no valuation, conversion or annualisation rule moves. The founder's nod on this wording is asked before the merge (CONTEXT [P-12, A7], RESEARCH Q13).

## Known and expected red (not fixed here, per the orchestrator's note)

The census assertions that count corpus files and annotations (`mutation-runner-floors`, `lint-sql-gates.test.ts`, `mutation-annotation-parser.test.ts`) move with every plan's arms and are plan 08's ratchet; the old hard-delete gates are plan 06's. Not run or touched here.

## Known Stubs

None.

## Threat Flags

None. T-294-13 (status read leaks) is closed by KR-STATUS-OWNER, KR-STATUS-COLUMNS and FN-STATUS-SHAPE; T-294-14 by ACL-STATUS-*; T-294-15 by the refusal before any write plus the plan 02 CHECK (KD-RECONNECT-REFUSED); T-294-16 by the copied ownership check running before the enqueue (RECON-tenant still bites on the live body).

## Not claimed

The reconnect-versus-delete interleaving (two backends) is reasoned from `api_keys_tombstone_is_departed`, not measured: the refusal is a non-locking read, so a delete committing between it and the UPDATE reaches the CHECK, which aborts the reconnect with 23514 and rolls everything back, tombstone intact. This is routed to the human-judgment class in the coverage block (D5).

## Next Phase Readiness

Plan 05 can build on the same migration (append above the verify block). A gate that needs a client-role owner on `api_keys` still reuses fixture 49 from plan 03. The app-backend PR may read `reconnected_at` and call `get_allocator_recompute_state()` only after PROD has applied this migration (deploy order recorded in the migration).

## Self-Check: PASSED

- `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql`, `supabase/tests/test_key_lifecycle_recompute.sql`, `supabase/tests/test_key_lifecycle_tombstone.sql`, `supabase/tests/test_api_keys_account_identity.sql`: present and modified.
- Commits `d166f954c`, `4d34669fc`, `71c32449e`: ancestors of HEAD.
- `grep -ac "TEST FAILED (KR-STATUS-" supabase/tests/test_key_lifecycle_recompute.sql` prints 3 (>= 2); account-identity `RED-UNDER-M` lines on `20261221120000`: 10 (>= 10); on `20261126140500`: 0.
- STATE.md and ROADMAP.md not modified.
