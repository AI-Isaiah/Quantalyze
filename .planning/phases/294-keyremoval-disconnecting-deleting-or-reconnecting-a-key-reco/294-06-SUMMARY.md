---
phase: 294-keyremoval
plan: 06
subsystem: database
tags: [postgres, sql-gate, mutation-runner, tombstone, vitest, live-db, cascade]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "plans 01 to 05: delete_allocator_api_key(uuid, boolean, text) as a tombstone, the strategy-link refusal, REVOKE DELETE on api_keys from authenticated and anon, the sweep re-bases, KD-HISTORY-KEPT in the tombstone gate"
provides:
  - "flow-prices arm 6, nav-marks arm 6 and clock-readings arm 7a prove ON DELETE CASCADE through a true DELETE of the api_keys row as the session owner, each twin unchanged and still biting"
  - "test_api_key_delete_atomicity.sql on the tombstone contract: arity 3, the three-argument signature in the privilege probes, no DELETE FROM in the RPC body, advisory lock and lock_timeout pins kept, Part 2(e) added, Part 3 rewritten"
  - "delete-allocator-api-key-rpc.test.ts pins the tombstone on the live-DB lane: holdings kept for cascade false and true, 42501 cross-user, 23503 KEY_LINKED_TO_STRATEGY"
affects: [294-07, 294-08]

actuals:
  tokens: 13600
  tasks: 2
  commits: 2
plan_head_before: e6a453b1229940d6d8a36a284fb34af0fca4dcae
plan_head_after: 08b5f898150f78686e7e25462f11d3732c2bc098
commits: 2

key-files:
  created: []
  modified:
    - supabase/tests/test_api_key_flow_prices.sql
    - supabase/tests/test_api_key_nav_marks.sql
    - supabase/tests/test_mt5_server_clock_readings.sql
    - supabase/tests/test_api_key_delete_atomicity.sql
    - src/__tests__/delete-allocator-api-key-rpc.test.ts

key-decisions:
  - "Clock-readings arm 7a keeps request.jwt.claims set around its direct delete (only the SET LOCAL ROLE authenticated window went). The 7b twin admits the cascade only for a signed-in caller, so 7a must still pass signed in or that twin would name 7a first and stop being a bite."
  - "The atomicity gate's 'single-statement NOT EXISTS' pin on delete_api_key_if_unreferenced was REPLACED, not dropped: plan 05 turned the body into lock then link predicate then history branch, so the pin now names FOR UPDATE, auth.uid(), _api_key_feeds_strategy, _api_key_has_history and _tombstone_api_key, and the M-0347 owner gate stays pinned functionally in Part 2 (a) to (d)."

requirements-completed: ["KEY-02", "KEY-03"]

coverage:
  - id: D1
    description: "The three FK-cascade erasure arms still prove ON DELETE CASCADE through a true delete and each twin still reddens its own arm first"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "node scripts/mutation-runner/run.mjs --file supabase/tests/test_api_key_flow_prices.sql | test_api_key_nav_marks.sql | test_mt5_server_clock_readings.sql (arms 13/13/0, 11/11/0, 24/24/0, No defects in the narrowed scope); psql on the local stack, each ALL N ARMS EXECUTED"
        status: pass
    human_judgment: false
  - id: D2
    description: "test_api_key_delete_atomicity.sql asserts arity 3, the tombstone shape, history kept, no last-key wipe, the cascade flag ignored, idempotence and the sweep's history branch"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_api_key_delete_atomicity.sql Parts 1 to 3 on the local stack (the old file RED, the new file green)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The live-DB RPC test pins the tombstone: a key with holdings is tombstoned with the holdings kept (no 23503), cross-user is 42501, a linked key is refused 23503 KEY_LINKED_TO_STRATEGY"
    requirement: "KEY-03"
    verification:
      - kind: integration
        ref: "npx vitest run --config vitest.livedb.config.ts src/__tests__/delete-allocator-api-key-rpc.test.ts (Tests 5 passed, 0 skipped; the old file 3 failed against the same stack)"
        status: pass
    human_judgment: false
---

