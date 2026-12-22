---
phase: 294-keyremoval
plan: 03
subsystem: database
tags: [postgres, supabase, plpgsql, security-definer, tombstone, sql-gate, mutation-runner, acl]

requires:
  - phase: 294-keyremoval
    provides: "plan 02: the tombstone delete, _tombstone_api_key, the 40-arm-capable gate file and its measured RED-UNDER-SETUP list"
provides:
  - "public._api_key_feeds_strategy(uuid) RETURNS boolean: the one link predicate (strategies.api_key_id link OR any strategy_keys row, any status), private, the SQL twin of /api/keys/feeds"
  - "delete_allocator_api_key refuses a strategy-linked key for every caller role: KEY_LINKED_TO_STRATEGY, SQLSTATE 23503, constant message, empty DETAIL and HINT, row untouched, nothing enqueued"
  - "check_strategy_api_key_ownership() and enforce_strategy_keys_owner_coherence() re-based with a FOR SHARE read and a KEY_DELETED (55000) refusal of a tombstone; owner messages byte-identical"
  - "REVOKE DELETE ON public.api_keys FROM authenticated, anon (STEP 9), read back from the ACL in the verify block"
  - "the PARITY-TABLE literal (13 cases) in supabase/tests/test_key_lifecycle_tombstone.sql for plan 12's TS parity test"
  - "scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants.sql: PROD's client ACL on api_keys, for a lane gate that needs a signed-in owner and applies the key-lifecycle chain"
affects: [294-04, 294-05, 294-06, 294-08, 294-12]

actuals:
  tokens: 16100
  tasks: 3
  commits: 4
plan_head_before: 9383b86f9ebcbd254c6fc4b5b18768c58d48d8df
plan_head_after: a4a721264cdbf61f83a0b1c4a64a47c388d53f02
commits: 4

tech-stack:
  added: []
  patterns:
    - "link refusal after the owner row lock, constant message, no DETAIL/HINT (UI-SPEC S8.3 R9)"
    - "link triggers use a locking FOR SHARE read of the key so a concurrent tombstone is seen (EvalPlanQual re-check); a tombstone is refused only on insert or a changed api_key_id"
    - "a lane gate that needs a client-role owner AND the key-lifecycle chain takes fixture 07 AFTER 02 and fixture 49 for the client ACL"

key-files:
  created:
    - scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants.sql
  modified:
    - supabase/migrations/20261221120000_key_lifecycle_tombstone.sql
    - supabase/tests/test_key_lifecycle_tombstone.sql
    - supabase/tests/test_api_keys_exchange_not_user_writable.sql

key-decisions:
  - "The dead run's uncommitted partial (migration STEP 7/8 plus verify block; 8 gate arms and the parity table) was VERIFIED and KEPT as Task 2, not replaced. Byte copy of that diff kept at /private/tmp/claude-501/s/552213121432/scratchpad/plan03-partial.diff and plan03-partial.diff.keep."
  - "The migration's verify block asserts only the DELETE effect of its own REVOKE. The plan also asked it to assert authenticated's column SELECT on api_keys.id and the absence of table-level SELECT; those grants come from the baseline, a bare pg-lane has none of them, and the check refused to apply there. They are asserted on the real local stack instead (the privilege line below)."
  - "5c's client DELETE half now runs as the privileged role. Arm 4's inversion makes the client DELETE a 42501, so the round trip could no longer free its primary key as the client; what 5c proves is the re-INSERT under the client role."
  - "Fixture 49 and a reordered setup (07 after 02) rather than the old 07-before-02 order, because the tombstone chain's migrations refuse to apply on a table holding client table-level SELECT."

patterns-established:
  - "PARITY-TABLE grammar: between `-- PARITY-TABLE BEGIN` and `-- PARITY-TABLE END`, one line per case `('<case_id>', '<single_status>', '<member_status>', <linked>)`, status from strategies_status_check or `none`, trailing comma on every line but the last"

requirements-completed: ["KEY-03", "KEY-02"]