# Phase 294 Plan 06: the existing gates agree with the tombstone, and none was weakened Summary

**The three FK-cascade erasure arms now delete the `api_keys` row outright as the session owner and still bite their own twins; the sql-tests-only atomicity gate and the live-DB RPC test assert the tombstone contract (arity 3, credentials NULL, `deleted_at` set, holdings and derived rows kept, the cascade flag ignored, a strategy-linked key refused 23503), each seen RED on its old assertion first.**

## Performance

- **Duration:** about 35 min of wall clock on a machine at load average 12 to 30 (most of it the narrowed runner, run at `nice -n 19`)
- **Tasks:** 2 (1 tracer, 1 auto)
- **Files:** 5 modified, 0 created. The migration was not touched.

## Accomplishments

- **Task 1 (tracer).** In `test_api_key_flow_prices.sql` (arm 6), `test_api_key_nav_marks.sql` (arm 6) and `test_mt5_server_clock_readings.sql` (arm 7a) the role-window call of `delete_allocator_api_key(<key>, false)` became `DELETE FROM public.api_keys WHERE id = <key>` run as the session owner. Every assertion that follows, the `DELETE FROM auth.users` half, the control user and each `RED-UNDER-M` twin are byte-identical. The arm prose and the file headers now say the arm proves the FK action through a true delete and that since Phase 294 the app path keeps the rows (pointer to KD-HISTORY-KEPT). In the clock file the 7a claims are kept set around the delete (see key-decisions).
- **Task 2.** `test_api_key_delete_atomicity.sql`: Part 1 pins `pronargs = 3`, asserts the two-argument overload no longer exists (a second overload would be PGRST203), asserts no `DELETE FROM` and a `_tombstone_api_key` call in the RPC's executable body, and uses `(uuid, boolean, text)` in both privilege probes; the advisory-lock, `hashtext('alloc:' ||`, `lock_timeout=3s` and `search_path` pins are unchanged. Part 2 gained (e): an unreferenced key with a `key_inputs` row is tombstoned (returns 1, credentials NULL, history row kept) and a second call returns 0. Part 3 is rewritten: sole key (cascade true) is a tombstone with all five credential columns NULL, its holding and the derived `equity_curve` and `key_inputs` rows kept, another allocator's rows untouched; two keys (sibling stays live, holdings kept, `equity_curve` untouched); cascade false on a key with holdings no longer raises 23503 and tombstones identically; a repeat call returns 0 and leaves `deleted_at` as it was.
- `delete-allocator-api-key-rpc.test.ts`: four scenarios on the tombstone contract, called with the two shipped argument names only. The header says Phase 294 changed what the probe proves.

## Task Commits

1. **Task 1 (tracer): the three FK-cascade erasure arms prove the cascade through a true delete** - `112ff3e6d` (test)
2. **Task 2: the atomicity gate and the live-DB RPC test pin the tombstone contract** - `08b5f8981` (test)

`commits: 2` is `git rev-list --count e6a453b12..08b5f8981` from the persisted ledger (the SUMMARY commit follows it).

## Verification (pasted)

### Task 1: runner arm and biting counts, BEFORE (at the plan's start) and AFTER

```
test_api_key_flow_prices.sql         BEFORE arms: 13/13/0  biting: 13  lane-invocations: 13
                                     AFTER  arms: 13/13/0  biting: 13  lane-invocations: 13   No defects in the narrowed scope.
test_api_key_nav_marks.sql           BEFORE arms: 11/11/0  biting: 11  lane-invocations: 11
                                     AFTER  arms: 11/11/0  biting: 11  lane-invocations: 11   No defects in the narrowed scope.
test_mt5_server_clock_readings.sql   BEFORE arms: 24/24/0  biting: 24  lane-invocations: 24
                                     AFTER  arms: 24/24/0  biting: 24  lane-invocations: 24   No defects in the narrowed scope.
```

Counts are equal before and after, as required. The cascade arm's twin line, after the edit (`RED (identity ok)` means the first `TEST FAILED (N)` named the arm's own number):

```
test_api_key_flow_prices.sql         baseline exit 0   arm 6   exit 3  RED (identity ok)   restore exit 0
test_api_key_nav_marks.sql           baseline exit 0   arm 6   exit 3  RED (identity ok)   restore exit 0
test_mt5_server_clock_readings.sql   baseline exit 0   arm 7a  exit 3  RED (identity ok)   restore exit 0
                                                       arm 7b  exit 3  RED (identity ok)
```

Twins (unchanged, from the files): flow-prices arm 6 `REFERENCES public.api_keys(id) ON DELETE CASCADE` to `... ON DELETE NO ACTION` in `20261101120000`; nav-marks arm 6 `api_key_id ... REFERENCES public.api_keys(id) ON DELETE CASCADE` to `... ON DELETE RESTRICT` in `20261029120000`; clock-readings arm 7a `pg_trigger_depth() > 1` to `pg_trigger_depth() > 99`, arm 7b to `pg_trigger_depth() > 1 AND auth.uid() IS NOT NULL`, both in `20261117120000`.

The runner never edits a repo file; one nav-marks run during this plan reported `dirty-checkout` only because I was editing `delete-allocator-api-key-rpc.test.ts` at the same moment. It was re-run with the tree still: `exit 2` (the narrowed mode never exits 0), `arms: 11/11/0`, `No defects in the narrowed scope.` The figures above are from that re-run.

### Why the old arms had to change (local stack, the migration replayed on the dump)

The OLD files (saved from `HEAD` before editing) run against the migration-carrying stack:

```
flow_prices (old)   ERROR:  TEST FAILED (6): the key was not deleted, so the cascade was not exercised
nav_marks (old)     ERROR:  TEST FAILED (6): the key was not deleted, so the cascade was not exercised
clock (old)         ERROR:  TEST FAILED (7a): the key was not deleted, so the cascade was not exercised
```

The NEW files, same stack, each `exit 0`: `ALL 8 ARMS EXECUTED (1,2,3,4,5,6,7,8)` (flow prices), `ALL 11 ARMS EXECUTED` (nav marks), `ALL 24 ARMS EXECUTED` (clock readings).

### Trigger depth re-measured (the clock file's header note)

A scratch copy of the clock file with a `BEFORE DELETE` row trigger on `mt5_server_clock_readings` raising `pg_trigger_depth()`, run on the local stack, with the key row deleted outright:

```
NOTICE:  DEPTH-READING key row deleted outright: depth=2
NOTICE:  DEPTH-READING key row deleted outright: depth=2
NOTICE:  ALL 24 ARMS EXECUTED (...)
```

Two readings (the key had two stored readings), both depth 2, the same as the RPC path measured on 2026-11-17. So no expected depth changed; the header records the new reading.

### Task 2: Rule 9, the old assertions RED against the stack, then green

```
atomicity (old)   ERROR:  B5b: delete_allocator_api_key(uuid,boolean) missing
rpc test (old)    ❯ src/__tests__/delete-allocator-api-key-rpc.test.ts (5 tests | 3 failed)
                    × cascade=false + holdings present: raises 23503 FK RESTRICT; key and holdings survive
                    × cascade=true + holdings present: returns N, removes key and all N holdings atomically
                    ✓ cross-user attempt: allocator B calling with A's api_key_id raises 42501; nothing deleted
                    × cascade=false + no holdings: returns 0 and removes the key cleanly
                  AssertionError: expected +0 to be null
                  AssertionError: expected +0 to be 3 // Object.is equality
                  AssertionError: expected 1 to be +0 // Object.is equality
                   Tests  3 failed | 2 passed (5)
```

After the rewrite, same stack:

```
NOTICE:  B5b Part 1: structural/privilege posture OK.
NOTICE:  B5b Part 2: delete_api_key_if_unreferenced owner/cross-user gate OK; a history-free orphan is deleted, one with history is tombstoned (Phase 294).
NOTICE:  B5b Part 3: delete_allocator_api_key tombstones (credentials NULL, deleted_at set) and keeps the key's holdings, ...
 ✓ src/__tests__/delete-allocator-api-key-rpc.test.ts (5 tests)
 Test Files  1 passed (1)      Tests  5 passed (5)      (no skipped)
```