coverage:
  - id: D1
    description: "A delete of a strategy-linked key (single link or composite member, any caller role) is refused 23503 KEY_LINKED_TO_STRATEGY with a constant message, empty DETAIL and HINT, the row untouched and nothing enqueued; a key linked to nothing is still deletable; disconnect stays available on a linked key"
    requirement: "KEY-03"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-LINKED-SINGLE,KD-LINKED-COMPOSITE,KD-LINKED-ROLES,KD-LINKED-NO-NAME,KD-LINKED-DISCONNECT-OK (pg-lane runner RED/GREEN and local-stack psql)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The predicate answers what /api/keys/feeds lists over 13 literal cases (a single link and a composite member in each of the five strategy statuses, both, neither)"
    requirement: "KEY-03"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-PREDICATE-PARITY"
        status: pass
    human_judgment: false
  - id: D3
    description: "No writer links a strategy or a strategy_keys row to a tombstone (55000 KEY_DELETED); an unrelated update of an existing member row is not newly refused; the existing ownership messages are unchanged"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-LINK-TOMBSTONE-STRATEGIES,KD-LINK-TOMBSTONE-SK,KD-LINK-UNRELATED-UPDATE; supabase/tests/test_strategy_keys_rls.sql green on the local stack"
        status: pass
    human_judgment: false
  - id: D4
    description: "authenticated and anon hold no DELETE on public.api_keys, so a direct REST DELETE cannot skip the tombstone or the refusal; the ciphertext stays unreadable (no table-level SELECT, no column SELECT on api_key_encrypted) and authenticated keeps its column SELECT on id"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#ACL-TABLE-DELETE-AUTH,ACL-TABLE-DELETE-ANON; supabase/tests/test_api_keys_exchange_not_user_writable.sql#4; local-stack privilege line falsefalsetruefalse"
        status: pass
    human_judgment: false
  - id: D5
    description: "The concurrent-delete-versus-link ordering (delete's FOR UPDATE then predicate, both link triggers' locking FOR SHARE) never leaves a strategy on a tombstone: reasoned from the PostgreSQL docs, each refusal arm proven single-session, the two-backend interleaving NOT measured"
    requirement: "KEY-02"
    verification: []
    human_judgment: true
    rationale: "Plan verification: backstop. No test runs two backends against each other; the single-session arms prove each refusal and the lock statements are in the bodies."
---

# Phase 294 Plan 03: strategy-linked refusal and REVOKE DELETE Summary

**A delete of a key that feeds a strategy is refused for every role (23503, constant message), no writer can link a strategy to a tombstone (55000), and no API role can delete an `api_keys` row behind the RPC; proven by a 40-arm tombstone gate (40/40 biting) and an exchange-not-writable gate with its arm 4 inverted (5/5 biting), green on the pg-lane and on the local Supabase stack.**

## Performance

- **Duration:** resumed run, wall clock not recorded (interrupted run before it)
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files:** 3 modified, 1 created (fixture 49)

## Accomplishments

- **STEP 6** `public._api_key_feeds_strategy(uuid)`: STABLE plpgsql, private (no API role holds EXECUTE), true for a `strategies.api_key_id` link or any `strategy_keys` row at any strategy status; its `COMMENT` names the TS twin. The delete raises `KEY_LINKED_TO_STRATEGY` (23503), no DETAIL or HINT, after the row lock and the already-a-tombstone return.
- **STEP 7 and 8** the two link triggers re-based on their newest definitions (`20260410225610`, `20260710120000`; no later migration redefines either). Both read the key with a locking `FOR SHARE`. A tombstone raises `KEY_DELETED` 55000 with a constant message; `enforce_strategy_keys_owner_coherence` does it only for `TG_OP = 'INSERT'` or a changed `api_key_id`. The three owner `IF` blocks and the `42501` message are copied byte for byte (acceptance grep `IS DISTINCT FROM v_key_owner THEN` prints 2).
- **STEP 9** `REVOKE DELETE ON public.api_keys FROM authenticated, anon`, with the root cause and the measured consumers in the comment, and a verify-block read-back of the ACL.
- **Gate** `test_key_lifecycle_tombstone.sql`: 30 -> 40 arms (KD-LINKED-COMPOSITE/-ROLES/-NO-NAME/-DISCONNECT-OK, KD-LINK-TOMBSTONE-STRATEGIES/-SK, KD-LINK-UNRELATED-UPDATE, KD-PREDICATE-PARITY, ACL-TABLE-DELETE-AUTH/-ANON), every one with a biting twin.
- **Arm 4 inverted** in `test_api_keys_exchange_not_user_writable.sql`: the owner's direct DELETE is refused 42501 with a `permission denied for table api_keys` message and the row survives; twin is the post-apply `GRANT DELETE`.