Plan verify commands, run as written: the atomicity gate `ok`, the vitest line `Tests 5 passed` with no `skipped` (`VERIFY-OK`), the teardown `down` then `--assert-teardown`: `surviving quantalyze containers -> 0`. `docker ps` shows 0 containers afterwards (none existed before I started the lane).

Acceptance greps: `grep -aE 'PERFORM public\.delete_allocator_api_key'` over the three cascade files counts `0` (was 3); `grep -ac 'delete_allocator_api_key(uuid, boolean, text)' supabase/tests/test_api_key_delete_atomicity.sql` prints `3`; `grep -ac 'KEY_LINKED_TO_STRATEGY' src/__tests__/delete-allocator-api-key-rpc.test.ts` prints `3`. `node scripts/lint-sql-gates.mjs`: `0 finding(s)` over 138 files. `npx eslint` on the TS test: clean.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] a plan-literal edit would have broken the 7b twin**
- **Found during:** Task 1 (reading arm 7b's twin and the header lines "7a runs with request.jwt.claims set and passes, 7b runs with them cleared")
- **Issue:** replacing the whole role window in 7a would also have dropped the JWT claims. The 7b twin admits the cascade only for `auth.uid() IS NOT NULL`, so with no claims 7a itself would fail first and the 7b twin would name 7a (not a bite).
- **Fix:** only `SET LOCAL ROLE authenticated` / `RESET ROLE` were removed in 7a; the claims are set before the delete and cleared after it. A comment says why. The runner confirms arm 7b still reddens its own arm (`arm 7b exit 3 RED (identity ok)`).
- **Files modified:** `supabase/tests/test_mt5_server_clock_readings.sql`. **Commit:** `112ff3e6d`

**2. [Rule 3 - Blocking] the atomicity gate's `NOT EXISTS` pin on delete_api_key_if_unreferenced was stale**
- **Found during:** Task 2 (plan 05 re-based that body into lock, link predicate, history branch, delete; it no longer contains `NOT EXISTS`)
- **Fix:** the pin was replaced by stricter ones on the new structure (see key-decisions), not removed or loosened. Part 2 (e) was added for the history branch, as the plan asked ("aligned with plan 05").
- **Files modified:** `supabase/tests/test_api_key_delete_atomicity.sql`. **Commit:** `08b5f8981`

**Total deviations:** 2 auto-fixed (1 Rule 1, 1 Rule 3). **Impact:** none on the locked contract; no assertion removed, no tolerance loosened, no skip, no waiver. Gate arms: 13/13, 11/11 and 24/24 are unchanged; the atomicity gate gained assertions (arity-3 overload absence, no `DELETE FROM`, tombstone call, Part 2 (e), Part 3 (d)).

## Not claimed

- The atomicity gate carries no `RED-UNDER` markers (it is sql-tests only, `unreachable:` in the runner's census), so its new assertions were checked red-first against the OLD file and green on the new file, not by a twin. The live-DB test was not neutered against a regressed RPC; its red proof is the old test failing 3 of 5 against the tombstone, and each new assertion checks an explicit tombstone or error value.
- The mutation-runner-floors, `lint-sql-gates` and `mutation-annotation-parser` census assertions were not touched (plan 08 owns them).

## Known Stubs

None.

## Threat Flags

None. T-294-20 (a re-based arm that no longer bites) is closed by the equal before and after counts and each cascade twin seen `RED (identity ok)` (Task 1), and the old assertions seen RED before the rewrite (Task 2).

## Self-Check: PASSED

- `supabase/tests/test_api_key_flow_prices.sql`, `test_api_key_nav_marks.sql`, `test_mt5_server_clock_readings.sql`, `test_api_key_delete_atomicity.sql` and `src/__tests__/delete-allocator-api-key-rpc.test.ts`: all FOUND.
- Commits `112ff3e6d` and `08b5f8981`: both ancestors of HEAD.
- STATE.md and ROADMAP.md: not modified.