## Task Commits

1. **Task 1 (tracer): a delete of a strategy-linked key is refused 23503 and changes nothing** - `0c5fa8e13` (feat, made by the interrupted run; re-verified here against its acceptance criteria and the 40-arm run)
2. **Task 2: both link triggers refuse a tombstone, KEY-03 arms and the parity table** - `fabdadb44` (feat, the dead run's uncommitted partial, verified and committed)
3. **Task 3: REVOKE DELETE, its catalogue arms, arm 4 inverted** - `a4a721264` (feat)

`commits: 4` is `git rev-list --count 9383b86f9..HEAD`; one of the four is `fa0160ea3`, a planning-only commit (294-05-PLAN.md, 294-CONTEXT.md) that landed on the branch during this plan and touches none of its files.

## Verification (pasted)

Runner (pg-lane mutation runner, scratch copies, the repo file never edited, so nothing to restore by hand; `git status` clean before and after the final runs):

```
node scripts/mutation-runner/run.mjs --file supabase/tests/test_key_lifecycle_tombstone.sql
arms: 40/40/0   (executed/annotated/waived)
biting: 40
lane-invocations: 40   (plus 1 baseline / 1 restore leg(s))
  arm ACL-TABLE-DELETE-AUTH    exit   3  RED (identity ok)  (7.0s)
  arm ACL-TABLE-DELETE-ANON    exit   3  RED (identity ok)  (8.2s)
  arm KD-LINKED-SINGLE         exit   3  RED (identity ok)  (7.2s)
  arm KD-LINKED-COMPOSITE      exit   3  RED (identity ok)  (4.9s)
  arm KD-LINKED-ROLES          exit   3  RED (identity ok)  (4.5s)
  arm KD-LINKED-NO-NAME        exit   3  RED (identity ok)  (4.9s)
  arm KD-LINKED-DISCONNECT-OK  exit   3  RED (identity ok)  (4.8s)
  arm KD-LINK-TOMBSTONE-STRATEGIES exit   3  RED (identity ok)  (4.1s)
  arm KD-LINK-TOMBSTONE-SK     exit   3  RED (identity ok)  (4.2s)
  arm KD-LINK-UNRELATED-UPDATE exit   3  RED (identity ok)  (4.1s)
  arm KD-PREDICATE-PARITY      exit   3  RED (identity ok)  (4.0s)
No defects in the narrowed scope.
```

```
node scripts/mutation-runner/run.mjs --file supabase/tests/test_api_keys_exchange_not_user_writable.sql
arms: 5/5/0   biting: 5   lane-invocations: 5
  baseline ... exit 0
  arm 1 / 4 / 5b / 5c scrub half / 5c fence restored   each: exit 3  RED (identity ok)
  restore ... exit 0
No defects in the narrowed scope.
```

The neuter edits (named arm first RED, then the pristine copy GREEN, restored by the runner from the untouched repo file): KD-LINKED-SINGLE replaces `IF public._api_key_feeds_strategy(p_api_key_id) THEN` with `IF FALSE THEN`; KD-LINKED-COMPOSITE replaces the strategy_keys `EXISTS` with `OR FALSE;`; KD-LINKED-ROLES makes the refusal skip callers whose profile role is `manager`; KD-LINKED-NO-NAME appends `p_api_key_id` to the message; KD-LINKED-DISCONNECT-OK adds the refusal to the disconnect body; KD-LINK-TOMBSTONE-STRATEGIES / -SK replace the tombstone `IF` with `IF FALSE THEN`; KD-LINK-UNRELATED-UPDATE drops the `TG_OP` / changed-key condition; KD-PREDICATE-PARITY adds `AND s.status <> 'published'` to the strategies `EXISTS`; ACL-TABLE-DELETE-AUTH/-ANON and exchange arm 4 are post-apply `GRANT DELETE ON public.api_keys TO authenticated` / `anon`. The exact `find`/`replace` text is in each arm's `RED-UNDER-M` line.

Gate files whose `RED-UNDER-SETUP` applies this migration, all re-run after the final append (the plan's third verify, 3 found):

```
clean: test_api_keys_exchange_not_user_writable.sql  arms: 5/5/0
clean: test_key_lifecycle_recompute.sql              arms: 26/26/0
clean: test_key_lifecycle_tombstone.sql              arms: 40/40/0
gate files re-run: 3
```

Local stack (`scripts/local-stack/run.sh up`, replayed this migration; torn down afterwards, `--assert-teardown` reports 0 surviving containers, `docker ps | grep -c supabase` prints 0):

```
privileges: falsefalsetruefalse   (authenticated DELETE, anon DELETE, authenticated column SELECT on id, authenticated column SELECT on api_key_encrypted)
has_table_privilege('authenticated','public.api_keys','SELECT') = f
test_key_lifecycle_tombstone.sql                    exit 0   ALL 40 ARMS EXECUTED
test_api_keys_exchange_not_user_writable.sql        exit 0   Assertion 4 OK ... (42501 table-permission denial, row kept)
test_strategy_keys_rls.sql                          exit 0
```

Lints: `lint-sql-gates` 0 findings, `lint-migration-role-switch` 0 refusals, `lint-migration-data-dependence` 0 NEW, `lint-app-guc` 0 findings.

PARITY-TABLE: 13 rows. Grammar: between the markers `-- PARITY-TABLE BEGIN` and `-- PARITY-TABLE END`, one line per case, `('<case_id>', '<single_status>', '<member_status>', <linked>)`, status from `strategies_status_check` (`draft`, `pending_review`, `published`, `archived`, `private`) or `none`, a trailing comma on every line but the last. Twelve cases are `true` (a single link in each status, a member in each status, two mixed), `neither` is `false`. The arm raises by name on a row count other than 13.

## Setup additions to `test_api_keys_exchange_not_user_writable.sql` (measured)

Applying the migration there needs the key-lifecycle chain. Built as the tombstone gate's list merged with this file's own, each refusal read and fixed in turn (22 -> 82 entries; nothing removed; the file's own entries keep their relative order except the three below):

| Change | Why |
|---|---|
| fixture 07 now AFTER 02 and 03 (was before them) | with 07 first, `api_keys` carries the bootstrap table-level SELECT and `20260925120000` refuses ("anon unexpectedly holds SELECT on a new api_keys column") |
| NEW fixture 49 just before `20260810120000` | restores PROD's client ACL on `api_keys` (INSERT/UPDATE/DELETE for anon and authenticated, ALL for service_role, per-column SELECT for authenticated except the five ciphertext columns); without it arm 1 dies on a bare `permission denied` and `20260810120000` / `20260823120000` refuse |
| fixture 10 and `20260405061912` moved to just after fixture 27 | earlier, fixture 10's `contact_requests` stub (no `id`) shadows fixture 23's table; later, `20260405061912` meets policies the chain created. Arms 1 and 4 still rest on `api_keys_owner` |
| fixture 41 NOT added | its user FK is violated by fixture 25's e2e census row, and nothing here erases a user |
| the tombstone gate's chain added (compute_jobs, allocator tables, history tables, `20260410225609/10`, sanitize chain, ...) | the migration drops and re-creates `disconnect_allocator_api_key(uuid)` and `delete_allocator_api_key(uuid, boolean)` and its columns and constraints need the history chain |

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The verify block's column-level SELECT assertions cannot hold on the pg-lane**
- **Found during:** Task 3
- **Issue:** the plan's verify block asserts `has_column_privilege('authenticated', ..., 'id', 'SELECT')` true and no table-level SELECT. On the tombstone gate's lane `api_keys` carries no client grants (fixture 07 after 02), so the migration refused to apply: `authenticated lost its column-level SELECT on public.api_keys.id`.
- **Fix:** the migration's verify block asserts the DELETE effect of its own REVOKE only; the SELECT claims (`falsefalsetruefalse`) are asserted on the real local stack, as the plan's second automated verify already does. The comment in the migration says so.
- **Files modified:** `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql`
- **Commit:** a4a721264

**2. [Rule 1 - Bug] Exchange gate arm 5c and its scrub half deleted as the client**
- **Found during:** Task 3
- **Issue:** the plan said the file's other arms are unchanged, but 5c and 5c's scrub half `DELETE` the row as `authenticated` before re-inserting; after the REVOKE both die on `permission denied`.
- **Fix:** the DELETE runs as the privileged role before `SET LOCAL ROLE authenticated`; the re-INSERT under the client role, which is what 5c proves, is unchanged. Header and arm comments say since when and why. 5c's failure message now names the privileged DELETE.
- **Files modified:** `supabase/tests/test_api_keys_exchange_not_user_writable.sql`
- **Commit:** a4a721264

**3. [Rule 3 - Blocking] New pg-lane fixture 49 and a reordered setup**
- **Found during:** Task 3
- **Issue:** see the setup table above; the old 07-before-02 order and the chain's SEC-005 / account-identity self-checks are mutually exclusive.
- **Fix:** `scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants.sql` (documented why and where it must sit). Not in the plan's `files_modified`.
- **Commit:** a4a721264

**4. [Rule 3 - Blocking] The tombstone gate's sentinel, 38 to 40 arms**
- The plan's floor was 38 after Task 2 and "at least 40" in the plan verification; ACL-TABLE-DELETE-AUTH and -ANON bring it to exactly 40.

**Total deviations:** 4 (1 Rule 1, 3 Rule 3). **Impact:** none on the contract; the REVOKE, the refusal and the link triggers are as specified.

### Resume handling

The interrupted run left the STEP 7/8 migration text and eight gate arms uncommitted. They were read against the plan, found to implement Task 2 as specified, and kept unchanged (compared with the newest definitions of both functions at HEAD, the three owner IF blocks diffed against `20260710120000`). The pre-resume diff is preserved at `/private/tmp/claude-501/s/552213121432/scratchpad/plan03-partial.diff` (and `.keep`). Nothing was discarded with checkout, restore or stash. The Docker stack that was running was this worktree's own (`scripts/local-stack/.stack-env` is here); it was re-created twice, then torn down, with 0 containers left.

## Known and expected red (not fixed here, per the orchestrator's note)

`src/__tests__/lint-sql-gates.test.ts` and `src/__tests__/mutation-annotation-parser.test.ts` fail 5 assertions that pin corpus census numbers (`scanned 136 file(s)` vs 138, annotation counts 1269/1372 vs 1335/1401). Plans 01 and 02 added gate files and every plan's arms move them; the ratchet is plan 08's. The old hard-delete gates are plan 06's.

## Known Stubs

None.

## Threat Flags

None. The refusal message names nothing (T-294-10, arm KD-LINKED-NO-NAME), the REVOKE closes T-294-09, the link triggers T-294-11, the predicate's ACL T-294-12.

## Not claimed

The two-backend ordering (a delete racing a link) is reasoned from the PostgreSQL docs, not measured: the delete takes `FOR UPDATE` on the key row before the predicate and both link triggers take `FOR SHARE`, but no test interleaves two sessions. This is the plan's declared `backstop` and is routed to the human-judgment class in the coverage block above.

## Next Phase Readiness

Plan 12's TS parity test can parse the PARITY-TABLE (grammar above). Plan 05 and later gates that need a client-role owner on `api_keys` plus the chain should reuse fixture 49 and the setup table above.

## Self-Check: PASSED

- `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql`, `supabase/tests/test_key_lifecycle_tombstone.sql`, `supabase/tests/test_api_keys_exchange_not_user_writable.sql`, `scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants.sql`: present.
- Commits `0c5fa8e13`, `fabdadb44`, `a4a721264`: ancestors of HEAD.
- Acceptance greps: `KEY_LINKED_TO_STRATEGY` in the migration prints 2 (>= 1); `-- PARITY-TABLE BEGIN` prints 1; `IS DISTINCT FROM v_key_owner THEN` prints 2 (>= 2); the exchange gate names `20261221120000_key_lifecycle_tombstone.sql` (>= 1).
- STATE.md and ROADMAP.md not modified.
