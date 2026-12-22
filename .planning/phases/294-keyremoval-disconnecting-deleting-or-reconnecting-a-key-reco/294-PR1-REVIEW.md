---
phase: 294-keyremoval-disconnecting-deleting-or-reconnecting-a-key-reco
scope: PR1 (migration PR), git diff c4b74f1c89f960445b8dc38b2b8e10861db7f835..HEAD -- . ':!.planning' (38 files)
head: 3757f04b8
reviewed: 2026-12-21T07:00:00Z
depth: standard
files_reviewed: 38
files_reviewed_list:
  - .github/workflows/ci.yml
  - docs/sql-gate-lineage.md
  - scripts/baseline-content-drift-check.mjs
  - scripts/dump-sql-functions.ts
  - scripts/mutation-floors.mjs
  - scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants.sql
  - src/__tests__/delete-allocator-api-key-rpc.test.ts
  - src/__tests__/drift-check-scripts.test.ts
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/holdings-history-reader-census.test.ts
  - src/__tests__/lint-sql-gates.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
  - src/__tests__/oneaccountonce-delete-sql-exec.test.ts
  - supabase/migrations/20261221120000_key_lifecycle_tombstone.sql
  - supabase/migrations/down/20261221120000-rollback.sql
  - supabase/schema/functions/_api_key_feeds_strategy.sql
  - supabase/schema/functions/_api_key_has_history.sql
  - supabase/schema/functions/_enqueue_lifecycle_recompute.sql
  - supabase/schema/functions/_tombstone_api_key.sql
  - supabase/schema/functions/check_strategy_api_key_ownership.sql
  - supabase/schema/functions/cleanup_abandoned_wizard_drafts.sql
  - supabase/schema/functions/delete_allocator_api_key.sql
  - supabase/schema/functions/delete_api_key_if_unreferenced.sql
  - supabase/schema/functions/disconnect_allocator_api_key.sql
  - supabase/schema/functions/enforce_strategy_keys_owner_coherence.sql
  - supabase/schema/functions/get_allocator_recompute_state.sql
  - supabase/schema/functions/reconnect_allocator_api_key.sql
  - supabase/schema/functions/sanitize_user.sql
  - supabase/tests/test_api_key_delete_atomicity.sql
  - supabase/tests/test_api_key_flow_prices.sql
  - supabase/tests/test_api_key_nav_marks.sql
  - supabase/tests/test_api_keys_account_identity.sql
  - supabase/tests/test_api_keys_exchange_not_user_writable.sql
  - supabase/tests/test_cleanup_orphaned_api_keys_sweep.sql
  - supabase/tests/test_key_lifecycle_recompute.sql
  - supabase/tests/test_key_lifecycle_tombstone.sql
  - supabase/tests/test_mt5_server_clock_readings.sql
findings:
  critical: 0
  high: 0
  medium: 3
  low: 2
  info: 7
  warning: 5
  total: 12
  necessity: 0
status: issues_found
---

# Phase 294 KEYREMOVAL, PR1 (migration PR): Code Review Report

**Reviewed:** 2026-12-21
**Depth:** standard, and deep on the migration, the rollback and the two new gates
**Files reviewed:** 38
**Status:** issues_found (no BLOCKER; 3 MEDIUM, 2 LOW, 7 INFO)

Severity mapping: there is no CRITICAL or HIGH finding, so no BLOCKER. MEDIUM and LOW are both WARNING (`WR-`), and INFO is `IN-`. The frontmatter counts both ways.

## Summary

I read the migration end to end: STEPs 1 to 16 and the catalogue self-verify. I then checked it against the functions it calls (`enqueue_compute_job`, `_enqueue_compute_job_internal`, `mark_compute_job_done`, `enqueue_derive_broker_dailies_for_allocator_keys`), the `api_keys` triggers and foreign keys in `supabase/schema/baseline.sql`, and every app or worker caller of the changed RPCs or of a direct `api_keys` DELETE.

**What holds:**

- **KEY-01, the recompute commits with the action.** `delete_allocator_api_key` and `disconnect_allocator_api_key` each enqueue the compose for `v_uid` after their write (migration:336, :537), and `reconnect_allocator_api_key` enqueues the key's derive (:872). The helper's `LIFECYCLE_RECOMPUTE_RACED` raise rolls the calling action back with it, so neither can commit without the other. No path refuses an action because a compose is pending or running.
- **KEY-02, the tombstone.**
  - `_tombstone_api_key` (:429-440) sets all five ciphertext columns to NULL in the same UPDATE that sets `deleted_at`. Those are the only secret columns on `api_keys` (baseline:14700-14744).
  - The three CHECKs enforce the shape in both directions.
  - Reconnect refuses a tombstone with 55000 before it writes anything.
  - `sanitize_user` deletes the holdings before the keys (:1282).
- **KEY-03, strategy-linked keys.**
  - The delete refusal comes after the `FOR UPDATE` row lock and runs in a fresh statement, so it sees a link committed while the lock waited.
  - The message is a constant with no DETAIL.
  - Both link triggers now take `FOR SHARE` and refuse a tombstone.
  - `REVOKE DELETE` is read back from the ACL.
  - Every remaining app DELETE of `api_keys` uses the service client (`create-with-key/route.ts:2633` `rpcAdmin`, `validate-and-encrypt/route.ts:1078` `admin`, `e2e/helpers/*` `admin`).
- **Status read.** `get_allocator_recompute_state` is scoped to `auth.uid()` and returns exactly four columns. PUBLIC and anon hold no EXECUTE on it.

**Checks I ran or measured:**

- **Re-basing.** Every CREATE OR REPLACE body diffs against its `origin/main` snapshot only by the stated additions. `sanitize_user` adds exactly one statement.
- **Rollback.** I compared all eight restored bodies, as code lines, with the `origin/main` snapshots: all MATCH. The rollback refuses to run while tombstones exist.
- **Migration lints.**
  - `node scripts/lint-migration-data-dependence.mjs`: `83 refusal(s), 83 allowlisted, 0 NEW`.
  - `node scripts/lint-migration-role-switch.mjs`: `0 refusal(s)`.
  - The migration's only DO block reads the catalogue.
- **Pin suites.** `npx vitest run` over five suites that read these function bodies (strategies-published-sole-writer-guard, audit-coverage, legacyretire-runbook-forms, holdings-history-reader-census, drift-check-scripts): `5 passed`, `1234 passed`.
- **Mutation evidence is cited, not re-run.** Plan 08's one full run (`294-08-SUMMARY.md`: `arms 1364/1364/0`, `biting 1364`, `test_key_lifecycle_recompute.sql ... biting 38`, `test_key_lifecycle_tombstone.sql ... biting 56`). I did not start a lane or a mutation run on this loaded machine.

**Main concerns:**

1. **WR-01.** One race in the cron sweep's new tombstone step can wipe the credentials of a key that a concurrent attach has just linked.
2. **WR-02.** The probes in that step that spare a linked key are covered by no arm that can fail, because the "spared" assertions count rows and a tombstone still has a row.
3. **WR-03.** The status read returns only `created_at`. After a fold or a `failed_retry` reuse, that time predates the change, so the reader PR2 plans cannot tell whether the job carries the change, and the migration's own COMMENT claims the opposite.

**Recorded or pre-existing, deliberately NOT counted as findings:**

- the fold-into-running window (CONTEXT [C1, OQ-1]);
- D-02-2 (`allocator_equity_derived` kept after `sanitize_user`);
- the interim UI copy and 23503 mapping between the PR1 apply and the UI PR;
- holdings of a departed key staying in the holdings view (Phase 292 EXPO-04);
- the `service_role` EXECUTE on `delete_allocator_api_key` that can never succeed (`v_uid` NULL leads to 42501). It was re-pinned as shipped by CONTEXT [C4/C5].
- the sweeps enqueuing no compose (a phase-agent decision pinned by KD-SWEEP-NO-ENQUEUE). WR-04 covers only the part of it that the recorded rationale does not reach.

**Coverage, stated honestly.** I read these in full:

- the migration and the rollback;
- every regenerated snapshot's diff against base;
- the arms I cite;
- the diffs of `test_api_key_delete_atomicity.sql`, `test_cleanup_orphaned_api_keys_sweep.sql`, arm 4 of `test_api_keys_exchange_not_user_writable.sql`, the account-identity re-base (ACCT-j, ACCT-j-TOMB), the three FK-cascade arms (flow prices, nav marks, clock readings), `delete-allocator-api-key-rpc.test.ts` (its skip paths) and fixture 49.

These I read as diffs only, for consistency: the census and ratchet edits in `ci.yml`, `mutation-floors.mjs`, `baseline-content-drift-check.mjs`, `dump-sql-functions.ts`, `docs/sql-gate-lineage.md` and the five `src/__tests__` pin files. They are numbers bound to plan 08's measured run.

In the two new gates I read the arm list and the bodies of the erasure, slot, status and fold arms, not every one of the 94 arm bodies.

**Necessity:** assessed against `necessity-review.md`. No finding.

## Narrative Findings (AI reviewer)

### Warnings

#### WR-01 (MEDIUM, data integrity, reasoned not measured): the cron sweep's tombstone step can wipe the credentials of a key that a concurrent attach has just linked

**File:** `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql:1125-1139` (and the claim at :1077-1078)

**Issue:** STEP 15's new step 4 evaluates its three spare-probes (the `strategies`, `strategy_keys` and `allocator_holdings` NOT EXISTS clauses) and its `FOR UPDATE OF k` row lock in one statement. That statement is the loop cursor. Under READ COMMITTED it runs like this:

1. The probes are evaluated against the cursor's snapshot.
2. A wizard attach of that key already holds `FOR SHARE` on the `api_keys` row. It takes the lock in `check_strategy_api_key_ownership` (:635) or `enforce_strategy_keys_owner_coherence` (:684), and has not committed yet.
3. The cursor's `FOR UPDATE` waits for it.
4. The attach commits without modifying the `api_keys` row. No EvalPlanQual recheck happens, and the cursor's NOT EXISTS results stay the pre-attach ones.
5. `_tombstone_api_key(v_tomb_key)` then wipes the credentials of a key that a strategy now links.

The result is a `strategies` or `strategy_keys` row pointing at a credential-free tombstone. That breaks the KEY-03 invariant that no strategy links a tombstone, and that strategy's syncs then fail on decrypt.

The comment at :1077-1078 only covers the other order, where the attach arrives second, waits on the cursor's lock, and meets `KEY_DELETED`. The single-key sweep does this correctly: `delete_api_key_if_unreferenced` takes the lock in one statement (:1014-1031) and probes in a later statement (:1037). The delete RPC does the same (:490-494, then :528).

Step 3 (:1111-1120) has the same one-statement shape for its hard DELETE. That shape is shipped behaviour, so I am not counting it.

The phase recorded this interleaving as reasoned and not measured: `294-05-SUMMARY.md:244` says it is "reasoned from the key-row `FOR UPDATE` plus the tombstone refusal of the link triggers". That reasoning holds when the attach arrives second. When the attach holds its lock first, it does not hold for step 4, so the record does not close this finding.

**Fix:** re-probe inside the loop. The probe is a new statement, so it takes a snapshot after the lock was granted:

```sql
  LOOP
    -- the cursor's probes ran on the pre-lock snapshot; re-read after the lock
    IF public._api_key_feeds_strategy(v_tomb_key)
       OR EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = v_tomb_key) THEN
      CONTINUE;
    END IF;
    IF public._tombstone_api_key(v_tomb_key) THEN
      swept_keys := swept_keys + 1;
    END IF;
  END LOOP;
```

The holdings re-probe only keeps step 4 equal to its own predicate: a tombstone keeps holdings, so racing a holdings write is harmless. The strategy-link re-probe is the part that matters. Then correct the comment at :1077-1078.

#### WR-02 (MEDIUM, a gate that cannot fail): no arm can fail if step 4 stops sparing a linked or holdings-bearing key, and the "SPARED" assertions pass for a tombstone

**Files:** `supabase/tests/test_cleanup_orphaned_api_keys_sweep.sql:292-313` and `supabase/tests/test_key_lifecycle_tombstone.sql:1476-1482` (KD-SWEEP-CRON-HISTORY)

**Issue:** Step 4 (migration:1130-1132) spares a key that has history only while all three of its NOT EXISTS clauses hold. Its own section names two outcomes to fear:

- tombstoning a published-composite member's key, which wipes the credentials of a live published strategy;
- tombstoning a key with holdings.

No arm can see either.

- **The spared cases carry no history.** Cases B, C, D and E (`test_cleanup_orphaned_api_keys_sweep.sql:152-155`) seed no `csv_daily_returns`, `api_key_nav_marks` or `key_inputs:` row, so `_api_key_has_history` is false for them and step 4 never selects them.
- **The assertions count rows.** Each "SPARED" check is `SELECT count(*) ... WHERE id = v_key_x` and expects 1 (:293, :299, :305, :311). A tombstone keeps its row, so the check would also pass for a wrongly tombstoned key.
- **The new arms do not cover it.** KD-SWEEP-CRON-HISTORY uses only an unlinked key with history and a key on a young draft. None of the 56 tombstone arms or 38 recompute arms mutates any of step 4's three clauses.

I grepped the `"find"` strings of every RED-UNDER-M twin in `test_key_lifecycle_tombstone.sql`, `test_api_key_delete_atomicity.sql` and `test_cleanup_orphaned_api_keys_sweep.sql` that name `strategies`, `strategy_keys` or `allocator_holdings`. Only three twins match:

- the `sanitize_user` holdings delete;
- the two edits of `_api_key_feeds_strategy`'s body.

No twin edits step 4's aligned `NOT EXISTS (SELECT 1 FROM strategy_keys     sk ...)` clauses, and the cleanup-sweep gate carries no twins. Mutating step 4's `strategy_keys` clause to `TRUE` would therefore leave every gate green.

**Fix:**

1. Give at least Case C (a published-composite member) and Case E (holdings) a key-mode `csv_daily_returns` row.
2. Assert spared as live, not as present:

   ```sql
   SELECT count(*) INTO v_cnt FROM public.api_keys
    WHERE id = v_key_c AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL;
   ```

3. Add RED-UNDER-M twins that blank each of step 4's three clauses: find `       AND NOT EXISTS (SELECT 1 FROM strategy_keys     sk WHERE sk.api_key_id = k.id)\n       AND NOT EXISTS (SELECT 1 FROM allocator_holdings h WHERE h.api_key_id = k.id)\n       AND public._api_key_has_history(k.id)`. That block is unique to step 4.
4. Move the floors in the same PR.

#### WR-03 (MEDIUM, user-facing correctness of the pending note): the status read's only time column cannot tell whether a job carries the change, and the COMMENT claims it can

**File:** `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql:903-937` (read), `:749-752` and `:757` (COMMENT claims)

**Issue:** `get_allocator_recompute_state` returns `created_at` and nothing else as time, and picks one row per target by `ORDER BY created_at DESC`. The helper deliberately never mints a new row when one exists:

- the dedup folds into a pending, running or `done_pending_children` row and returns it with its old `created_at`;
- the `failed_retry` reuse (:212-231) flips an old row in place and keeps its `created_at`.

KR-RECONNECT-FOLD pins this: a row created 3 hours ago is promoted in place (`test_key_lifecycle_recompute.sql:959`).

It also falls short of the decision it implements. CONTEXT `[Status read]` (`294-CONTEXT.md:68`) asks for a read that returns the caller's "**in-flight and latest**" job states. This read returns one row per target, the newest by `created_at`, so the in-flight row and the latest row can be different rows, and only one of them is returned.

Consequences:

1. **The reconnect claim is false after a fold or a reuse.** The column COMMENT and STEP 10 say the reconnect stamps `reconnected_at` with "the created_at of the derive_broker_dailies job it enqueues", "so the two compare equal". That holds only for a fresh insert. After a fold or a reuse, `created_at < reconnected_at`. `294-04-SUMMARY.md:53` records the equality only for the fresh-insert case.
2. **User-visible, but on a rule PR2 has not built yet.** `294-11-PLAN.md:30` decides "failed when the newest relevant job is failed_final and was created at or after the change stamp". A job the change folded into, or reused, was created before the change. If it later ends `failed_final`, it never reads failed. The compose failed, so the watermark never moves, and the line keeps saying "pending" instead of "failed" until some later run succeeds.
3. **Contract hygiene, with no visible effect under the planned rule.** An older `failed_retry` row reused by the change (A) can be hidden by a terminal row created after A but before the change (B), which the nightly enqueue inserted beside A. B predates the change stamp, so the planned rule ignores it either way. The read still returns the wrong row against the "in-flight and latest" contract.

**Fix (in this migration, before PR2 builds on it):** return `compute_jobs.updated_at` (baseline:2040) as a fifth column, and select in-flight rows first, then the latest row.

This is sound because `compute_jobs_set_updated_at_trigger` (BEFORE UPDATE, baseline:18228) moves `updated_at` on every UPDATE:

- the reuse flip moves it;
- every claim, done and failed transition moves it;
- a dedup fold into a PENDING row writes nothing, but the helper holds that row under `FOR UPDATE` until the change commits (:155-169), so the row's next transition is after the stamp.

PR2's rule can then compare `updated_at >= change stamp`. A fold into a RUNNING row stays the accepted C1 window.

Correct the COMMENTs at :749-752 and :757, and add an arm showing that a reused or folded job is recognised as carrying the change. The result-shape change moves FN-STATUS-SHAPE and the catalogue verify at :1712 together.

#### WR-04 (LOW): `delete_api_key_if_unreferenced` is a second key-removal path any signed-in owner can call, with no recompute and no history choice; the migration says the delete belongs to `delete_allocator_api_key` alone

**File:** `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql:736`, `:998-999`, `:1000-1064`

**Issue:** STEP 9 states "The delete is now delete_allocator_api_key's alone" (:736). But `delete_api_key_if_unreferenced` keeps EXECUTE for `authenticated` (:1063-1064). A signed-in owner can call it through PostgREST on any of their own unlinked keys, not only on a draft's key. It then does one of two things:

- With history, it tombstones the key with no `p_history_inclusion` and enqueues no compose. The book counts the key as departed only at the 00:40 UTC run, which is FIND-07's stale-book class.
- Without history, it hard-deletes the key. That cascades `api_key_flow_prices`, `mt5_server_clock_readings`, `compute_jobs` and `key_permission_audit`.

The recorded no-enqueue rationale (:998-999: "the cron has no caller identity") applies to the cron only. This function's draft-route caller does have one (`src/app/api/strategies/draft/[id]/route.ts:246`, the user's client), and a book key that is also a wizard draft's key is a real case (MEMORY: shared keys).

This is not a regression: the shipped body hard-deleted the key and erased its history. That is why it is LOW.

**Fix:** When `auth.uid()` is not NULL and the function tombstoned or deleted a key, call `PERFORM public._enqueue_lifecycle_recompute('derive_allocator_equity', auth.uid())`. The cron path, where `auth.uid()` is NULL, keeps the recorded decision. At minimum, correct :736 so it names this second path.

#### WR-05 (LOW, gate coverage): no post-apply twin for the private feeds predicate's ACL or for the `reconnected_at` column grant

**Files:** `supabase/tests/test_key_lifecycle_tombstone.sql`, `supabase/tests/test_key_lifecycle_recompute.sql`

**Issue:** Most sibling private objects carry ACL arms:

- `_tombstone_api_key` has ACL-TOMBSTONE-PUBLIC, -ANON, -AUTH and -SVC;
- `_api_key_has_history` has ACL-HAS-HISTORY-*;
- the helper has ACL-HELPER-*;
- `deleted_at` has COL-DELETED-AT.

`_api_key_feeds_strategy` has no ACL arm, and neither does the `reconnected_at` column grant. A grep of both gate files finds no `has_function_privilege` or `has_column_privilege` check naming either. The migration's catalogue verify (:1601-1610, :1659-1664) checks them at apply time only. A later migration that grants EXECUTE on the predicate to `authenticated` would go unseen. That would make it a cross-tenant oracle answering "does a stranger's key feed a strategy", which is the reason :567 gives for keeping it private. A later migration that revokes `reconnected_at` from `authenticated` would make every PR2 user-scoped `api_keys` SELECT that names the column answer 42501.

**Fix:** Add ACL-FEEDS-PUBLIC, -ANON, -AUTH and -SVC, plus COL-RECONNECTED-AT, mirroring ACL-HAS-HISTORY-* and COL-DELETED-AT. Then move the arm counts, sentinels and floors.

### Info

#### IN-01: a reconnect racing a delete fails with 23514, not KEY_DELETED

**File:** `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql:816-825`, `:858-866`

If the delete commits between the reconnect's two reads and its UPDATE, the UPDATE re-checks `disconnected_at IS NOT NULL` against the tombstone, which is still true. It then violates `api_keys_tombstone_is_departed` (23514, with the raw constraint name), as the comment says. Nothing is corrupted. The UI simply gets an unmapped code. Taking `FOR UPDATE` on the first read would turn it into the named 55000.

#### IN-02: a disconnect racing a tombstone returns true and enqueues a spare compose

**File:** `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql:327-338`

The UPDATE matches 0 rows after the race, but the function still enqueues and returns `true`. The extra compose is harmless. Use `GET DIAGNOSTICS` and return `false` when no row changed.

#### IN-03: cron step 3 would hard-delete an unlinked tombstone with no history

**File:** `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql:1111-1120`

The hard DELETE has no `deleted_at IS NULL` clause, although :990 says "only account erasure removes it". With today's writers this cannot happen: the delete refuses a linked key and the link triggers refuse a tombstone, so a tombstone is never a draft's candidate. Add the clause for symmetry with step 4.

#### IN-04: the ratchet reason for the feeds predicate says the link triggers use it

**File:** `scripts/dump-sql-functions.ts` (the `_api_key_feeds_strategy` NAME_SET_RATCHET row)

The reason says the predicate is "used by the delete refusal and the link triggers". The link triggers read `deleted_at` themselves, and the predicate's callers are the delete RPC and `delete_api_key_if_unreferenced`.

#### IN-05: the self-verify's closing NOTICE and STEP numbering are stale

**File:** `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql:1431`, `:1824`

The self-verify is headed "STEP 3", a number STEP 3 (the tombstone schema, :354) already uses. Its closing NOTICE describes only plan 01's objects.

#### IN-06: KD-ERASURE-AUTH proves the auth.users cascade only for the lane's trigger order

**File:** `supabase/tests/test_key_lifecycle_tombstone.sql:1009-1043`

The holdings foreign key on `api_key_id` is RESTRICT (baseline:18381). The keys reach `auth.users` through `profiles` (baseline:18416, :18695), while the holdings reach it directly. Whether the cascade succeeds therefore depends on the order in which the RI triggers on `auth.users` fire, which the lane fixes and PROD may not. This is pre-existing, and no product path deletes `auth.users` (`sanitize_user` anonymises). It is noted only so the arm is not read as a PROD guarantee.

#### IN-07: the live-DB RPC test passes when sign-in fails (pre-existing pattern, inherited by the new tombstone assertions)

**File:** `src/__tests__/delete-allocator-api-key-rpc.test.ts:113-114`, `:227`, `:270`, `:316`, `:374`

When `signInWithPassword` fails, `createAuthedClient` returns `null`, and each test then does `if (!clientOwner) return;`, so it passes. The shape is unchanged from base (the same four early returns at base `:148`, `:217`, `:288`, `:348`), but the tombstone-contract assertions plan 06 added now sit behind it. The SQL gates carry the same contract, so nothing is unguarded. Prefer `expect(clientOwner).not.toBeNull()` when `HAS_LIVE_DB` is true.

---

_Reviewed: 2026-12-21_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

---

## Silent-failure-hunter findings (PR1, same scope; MEDIUM and above only — LOW/INFO stay in this file and are not acted on)

### MEDIUM SFH-01: the helper's `unique_violation` fall-through and its compute_jobs row lock are held by no arm

- Location: `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql` flip block (handler `EXCEPTION WHEN unique_violation THEN v_job := NULL`, then fall through to the enqueue) and the `PERFORM 1 ... FOR UPDATE` lock on pending/failed_retry rows; gate `supabase/tests/test_key_lifecycle_recompute.sql` arm KR-RETRY-BESIDE-PENDING (its twin swaps the handler's condition, proving the handler exists, not that its body is right).
- With the NOT EXISTS narrowing present no single-session arm reaches the handler, so a mutated body (`RETURN NULL`, `v_job := v_flip` without a job) would let a lost race commit the action with no recompute and no error — the "action and recompute commit together or not at all" guarantee. The handler also swallows ANY unique_violation from the flip, not only the in-flight index.
- Fix: an arm in which a test-local BEFORE UPDATE trigger on compute_jobs inserts the in-flight twin when the row flips to pending (the technique HIST-requeued uses for `set_departed_key_history_inclusion`, and KR-RACE-ONCE/TWICE use in this file): assert the disconnect succeeds, exactly one in-flight row remains and it is the twin's id; a RED-UNDER-M twin that changes the handler body. Narrow the handler with `GET STACKED DIAGNOSTICS ... CONSTRAINT_NAME` and re-raise anything that is not the in-flight index. A comment-stripped source pin for the `FOR UPDATE` lock.

LOW findings recorded, not acted on (CLAUDE.md, V-4(a)): L1 disconnect/reconnect read without a row lock and ignore ROW_COUNT; L2 delete ignores `_tombstone_api_key`'s boolean; L3 sweeps tombstone with no enqueue (recorded decision); L4 the status read returns an empty set with no `sub` (PR2 must not read empty as caught up); L5 serialization retry in the same snapshot; L6 the feeds-predicate COMMENT claims a TS parity test that lands in PR2; L7 created_at-equals-reconnected_at comment (folded into WR-03's fix); L8–L14 theoretical or pre-existing; L15 per-arm lane time measured 10.7 s on a loaded laptop against `sql-mutation`'s 20-minute ceiling — confirm on the PR head's CI.

---

## FIX-LOG (fix round 1: the four MEDIUMs, WR-01, WR-02, WR-03, SFH-01)

Fixer: Claude (gsd-code-fixer), 2026-12-21, in the phase worktree on branch `phase-294-keyremoval` (no nested review-fix worktree: it has no `node_modules` and cannot run the gates). Commits, in order:

| Commit | Finding | What changed |
|---|---|---|
| `5155f22f4`, `068485df9` | WR-01 | cron step 4 re-reads `_api_key_feeds_strategy` and the holdings in a new statement after the row lock; the misleading comment now says REASONED, NOT MEASURED; snapshot regenerated (the second commit refreshes the snapshot's comment) |
| `ec26f7831` | WR-02 | history rows on the spared cases B, C, D, E of the orphan-sweep gate and "spared" asserted as live; three new tombstone-gate arms with layered twins |
| `929fe3ca2` | WR-03 | `get_allocator_recompute_state` returns `updated_at` (fifth column), prefers the in-flight job per target, COMMENTs corrected; FN-STATUS-SHAPE, its twin, KR-STATUS-OWNER/COLUMNS/NEWEST and the migration's own verify moved; two new arms |
| `0c920f017` | SFH-01 | helper's handler reads `CONSTRAINT_NAME` and re-raises anything but the allocator or api_key in-flight index; four new arms |
| `cd0f3360e` | WR-03 / SFH-01 | the two new arms that reconnect run after the arms whose twins they would pre-empt |
| `26f06bdc4` | census | floors and pins for +9 arms |

### Evidence (every line is a runner or psql printout from this round)

**WR-02, new arms, `--file supabase/tests/test_key_lifecycle_tombstone.sql --arm <ID>`:** `KD-SWEEP-CRON-SPARE-STRATEGIES`, `KD-SWEEP-CRON-SPARE-SK` and `KD-SWEEP-CRON-SPARE-HOLDINGS` each `baseline ... exit 0`, `arm ... exit 3  RED (identity ok)`, `restore ... exit 0`. The twins are LAYERED (two edits: the step-4 cursor clause and the matching in-loop re-check); after WR-01 a cursor clause alone changes no outcome, because the re-check still spares the key. Hand neuters of the orphan-sweep gate, from a byte backup (`cp`, `cmp` after each restore), on a pg-lane carrying the tombstone gate's setup plus the published-composite guard and `key_permission_audit` migrations:

- strategies clause and strategy re-check out: `CLEAN-02 Case D: key still linked via strategies.api_key_id was swept or tombstoned (live keys with credentials=0)`
- strategy_keys clause and strategy re-check out: `CLEAN-02 Case B: ... was swept or tombstoned (live keys with credentials=0)`
- holdings clause and holdings re-check out: `CLEAN-02 Case E: allocator_holdings-referenced key was swept or tombstoned (live keys with credentials=0)`

Each restore was `cmp`-equal. With the migration as committed, Cases B to E pass on that lane; the same lane stops later at Case G (`compute_jobs child of swept key_h not CASCADE-deleted`), a lane-fixture difference that is not new (the gate belongs to the unreachable class and runs on the real baseline). On the **local stack** (`scripts/local-stack/run.sh up`, the migration replayed on the dump) `sql-corpus-report.mjs` over `test_cleanup_orphaned_api_keys_sweep.sql`, `test_key_lifecycle_tombstone.sql`, `test_key_lifecycle_recompute.sql`, `test_api_key_delete_atomicity.sql`, `test_api_keys_account_identity.sql` and `test_api_keys_exchange_not_user_writable.sql`: `pass=6 fail=0 whole-file-skip=0`. Stack torn down (`down complete`; `--assert-teardown`: `surviving quantalyze containers -> 0`).

**WR-03:** `FN-STATUS-SHAPE`, `KR-STATUS-OWNER`, `KR-STATUS-COLUMNS`, `KR-STATUS-NEWEST`, `KR-STATUS-INFLIGHT`, `KR-STATUS-UPDATED`: each `RED (identity ok)` with baseline and restore exit 0. `updated_at` is seeded equal to `created_at` in the file's helpers, so only `KR-STATUS-UPDATED` can see the column (the touch trigger overwrites a later `UPDATE` of it, so the old value must be seeded). `KR-STATUS-NEWEST` was reseeded with two terminal jobs per target, because with the in-flight preference a pending row wins whatever `created_at` says; `KR-STATUS-INFLIGHT` holds the older in-flight job against the newer terminal one.

**SFH-01:** `FN-LOCK-HELPER`, `KR-RACE-INFLIGHT-ALLOC`, `KR-RACE-INFLIGHT-KEY`, `KR-RACE-OTHER-UNIQUE` and the existing `KR-RETRY-BESIDE-PENDING` (its twin finds `EXCEPTION WHEN unique_violation THEN` and the string stayed unique): each `RED (identity ok)`.

**Ordering lessons the runner taught (two defects, both fixed):** the first whole-file run of the recompute gate printed `WRONG-ARM(KR-RACE-INFLIGHT-KEY)` for `KR-RECONNECT` and `KR-RECONNECT-FOLD` (`biting: 42` of 44), and after moving that arm to the end `WRONG-ARM(KR-STATUS-UPDATED)` for `KR-RECONNECT-FOLD` (`biting: 43`). Both arms reconnect a key whose derive is reused, so they run last. Final narrowed whole-file runs on the final SQL: `test_key_lifecycle_recompute.sql` `sections 44 / judged 44 / annotated 44 / waived 0 / biting 44`, `test_key_lifecycle_tombstone.sql` `59 / 59 / 59 / 0 / 59`, `test_api_keys_account_identity.sql` `46 / 46 / 46 / 0 / 46`, `test_api_keys_exchange_not_user_writable.sql` `5 / 5 / 5 / 0 / 5`; each `No defects in the narrowed scope.`

**Full run, final bytes, exit 0 (`nice -n 19 node scripts/mutation-runner/run.mjs`; the log is kept outside the repo):** `scope: FULL 111/111 annotated files`, `coverage: files 111/138`, `arms: 1373/1373/0`, `biting: 1373`, `lane-invocations: 1373`, `per-arm lane time: mean 7.6s over 1373 arm run(s)`, `✅ No defects. Every annotated arm bit its own arm first.` It ran with the floors still at 1364 (below the corpus), as plan 08's did; the CI `sql-mutation` run on the PR head is the first run under 1373.

**Census, each seen RED at its old value first:** `expected 1373 to be 1364` (parser `armsSeen`, floors `totalAnchored`), `The corpus declares 1373 twin(s) ... ARMS_FLOOR is 1364`, `expected 1436 to be 1422` (`stepsSeen`, `needles.length`), `expected 820 to be 811` and `ci.yml's derivation credits test_key_lifecycle_tombstone.sql with 56 arms; the file declares 59` (anti-skip contract), and `cleanup_abandoned_wizard_drafts.sql is classified existence-or-count at 0 call(s) / 2 name(s) but the walk found 0 / 3` (holdings reader census, which the WR-01 re-check moved). Final floors: `FILES_FLOOR` 111 (unchanged), `ARMS_FLOOR` 1364 -> 1373, `WAIVED_CEILING` 0, `sql-tests` `SENTINEL_FLOOR` 47 (unchanged) and `ARMS_FLOOR` 811 -> 820 (+3 +6). One slip of mine, caught by the floors suite before the commit: the blanket 38 -> 44 replacement also hit an unrelated gate's row (`test_ops_staleness_check.sql`); restored.

**Checks after the fixes:** `npm run schema:functions:check` current (158); `lint-sql-gates` `0 finding(s)`; `lint-migration-data-dependence` `83 refusal(s), 83 allowlisted, 0 NEW`; `lint-migration-role-switch` `0 refusal(s)`; `lint-app-guc` `findings 0`; `baseline-content-drift: findings 0`; `npm run typecheck` EXIT=0; `npm run lint` EXIT=0; vitest over the census suites, `holdings-history-reader-census`, `delete-allocator-api-key-rpc`, `oneaccountonce-delete-sql-exec`, `strategies-published-sole-writer-guard`, `audit-coverage`, `legacyretire-runbook-forms`: green. (Two parser and floors tests timed out once under load while the full runner and vitest shared the machine; both pass alone: `2 passed`, `241 passed`.)

### Deviations and what is NOT held

1. **SFH-01, "it is the twin's id" is not achievable in one session.** The flip sits in a `BEGIN ... EXCEPTION` block, so the 23505 rolls back the twin the trigger inserted, and the fall-through enqueue inserts a fresh pending row. The two ALLOC and KEY arms assert instead: the action commits, the original `failed_retry` row is untouched, exactly one row is in flight, a sequence proves the trigger fired once. They hold the handler body; they do not show the dedup handing back a twin another session committed (reasoned, as before).
2. **WR-01's race itself is not reproduced.** One session cannot interleave two backends and the cursor's probes cannot be hooked mid-statement without leaning on the planner's qual order. The migration comment says REASONED, NOT MEASURED. The probes are held by `KD-SWEEP-CRON-SPARE-*` (layered twins).
3. **Twins for the sweep gate sit in the tombstone gate.** `test_cleanup_orphaned_api_keys_sweep.sql` is in the runner's unreachable class (it raises outside the identity idiom) and has no `RED-UNDER-SETUP`, so it cannot carry an executable twin; its assertions were proven by the hand neuters above.
4. **The allocator-literal of the handler's index test has no twin of its own** (`KR-RACE-INFLIGHT-ALLOC`'s twin edits the fall-through body, `KR-RACE-INFLIGHT-KEY`'s misspells the api_key literal); the allocator literal is held by the ALLOC arm's assertions only.
5. **`prod-body-ack` pragmas untouched.** They are derived from origin/main's bodies; the re-based `cleanup_abandoned_wizard_drafts` body and the `reconnect_allocator_api_key` comment changed after the derivation and the pragma lines were not edited to match.
6. **PR2 and PR3 plans cite the old status shape.** `294-09-PLAN.md` and `294-11-PLAN.md` still describe four columns and "created at or after the change stamp"; PR2's reader must compare `updated_at` with the change stamp (a fold into a PENDING row writes nothing, but that row's next transition is after the commit; a fold into a RUNNING row stays the accepted C1 window). Not edited here.
7. LOW and INFO items (WR-04, WR-05, IN-01 to IN-07 and the SFH LOW list) were not touched, per the round's rule.

---

## Round 2 (re-review of fix round 1, PR1)

```yaml
round: 2
head: 313587e77   # fixes 5155f22f4..26f06bdc4; source diff 61d9dc973..HEAD -- . ':!.planning' (16 files)
reviewed: 2026-12-21
reviewer: Claude (gsd-code-reviewer)
depth: deep on the four fixes; a bounded whole-PR pass over c4b74f1c8..HEAD
findings:
  critical: 0
  high: 0
  medium: 3
  low: 1
  info: 3
  total: 7
status: issues_found
```

### Verdict on the four round-1 findings

| Finding | Fixed? | Basis |
|---|---|---|
| WR-01 | **Yes, the code is correct.** But the half of the re-check that matters is held by nothing (R2-03). | `cleanup_abandoned_wizard_drafts` is VOLATILE, so the loop's `IF` (migration:1161-1165) is a new SPI statement with a snapshot taken after the cursor's `FOR UPDATE` was granted. `_api_key_feeds_strategy` is STABLE and reads that snapshot. It covers both `strategies.api_key_id` and `strategy_keys` (snapshot `_api_key_feeds_strategy.sql`), so it is a superset of the cursor's two link clauses. The new header comment states both orders correctly. |
| WR-02 | **Step 4: yes. Step 3: coverage regressed** (R2-01). | The three `KD-SWEEP-CRON-SPARE-*` arms (tombstone gate:1525-1585) assert LIVE and carry layered twins. The find strings are unique, and step 3's last clause is `AND NOT public._api_key_has_history`, so it differs from step 4's. The orphan gate now asserts "spared" as live. |
| WR-03 | **Partly.** The in-flight preference and `updated_at` are right. The terminal fallback still orders by `created_at`, which re-opens round 1's own scenario 3 under the new rule (R2-02). | `updated_at` semantics, checked against baseline:3785-3793 (the touch trigger sets `NEW.updated_at := now()`): a fresh insert defaults to `now()`; the reuse flip's trigger `now()` equals the reconnect's `reconnected_at` (same transaction), so `>=` holds; a fold into PENDING is held under the helper's `FOR UPDATE`, so its next transition comes after the commit. Catalogue verify, FN-STATUS-SHAPE and its twin all moved together. |
| SFH-01 | **Yes.** | The index names in the handler (migration:230-231) match baseline:17620 and :17628. A unique-index violation reports the index name as `CONSTRAINT_NAME`. `RAISE;` in the handler propagates after the subtransaction rollback, so the calling action rolls back. KR-RACE-INFLIGHT-ALLOC/-KEY reach the handler for real: the BEFORE UPDATE trigger inserts the twin first, so the flipped tuple's index insert takes the 23505. KR-RACE-OTHER-UNIQUE proves the re-raise. FN-LOCK-HELPER pins the lock with comments stripped. Deviation 4 (no twin of its own for the allocator literal) is INFO: a misspelt allocator literal re-raises, and KR-RACE-INFLIGHT-ALLOC's assertions go red. |

**Arm ordering and bite: cited, not re-run.** I did not start a pg-lane or a mutation run, because this machine was already loaded. The fixer printed `arms: 1373/1373/0`, `biting: 1373` and `Every annotated arm bit its own arm first` (FIX-LOG). The two WRONG-ARM reorderings are explained there, and the arm header comments at recompute gate:27-29 match the final order. I read every new twin's find/replace against the migration and each one targets its own arm's clause.

**Census, re-measured by me:**

- Sentinels: `ALL 44` and `ALL 59`. `RED-UNDER-M:` counts are 44 and 59, and `===== ARM` counts are 44 and 59.
- `ARMS_FLOOR=820` (ci.yml:4552): its derivation list sums to 820. 1373 = 1364 + 9 (+6 recompute, +3 tombstone).
- `stepsSeen` 1436 = 1422 + 14. The 14 are: 3 layered twins × 2; FN-LOCK-HELPER 2; KR-STATUS-INFLIGHT 2; ALLOC, OTHER-UNIQUE, KEY and STATUS-UPDATED 1 each.
- `npx vitest run` over mutation-annotation-parser, mutation-runner-floors, holdings-history-reader-census, drift-check-scripts and gate-family-meta: `5 passed`, `1278 passed`.
- `npm run schema:functions:check`: current (158).
- `lint-sql-gates`: 0 findings.
- The unrelated `test_ops_staleness_check.sql` row the fixer slipped on is restored. The 38 in the ci.yml list is that file's own figure.

**Deviation 5 (pragmas) is a non-issue, measured.** A `prod-body-ack` acks the LIVE hash, which is origin/main's body. Re-basing the new body does not move it. `sql-body-normalize.mjs --diff-bodies` against `origin/main`'s snapshot gives these live hashes:

- `cleanup_abandoned_wizard_drafts`: `53888e9d…`, the same as migration:112.
- `reconnect_allocator_api_key`: `f2e69a2d…`, the same as migration:108.

### Narrative findings

#### R2-01 (MEDIUM, data integrity, regression introduced by the WR-02 fix): step 3's three link/holdings probes are now held by no assertion

**Files:** `supabase/tests/test_cleanup_orphaned_api_keys_sweep.sql:278-282` (the new history seed), `:301-328` (Cases B to E); `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql:1134-1142` (step 3)

**Issue:**

- **What the seed did.** The fix gave Cases B, C, D and E a `csv_daily_returns` row. Step 3's hard DELETE carries `AND NOT public._api_key_has_history(k.id)` (:1140), so those four keys now leave step 3 whatever its three `NOT EXISTS` clauses say.
- **What held step 3 before.** Before the fix, B to E were history-free. They were the only rows that held step 3's `strategies`, `strategy_keys` and `allocator_holdings` probes.
- **What runs the cron now.** I checked every gate that runs it (`grep -l cleanup_abandoned_wizard_drafts supabase/tests`):
  - KD-SWEEP-CRON-NOHISTORY (tombstone gate:1508) uses only unlinked keys.
  - `test_cleanup_wizard_drafts_race.sql`'s survivor is no longer a candidate.
  - The orphan gate's source checks (:93-102: `NOT EXISTS`, `strategies`, `strategy_keys`, `allocator_holdings`) are satisfied by step 4 and by the new re-check alone.
- **Result.** Deleting step 3's `strategies` or `strategy_keys` clause now leaves every gate green.

That is the more destructive of the two paths. A history-free key that a surviving strategy still links would be hard-deleted:

- `strategies_api_key_id_fkey ... ON DELETE SET NULL` (baseline:18750) silently unlinks a published single-key strategy (Case D's shape).
- `strategy_keys_api_key_id_fkey ... ON DELETE CASCADE` (baseline:18790) silently drops a surviving draft composite's membership (Case B's shape when the survivor is not published).

The fixer's hand neuters removed step 4's clauses and re-checks only, so they did not see this.

**Fix:** keep both shapes. Restore B, C, D and E as history-free keys, which hold step 3. Add history-bearing twins B2, C2, D2 and E2 with the same links and holdings, which hold step 4. Assert every one of them LIVE. Then re-run the hand neuters on step 3's three clauses (byte backup, `cmp` after each restore). The orphan gate is in the runner's unreachable class and declares no `ALL N ARMS EXECUTED` sentinel, so adding keys to its Part 2 moves no census.

**Evidence status:** this finding is reasoned from the seeds and the step-3 predicate. I did not neuter anything to show it.

#### R2-02 (MEDIUM, user-facing, an incomplete WR-03 fix): once a reused job ends, the fallback `created_at DESC` hides it behind a newer terminal row

**File:** `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql:940`, `:950` (and the COMMENT at `:965`, "else the newest by created_at")

**Issue:** this is round 1's WR-03 scenario 3, re-traced under the new `updated_at` rule:

1. A is an old `failed_retry` compose, created at t-5h, with its retry backed off.
2. B was inserted beside A by another enqueuer at t-2h. The enqueue's dedup and the in-flight index both ignore `failed_retry`, as the helper's own comment at :172-181 says. B then ran to `done`.
3. At t the change reuses A (`v_flip` picks A), and the read correctly returns A while it is in flight.
4. When A ends, nothing is in flight. The fallback `ORDER BY ... created_at DESC` then returns **B**, whose `updated_at` (t-2h) predates the change.

Under the reader rule the fix log now prescribes (compare `updated_at` with the change stamp), A is the row that carries the change. PR2's reader is not built yet. If it compares `updated_at` with the change stamp:

- A ending `failed_final` never reads "failed";
- A ending `done` keeps reading "pending". Either way the wrong state lasts until some later enqueue mints a newer row, for the compose that is the 00:40 UTC run.

Round 1 called scenario 3 hygiene-only because the old `created_at` rule ignored both rows. The fix's switch to `updated_at` is exactly what makes it visible.

No arm sees it:

- KR-STATUS-NEWEST seeds `updated_at = created_at` on two terminal rows.
- KR-STATUS-UPDATED stops while the reused rows are still pending.

**Fix:** order the fallback by the last touch, not by the first queueing, in both branches:

```sql
ORDER BY (cj.status IN ('pending', 'running', 'done_pending_children')) DESC, cj.updated_at DESC, cj.id DESC
-- and the same for kj.
```

Correct the COMMENT at :965 and the STEP 12 prose ("else the newest by created_at"). Add an arm seeding A (`failed_retry`, created and updated t-5h) and B (`done`, created and updated t-2h), disconnect, then mark A `failed_final` with an UPDATE (the touch trigger stamps it). Assert that the read returns A as `failed_final` with `updated_at = now()`. Give it a twin that restores `created_at DESC`. KR-STATUS-NEWEST's twin and its find string move with it. The new arm also moves `ARMS_FLOOR`, the sql-tests `ARMS_FLOOR`, the sentinel and the parser and floors pins (+1 arm, +1 step).

**Caveat on `updated_at DESC`.** Non-status writers also move `updated_at` (R2-L1). `mark_compute_job_kept_figures` (baseline:8929) has no status filter, and `retract_ledger_refresh_marker` (:11250) excludes only `done`. The worker calls both on the job it is running, so in practice they touch in-flight rows. I did not prove that neither can touch a terminal row of these two kinds. If one can, that row would win the fallback. That is still closer to "latest state" than `created_at`, but it is worth one check before the fix.

#### R2-03 (MEDIUM, a data-integrity fix held by no arm): deleting only the WR-01 strategy-link re-check leaves every gate green

**File:** `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql:1161` (`IF public._api_key_feeds_strategy(v_tomb_key)`)

**Issue:** round 1 said that the strategy-link half of the re-check is the part that matters. The holdings half is pinned by the reader census (`names: 3`, holdings-history-reader-census.test.ts:228). The strategy-link half is pinned by nothing:

- Every `KD-SWEEP-CRON-SPARE-*` twin is layered. The cursor clause and the re-check go together, so removing the re-check alone (`IF FALSE OR EXISTS (...holdings...)`) changes no single-session outcome. The cursor clause still spares the key.
- There is no source pin of the kind SFH-01 got for its unobservable lock (FN-LOCK-HELPER).

This is the same class as SFH-01 (a defensive path no arm reaches) and the same class as WR-02.

Deviation 2 says the race "cannot be hooked mid-statement" in one session. It does not need to be:

- The cursor's snapshot is fixed when it opens. A row it fetches later is still judged against that snapshot, by command id.
- A test-local AFTER UPDATE trigger on `api_keys` fires on the tombstone UPDATE of the first candidate. If it inserts a `strategy_keys` row (or a `strategies` link) for the other candidate key of the same owner, the second iteration's cursor row still passes the stale `NOT EXISTS`, and only the re-check sees the new link.
- Expected result: exactly one of the two keys is tombstoned, and the other is live with its link. With the re-check deleted, both are tombstoned.
- The cursor has no `ORDER BY`, so the trigger links "the other candidate", whichever of the two runs second.
- The trigger needs a fire-once guard, like the sequence in `_kr_twin_shots`. Under the twin, the second tombstone would re-fire it, and the link it inserts would then point at a tombstone, which the link triggers refuse.
- **This recipe is REASONED, NOT MEASURED.** I overrule the fixer's deviation 2 by reasoning about cursor snapshot visibility, not by running the arm. If it does not bite on the lane, the comment-stripped source pin below is the fallback.

**Fix:** add that arm (KD-SWEEP-CRON-RECHECK-LINK), with a RED-UNDER-M twin that replaces `    IF public._api_key_feeds_strategy(v_tomb_key)\n` with `    IF FALSE\n` alone. At minimum, add a comment-stripped source pin like FN-LOCK-HELPER. Then move the floors (+1 arm, +1 step). Also correct the header comment's "REASONED, NOT MEASURED for either order: one session cannot interleave two backends" so that it names the arm.

#### R2-L1 (LOW): `updated_at` is not "the last state transition"

**File:** migration `:965` (COMMENT), STEP 12 prose (`:908-915`)

The touch trigger (baseline:3790) moves `updated_at` on every UPDATE, and three writers change no status:

- the claim-renewal heartbeat `renew_compute_job_claims` (baseline:10755, running rows);
- the metadata writers `set_compute_job_progress` (:11767) and `mark_compute_job_kept_figures` (:8929).

A RUNNING job claimed before the change therefore reads as carrying it after its next heartbeat. That is the accepted C1 window, so there is no new outcome. But PR2 must not treat `updated_at >=` stamp on a running row as "carries the change", and the COMMENT should say "last write", not "last state transition".

#### Info

- **R2-I1:** deviation 4 is held after all. A misspelt allocator literal re-raises the 23505, the disconnect fails, and KR-RACE-INFLIGHT-ALLOC goes red. It simply has no twin of its own.
- **R2-I2 (whole-PR pass):** a stale placeholder comment survives in `delete_allocator_api_key` (migration:524, `-- PLAN-03-LINK-REFUSAL: plan 03 inserts the strategy-link refusal (KEY-03) here`) directly above the refusal that plan 03 did insert.
- **R2-I3 (pre-existing, recorded so it is not lost):** step 3's hard DELETE keeps round 1's excluded one-statement shape. In the attach-first order its consequence is silent, not a refusal: SET NULL on `strategies.api_key_id` and CASCADE on `strategy_keys` (baseline:18750, :18790) drop a link committed while the DELETE waited. This dates from 20260713120000, so it is not counted. A re-check like step 4's cannot follow a DELETE, so the remedy would be lock-then-probe, as `delete_api_key_if_unreferenced` does.

### Whole-PR sanity pass (bounded)

On top of the fix diff, I re-read these bodies in full:

- `_enqueue_lifecycle_recompute` (migration:129-292);
- `cleanup_abandoned_wizard_drafts`;
- `get_allocator_recompute_state`;
- `delete_allocator_api_key`;
- `_tombstone_api_key`;
- `_api_key_feeds_strategy`.

I also checked:

- the rollback's coverage of every changed object (it drops the five-column read by its `()` signature, which still matches);
- that no app, worker or e2e code reads `get_allocator_recompute_state` or `reconnected_at` yet;
- every `UPDATE compute_jobs` site in baseline, for R2-02 and R2-L1.

Beyond R2-01 to R2-03, I found nothing new at MEDIUM or above. I did not re-read the 94 + 9 arm bodies that were not in the fix diff, or the rollback body by body. Round 1 covered both.

### Open item for the orchestrator (outside this diff, not a finding)

Deviation 6: `294-09-PLAN.md` and `294-11-PLAN.md` still describe a four-column read and a "created at or after the change stamp" rule. PR2 must be re-planned against the five-column read and the R2-02 ordering before it executes. Otherwise it rebuilds the WR-03 defect in TypeScript.

_Round 2 reviewed: 2026-12-21 — Claude (gsd-code-reviewer)_

### Silent-failure hunter, round 2 (same scope as Round 2 above)

- MEDIUM SFH2-M1 = R2-01 (same defect, found independently): the WR-02 fix gave spared Cases B–E history, so step 3's `strategies`, `strategy_keys` and `allocator_holdings` NOT EXISTS clauses are held by no gate; keep history-free copies of each reference type asserted present (or annotated step-3 twins in the tombstone gate).
- LOW (recorded, not acted on): SFH2-L1 the NULL `CONSTRAINT_NAME` case is correct (`IS DISTINCT FROM`) but no arm raises a nameless unique_violation; SFH2-L2 the WR-01 re-check's CONTINUE branch never executes in a test (= R2-03, acted on there); SFH2-L3 the `updated_at` comment overclaims for a job claimed before the change (the recorded C1 window); SFH2-L4 an in-flight row stuck in flight masks a newer failed_final until the reaper moves it.

---

## FIX-LOG (fix round 2: R2-01, R2-02, R2-03)

Fixer: Claude (gsd-code-fixer), 2026-12-21, in the phase worktree on branch `phase-294-keyremoval` (no nested review-fix worktree: it has no `node_modules` and cannot run the gates; the caller named this worktree). The code of all three findings was committed by an earlier pass of this round, which stopped before the censuses, the bite evidence and this log; this pass reviewed those commits against the prescribed fixes, found them complete, and did the rest. Commits, in order:

| Commit | Finding | What changed |
|---|---|---|
| `b258cb825` | R2-01 | the orphan-sweep gate keeps its history-bearing Cases B to E (step 4) and gains history-FREE copies B0 (member of a surviving draft composite), D0 (single-key link of a surviving draft) and E0 (`allocator_holdings` reference), each asserted LIVE with its credentials and its reference intact; the tombstone gate gains `KD-SWEEP-CRON-NOHIST-STRATEGIES`, `-SK`, `-HOLDINGS`, each dropping ONE step 3 clause |
| `36430c64e`, `a4221376a` | R2-02 | the fallback of both halves of `get_allocator_recompute_state` orders by `updated_at` (the in-flight term still first); function comment, STEP 12 prose and COMMENT say "last written" (R2-L1) and name the two metadata writers they rely on; snapshot regenerated; new arm `KR-STATUS-FINISHED` with its twin; the twins of `KR-STATUS-NEWEST` and `KR-STATUS-INFLIGHT` moved their find strings |
| `3dd81ce69` | R2-03 | new arm `KD-SWEEP-CRON-RECHECK-LINK` (test-local AFTER UPDATE trigger on `api_keys` links the second candidate when the first is tombstoned; the cursor's snapshot cannot see it, only the re-check can); twin replaces `IF public._api_key_feeds_strategy(v_tomb_key)` with `IF FALSE`; the cron's header comment no longer says both orders are unmeasured; snapshot regenerated |
| `e14663c46` | R2-I2 | the stale `PLAN-03-LINK-REFUSAL` placeholder comment (3 lines) removed from `delete_allocator_api_key`; comment-only, snapshot regenerated (`Wrote 158 function snapshot file(s)`, only `delete_allocator_api_key.sql` changed) |
| `a2a8b6ad3` | census | floors and pins for +5 arms (below) |
| `f513071ad` | census | the full run's own figures written into the floor comments and the `GREEN_LOG` fixture (`mean 2.9s`) |

### Review of the three R2 commits against the prescribed fixes

- **R2-01:** complete. B, C, D, E keep their history (step 4); B0, D0 and E0 are history-free and each asserted live. The three twins each remove one of step 3's `NOT EXISTS` clauses by a find string that occurs once (the lines carry `AND NOT public._api_key_has_history(k.id)` after them, which step 4's do not). C has no history-free copy: a published composite is the `strategy_keys` shape B0 already holds.
- **R2-02:** complete. Both halves order `(in-flight) DESC, updated_at DESC, id DESC`; no `newest by created_at` text is left in the migration or the snapshot; COMMENT and prose say "last write". `KR-STATUS-FINISHED` seeds an old `failed_retry` and a newer `done` job for the compose and for a key's derive, reuses the old ones, ends them, and asserts the old ones are returned. The in-practice claim that the two metadata writers touch only in-flight rows is the earlier pass's reading of the worker; I did not re-verify it and the comment says it is not held.
- **R2-03:** complete. The reviewer's recipe worked on the first lane, so the comment-stripped source pin fallback was not needed.

### Evidence (every line is a runner or psql printout from this round)

**New and changed arms, `node scripts/mutation-runner/run.mjs --file <gate> --arm <ID>`, each `baseline ... exit 0`, `arm ... exit 3  RED (identity ok)`, `restore ... exit 0`:** `KR-STATUS-FINISHED`, `KR-STATUS-NEWEST`, `KR-STATUS-INFLIGHT`, `KR-STATUS-UPDATED`, `FN-STATUS-SHAPE` in `test_key_lifecycle_recompute.sql`; `KD-SWEEP-CRON-NOHIST-STRATEGIES`, `KD-SWEEP-CRON-NOHIST-SK`, `KD-SWEEP-CRON-NOHIST-HOLDINGS`, `KD-SWEEP-CRON-RECHECK-LINK`, and the round 1 `KD-SWEEP-CRON-SPARE-STRATEGIES`, `-SK`, `-HOLDINGS` in `test_key_lifecycle_tombstone.sql` (re-run because the migration moved under them). That is 12 arms, 12 RED with identity ok, every baseline and restore exit 0. The twin of `KD-SWEEP-CRON-RECHECK-LINK` is the single-edit `IF FALSE` replacement: the arm bites without the layered cursor edit, so the reasoning in R2-03 held.

**Whole-file narrowed runs on the final SQL, each `No defects in the narrowed scope.` and no WRONG-ARM defect:** `test_key_lifecycle_recompute.sql` `sections 45 / judged 45 / annotated 45 / waived 0 / biting 45`, `test_key_lifecycle_tombstone.sql` `63 / 63 / 63 / 0 / 63`, `test_api_keys_account_identity.sql` `46 / 46 / 46 / 0 / 46`, `test_api_keys_exchange_not_user_writable.sql` `5 / 5 / 5 / 0 / 5`. The new arms needed no reordering: `KR-STATUS-FINISHED` reconnects, so it sits after `KR-STATUS-UPDATED` and before `KR-RACE-INFLIGHT-KEY`, and the whole-file run printed `biting: 45`.

**R2-01, hand neuters of step 3's three clauses (unreachable class, no executable twin of its own).** Run on a pg-lane carrying the tombstone gate's `RED-UNDER-SETUP` plus the `key_permission_audit` and published-composite-guard migrations. Baseline (migration as committed): Part 1 OK, Cases B to E and B0, D0, E0 pass, then the lane stops at `CLEAN-02 Case G: compute_jobs child of swept key_h not CASCADE-deleted (count=1)`, the same lane-fixture difference round 1 recorded (the gate runs whole on the real baseline, below). Each neuter deleted ONE line of step 3's hard delete (`migration:1142`, `:1143`, `:1144`) and nothing in step 4:

- `strategies` clause out: `CLEAN-02 Case D0: history-free key still linked via strategies.api_key_id was swept or tombstoned (live keys with credentials=0)`
- `strategy_keys` clause out: `CLEAN-02 Case B0: history-free key of a surviving composite member was swept or tombstoned (live keys with credentials=0)`
- `allocator_holdings` clause out: `ERROR:  23503: update or delete on table "api_keys" violates foreign key constraint "allocator_holdings_api_key_id_fkey" on table "allocator_holdings"` (the holdings foreign key is RESTRICT, so the hard delete aborts the whole sweep before Case E0's own message; the gate goes red on the abort, not on a named message)

**Deviation from "byte backup, `cmp` after restore":** the neuters were applied to scratch COPIES of the migration (`sed '<n>d'`) passed to the lane in place of the checkout's file, so the checkout was never edited; `git diff --quiet` printed clean after all three and `git status --porcelain` showed 0 lines. There is no restore to `cmp`.

**Local stack (the real baseline, `scripts/local-stack/run.sh up`, the migration replayed on the dump):** `sql-corpus-report.mjs` over `test_cleanup_orphaned_api_keys_sweep.sql`, `test_key_lifecycle_tombstone.sql`, `test_key_lifecycle_recompute.sql`, `test_api_key_delete_atomicity.sql`, `test_api_keys_account_identity.sql` and `test_api_keys_exchange_not_user_writable.sql`: `sql-corpus: files=6 pass=6 fail=0 whole-file-skip=0 lane-only=0`. This is the only place the orphan gate runs end to end, including Case G and the new B0, D0, E0. Torn down: `down complete`, `--assert-teardown`: `surviving quantalyze containers -> 0`, and `docker ps` lists none.

**Full run, final bytes, exit 0 (`nice -n 10 node scripts/mutation-runner/run.mjs`, floors already at 1378):** `scope: FULL 111/111 annotated files`, `coverage: files 111/138`, `arms: 1378/1378/0`, `biting: 1378`, `lane-invocations: 1378`, rows `file test_key_lifecycle_recompute.sql: sections 45 / judged 45 / annotated 45 / waived 0 / biting 45` and `file test_key_lifecycle_tombstone.sql: sections 63 / judged 63 / annotated 63 / waived 0 / biting 63`, `per-arm lane time: mean 2.9s over 1378 arm run(s)`, `✅ No defects. Every annotated arm bit its own arm first.` Tree at `a2a8b6ad3`. A first attempt, started while the machine's load average was near 90, ran at about 50 s per arm; I stopped it (by its own pid) after 63 arms and re-ran when the load fell to about 6. The 1378 run is therefore the first run under `ARMS_FLOOR = 1378` locally; the CI `sql-mutation` on the PR head runs it again.

**Census, seen RED at its old value first (vitest on the unmoved pins) EXCEPT two pins, see below:** `expected 1378 to be 1373` (parser `armsSeen`, floors `totalAnchored`), `expected 1442 to be 1436` (`stepsSeen`, `needles.length`), `The corpus declares 1378 twin(s) of which 0 are waivers, so a green run bites 1378. ARMS_FLOOR is 1373` (floors ratchet), and in `ci-anti-skip-gate.contract.test.ts` `expected 825 to be 820` and `ci.yml's derivation credits test_key_lifecycle_tombstone.sql with 59 arms; the file declares 63`. Moved to GREEN: `ARMS_FLOOR` (`scripts/mutation-floors.mjs`) 1373 -> 1378 (+4 tombstone, +1 recompute); parser `armsSeen` and floors `totalAnchored` 1373 -> 1378; `stepsSeen` and `needles.length` 1436 -> 1442 (+6: three NOHIST twins 1 step each, `RECHECK-LINK` 1, `KR-STATUS-FINISHED` 2); the `GREEN_LOG` fixture (`arms`, `biting`, `lane-invocations`, the two file rows 44 -> 45 and 59 -> 63, the derived `rows sum to 1377`, `1379` and `biting (1379) exceeds executed (1378)` literals, `mean 2.9s`); `gate-family-meta` pin `ARMS_FLOOR=1378`; `ci.yml` `sql-tests` `ARMS_FLOOR` 820 -> 825 (`+ 59 + 44` -> `+ 63 + 45`, sentinel table rows 63 and 45, `SENTINEL_FLOOR` stays 47) and `drift-check-scripts` pins `ARMS_FLOOR=825`; `FILES_FLOOR` 111 and `WAIVED_CEILING` 0 unchanged. The `gate-family-meta` pin and the `drift-check-scripts` pin track the declared constants, so they were GREEN in the first RED run and were NOT seen RED at the old value then; afterwards each was shown RED by reverting only its pin from a byte backup (`gate-family-meta`: `a threshold site not in KNOWN_THRESHOLD_SITES` with `ARMS_FLOOR=1373`; `drift-check-scripts`: `ci.yml still declares SENTINEL_FLOOR=47 and ARMS_FLOOR=825 at HEAD` failing with the pin at 820), then restored and `cmp`-equal. `holdings-history-reader-census` did not move (`names: 3` still holds: R2-03 added no `allocator_holdings` name). `docs/sql-gate-lineage.md` carries the dated entry.

**Checks after the fixes (typecheck, lint, the linters, `schema:functions:check` and the content-drift check were run on the `a2a8b6ad3` tree and RE-RUN at the log commit `5ab45684f`, same results; vitest as listed):** vitest over `mutation-annotation-parser`, `mutation-runner-floors`, `holdings-history-reader-census`, `drift-check-scripts`, `gate-family-meta` and `contracts/ci-anti-skip-gate.contract.test.ts`: `6 passed`, `1311 passed`; `sql-mutation-nightly-parity` and `sql-mutation-scope-step` green in the earlier combined run. The source-reading suites that read the migration and its function snapshots (`delete-allocator-api-key-rpc`, `oneaccountonce-delete-sql-exec`, `strategies-published-sole-writer-guard`, `audit-coverage`, `legacyretire-runbook-forms`, `holdings-history-reader-census`, `sql-mutation-nightly-parity`, `sql-mutation-scope-step`) re-run at the log commit: `8 passed`, `308 passed | 4 skipped`. `npm run typecheck` `TC-EXIT=0` and `npm run lint` `LINT-EXIT=0` re-run at the log commit. `npm run schema:functions:check`: `SQL function snapshot is current (158 functions).` `lint-sql-gates`: `0 finding(s), 0 measure-fail(s), 0 allowlist error(s)`. `lint-migration-data-dependence`: `83 refusal(s), 83 allowlisted, 0 NEW`. `lint-migration-role-switch`: `0 refusal(s)`. `lint-app-guc`: `findings 0`. `baseline-content-drift-check`: `findings 0` (`awaiting` rows for the functions the dump does not carry yet, as designed). `npm run typecheck`: `TC-EXIT=0`. `npm run lint`: `LINT-EXIT=0`. In the first combined vitest run, two tests (`mutation-annotation-parser` REAL CORPUS rule 3b, `mutation-runner-floors` IN-05 `--parse-only`) hit the 30 s default timeout because the machine was loaded; both files pass alone with `--testTimeout=170000` (`108 passed`, `133 passed`), as in round 1.

### Deviations and what is NOT held

1. **R2-01's `allocator_holdings` neuter goes red on the 23503 abort, not on Case E0's named message.** The sweep aborts before the assertion is reached. That is still the gate failing, and it is the shape the file's own header names ("no 23503 abort"), but the E0 assertion text itself is never the first failure under that neuter.
2. **R2-01's neuters are run by hand on a lane, not by the runner.** The orphan gate is in the unreachable class (it raises outside the identity idiom) and has no `RED-UNDER-SETUP`, so it cannot carry an executable twin. The tombstone gate's `KD-SWEEP-CRON-NOHIST-*` arms are the executable guard for the same three clauses and are bitten by the runner.
3. **R2-03 holds the attach-BEFORE-lock order only.** The arm reproduces a link committed after the cursor's snapshot and before the re-check. The attach-AFTER-lock order (a second backend's share lock racing the row lock) cannot be played in one session and stays REASONED, NOT MEASURED, as the migration comment now says. The holdings half of the re-check is still pinned only by the reader census (`names: 3`), not by an arm. The arm finds its second candidate by the label prefix `key tombstone recheck%`; a rename of the `kd_key` label helper would make the trigger link nobody, both keys would be tombstoned and the arm's own baseline would go red (`v_n = 2`), so the coupling fails loud, not vacuous (reasoned from the arm's assertions, not run).
4. **The cron's cursor clauses of step 4 were not re-neutered this round.** Round 1's layered twins and hand neuters cover them; nothing in step 4 changed.
5. **R2-L1's second half is a comment, not a gate.** "`updated_at` is the last write" is held by `KR-STATUS-UPDATED` and `KR-STATUS-FINISHED`; that no worker writer touches a TERMINAL row of these two kinds (the reviewer's caveat) is not proven and not held. PR2 must not read `updated_at >=` the stamp on a RUNNING row as "carries the change" (the accepted C1 window).
6. **Not touched, per the round's rule:** R2-I1, R2-I3 (step 3's one-statement hard delete in the attach-first order, pre-existing since 20260713120000), SFH2-L1 to L4. R2-I3 remains the one with a real remedy (lock-then-probe, as `delete_api_key_if_unreferenced` does) and is a candidate for routing if the founder wants it.
7. **Open item for the orchestrator unchanged:** `294-09-PLAN.md` and `294-11-PLAN.md` still describe the four-column read and a `created_at` rule; PR2 must be re-planned against the five-column read and the `updated_at` fallback before it executes. Not edited here.
8. **The `GREEN_LOG` fixture is a copy, not a re-run of the runner.** Its figures come from this round's full run; the runner's behaviour on a real corpus is proven by that run and by the CI `sql-mutation` on the PR head.

---

## Round 3 (re-review of fix round 2, PR1)

```yaml
round: 3
head: d79aee3e7   # fixes b258cb825, 36430c64e, 3dd81ce69, a4221376a, e14663c46, a2a8b6ad3, f513071ad, d79aee3e7 (merge 6946ad395 excluded: main's analytics-service, VERSION, CHANGELOG only)
reviewed: 2026-12-21
reviewer: Claude (gsd-code-reviewer)
depth: deep on the three R2 fixes and the census moves; a bounded whole-PR pass over c4b74f1c8..HEAD -- supabase/migrations supabase/schema/functions
findings:
  critical: 0
  high: 0
  medium: 0
  low: 2
  info: 3
  total: 5
status: clean
```

### Verdict on the three round-2 findings

| Finding | Fixed? | Basis |
|---|---|---|
| R2-01 | **Yes.** | The step-3 hard delete (migration:1139-1146) is held again by history-free keys. **Orphan gate:** B0, D0 and E0 (`test_cleanup_orphaned_api_keys_sweep.sql:372-395`) carry no `csv_daily_returns` row. Each is asserted LIVE with credentials, and B0 and D0 also assert that the survivor's reference is intact. The doomed-drafts count (`:330`) now includes the three new drafts. **Tombstone gate:** `KD-SWEEP-CRON-NOHIST-STRATEGIES`, `-SK` and `-HOLDINGS` (`test_key_lifecycle_tombstone.sql:1593`, `:1614`, `:1632`) each drop ONE step-3 clause. Each find string ends with `AND NOT public._api_key_has_history(k.id)\n`, which occurs only in step 3 (step 4 reads `AND public._api_key_has_history`), so `occurrences: 1` targets step 3 alone. **Each arm fails for the reason it claims:** (a) `kd_strategy` inserts only `strategies.api_key_id` and no `strategy_keys` row (`:322-331`), so with the strategies clause dropped nothing else spares the key. The DELETE succeeds and the survivor's link goes SET NULL, so `v_n = 0`. (b) `kd_composite` inserts only a member row (`:334-345`), so with the strategy_keys clause dropped the CASCADE removes it. (c) With the holdings clause dropped, the RESTRICT foreign key raises 23503, and `kd_cron` (`:442-459`) records it as `sqlstate`. |
| R2-02 | **Yes. The caveat round 2 left open is now checked.** | Both halves now order by `(in-flight) DESC, updated_at DESC, id DESC` (migration:941, :951). `compute_jobs.updated_at` is `NOT NULL DEFAULT now()` (baseline), so `DESC`'s NULLS FIRST cannot surface a stale row. **The caveat, checked:** I looked at every writer of `compute_jobs` in baseline and in the migrations newer than the dump. Each one either changes status (claim, defer, done, failed, reclaim, reset, the fan-in release, `set_departed_key_history_inclusion`) or is a metadata write that cannot reach a terminal row of these two kinds in practice: (a) `renew_compute_job_claims`, `set_compute_job_progress` and its sibling at :11799 filter `status = 'running'`; (b) `clear_compute_job_seed_hold` (baseline and 20261210120000) touches `sync_trades` only; (c) `mark_compute_job_kept_figures` (`job_worker.py:8390`) is called on the job being run, BEFORE that job's own terminal write; (d) `retract_ledger_refresh_marker` acts only on `ledger-refresh` marker rows, which are the deduped in-flight job (`long_fetch.py:147`, and `_enqueue_compute_job_internal`'s dedup). So the comment's "never on a terminal row in practice" is now supported. It is still not enforced by the database, and the comment says so. **`KR-STATUS-FINISHED`** (`test_key_lifecycle_recompute.sql:1141`) seeds A as `failed_retry` with created_at = updated_at = t-5h/t-4h, and B as `done` at t-2h, for both the compose and the key. The disconnect and reconnect reuse A, and an explicit UPDATE ends it `failed_final`. Its twin restores `created_at DESC` with the in-flight term kept, and B then wins on both halves. That is the round-2 scenario 3 exactly. `kr_state` aggregates `ORDER BY r.kind`, so the expected array order is deterministic. |
| R2-03 | **Yes.** | `KD-SWEEP-CRON-RECHECK-LINK` (`test_key_lifecycle_tombstone.sql:1653-1701`). **Why it reaches the re-check:** the step-4 cursor's NOT EXISTS probes are judged on the cursor's snapshot, and plpgsql also prefetches the FOR-loop rows in batches, so both candidates are judged before the first loop body runs. The trigger's INSERT has a later command id and is invisible to that snapshot either way. Only the re-check at migration:1166, a new statement, sees it. **Its twin** (`IF FALSE`) leaves the holdings half in place and changes the outcome to two tombstones with `swept = 2`, so it bites on `v_n`, `v_jobs` and `swept` alike. **The trigger:** it is scoped by owner and label prefix, guarded by `deleted_at IS NULL`, and dropped before the assertions. The inserted strategy passes the live-key FOR SHARE check because the same transaction already holds the cursor's FOR UPDATE. **The header comment's attach-after-lock claim (migration:1096-1097) is correct:** both link triggers take `FOR SHARE` on the key row in a BEFORE trigger (migration:635-640, :686), so an attach that arrives after the cron's row lock waits, re-reads the updated version under READ COMMITTED and raises `KEY_DELETED`. The foreign key's own `FOR KEY SHARE` is not what refuses it. |

**R2-I2 (taken although INFO):** commit `e14663c46` is comment-only (the diff's only non-comment line is a blank line). No test or script references `PLAN-03-LINK-REFUSAL`.

**Arm bite: cited and read, not re-run.** I did not start a lane, a mutation run or Docker. The fixer printed 12 targeted arms `RED (identity ok)` and whole-file `biting 45` and `biting 63` with no WRONG-ARM, and a full run `arms: 1378/1378/0`, `biting: 1378` at tree `a2a8b6ad3` (FIX-LOG round 2). I read every new twin's find/replace against the migration at HEAD. Each targets its own clause, and none of the twins can be pre-empted by an earlier arm that I could identify by reading.

**Census, re-measured by me at HEAD:**

- Sentinels are `ALL 63` and `ALL 45`. The `RED-UNDER-M:` and `===== ARM` counts are 63 and 45 in each file.
- `ci.yml` `ARMS_FLOOR=825`: its 47-term derivation sums to 825, and `SENTINEL_FLOOR=47` is unchanged.
- `scripts/mutation-floors.mjs`: `ARMS_FLOOR = 1378`, `FILES_FLOOR = 111`, `WAIVED_CEILING = 0`. 1378 = 1373 + 5.
- `stepsSeen`/`needles.length` 1442 = 1436 + 6: three single-edit NOHIST twins, one RECHECK-LINK twin, and the two-edit FINISHED twin.
- **Every census-commit line, read:** `git show -U0 a2a8b6ad3 f513071ad d79aee3e7 -- scripts src docs .github`, 110 changed lines. Every assertion change is a number move: 1373 to 1378, 1372 to 1377 and 1374 to 1379 for the fixture's deliberate off-by-one cases, 1436 to 1442, 820 to 825, and the `GREEN_LOG` rows. No pin was loosened, no exact match became a range, and `WAIVED_CEILING` did not move. The one `KNOWN_THRESHOLD_SITES` entry that changed moved its literal `ARMS_FLOOR=1373` to `=1378`. `d79aee3e7`'s source change is one comment in `mutation-annotation-parser.test.ts`.
- `npx vitest run` over `drift-check-scripts`, `gate-family-meta`, `contracts/ci-anti-skip-gate.contract`, `mutation-runner-floors` and `mutation-annotation-parser` with `--testTimeout=170000`: `5 passed`, `1298 passed`.
- `npm run schema:functions:check`: `current (158 functions)`. `lint-sql-gates`: `0 finding(s)`.

### Findings (MEDIUM and above)

None.

### LOW and INFO (recorded here only, per CLAUDE.md; not to be booked or fixed)

- **R3-L1 (LOW):** `KD-SWEEP-CRON-RECHECK-LINK` asserts the GLOBAL `swept = 1` (`test_key_lifecycle_tombstone.sql:1698`). The cron sweeps every owner's abandoned drafts, so the assertion holds only while no earlier arm leaves an 8-day draft unswept. If one ever does, the failure is loud (baseline red), not vacuous. The arm's own two keys are already held by `v_n` and `v_jobs`.
- **R3-L2 (LOW, carried from FIX-LOG round 2, deviation 3):** the holdings half of the in-loop re-check is held by the reader census (`names: 3`) and by no behaviour arm.
- **R3-I1 (INFO):** the recompute gate's sentinel NOTICE (`test_key_lifecycle_recompute.sql:1215`) still says "the in-flight job per target else the newest". The read now falls back to the job last written.
- **R3-I2 (INFO):** `KD-SWEEP-CRON-RECHECK-LINK` creates its trigger function in `public`, not `pg_temp`. That is harmless: the file runs inside BEGIN ... ROLLBACK and drops both objects before its assertions.
- **R3-I3 (INFO, pre-existing):** `delete_api_key_if_unreferenced` checks no `allocator_holdings`, so a history-free key with holdings raises 23503 there. The base body had the same gap. A key WITH history is now tombstoned and keeps its holdings, so the PR narrows the gap and does not widen it.

### Whole-PR sanity pass (bounded)

**Re-read in full at HEAD:**

- `_enqueue_lifecycle_recompute`;
- `disconnect_allocator_api_key`;
- `_tombstone_api_key`;
- `delete_allocator_api_key`;
- `check_strategy_api_key_ownership`;
- `enforce_strategy_keys_owner_coherence`;
- `reconnect_allocator_api_key`;
- `get_allocator_recompute_state`;
- `delete_api_key_if_unreferenced`, diffed against base;
- `cleanup_abandoned_wizard_drafts`.

**Confirmed:**

- R2-03 and R2-I2 changed only comments in the migration, so the rollback's restored bodies are unaffected.
- The function snapshot is current.

**Not re-read this round:** `sanitize_user`, the STEP 3 verify block and the rollback body by body. Round 1 covered them, and the round-2 fixes do not touch them. I found nothing new at MEDIUM or above.

### Open item for the orchestrator (unchanged, not a finding)

`294-09-PLAN.md` and `294-11-PLAN.md` still describe the four-column read and a `created_at` rule. PR2 must be re-planned against the five-column read and the `updated_at` fallback, and must not read `updated_at >=` stamp on a RUNNING row as "carries the change" (the C1 window).

_Round 3 reviewed: 2026-12-21 — Claude (gsd-code-reviewer)_

### Round 3, the other three reviewers (same scope, HEAD d79aee3e7 / 3ed6305d1)

- **silent-failure-hunter, round 3:** no MEDIUM or higher. LOW only (recorded here, not acted on): the holdings half of the cron re-check is held by the reader census only (= R3-L2); KR-STATUS-FINISHED cannot tell which write stamped `updated_at` (KR-STATUS-UPDATED holds that); the holdings neuter reds on the 23503 abort, not on E0's text; B0/D0/E0 are held by hand neuters plus the executable NOHIST twins; a stuck in-flight row masks a newer `failed_final` until the reaper moves it (SFH2-L4, a PR2 reader concern); step 3's one-statement hard DELETE (R2-I3, pre-existing since 20260713120000).
- **migration-reviewer, final file:** CLEAN, 0 findings. Stamp 20261221120000 above the PROD ledger tip 20261220150000 (read 2026-12-21 through the MCP, marker query first) and above origin/main's newest file; no applied migration edited; data-dependence lint 0 NEW; role-switch lint 0; snapshots current (158). Note below the bar: `get_allocator_recompute_state`'s terminal-row read has no supporting index (bounded to the caller's rows); a `(allocator_id, kind, updated_at DESC)` index is a possible follow-up if the pending note polls often.
- **rls-policy-auditor, final file:** CLEAN, 0 CRITICAL / HIGH / MEDIUM / LOW. Every lifecycle RPC and the status read are `auth.uid()`-scoped; the private helpers hold no API-role EXECUTE; `REVOKE DELETE ON api_keys FROM authenticated, anon` is read back by the self-verify.

**PR1 review verdict after round 3: clean on all four reviewers.**

## FIX-LOG (CI fix: insert-fence gate DELETE half)

**Failure.** CI `sql-tests` (local-stack lane, which replays `20261221120000_key_lifecycle_tombstone.sql` on the dump) failed at `supabase/tests/test_api_keys_insert_not_client_writable.sql:692`: `OUTAGE (6): authenticated lost DELETE on api_keys ... REMEDY: GRANT DELETE`. Arm 4 of the same file ("the REVOKE is INSERT-ONLY, DELETE still works") would have failed next for the same reason.

**Cause.** The migration withdraws DELETE on `public.api_keys` from `authenticated` and `anon` on purpose (CONTEXT [C7, OQ-3]: a direct REST DELETE skips the tombstone and the KEY-03 refusal). This gate's DELETE half predates that. Plan 03 re-based the sibling `test_api_keys_exchange_not_user_writable.sql` and missed this file because its `RED-UNDER-SETUP` did not load the 294 migration, so the pg-lane still granted DELETE and the mutation corpus stayed green while the local stack went red.

**Fix (gate only, migration untouched).**
- Arm 6: the `OUTAGE (6)` raise ("authenticated lost DELETE") is removed. The INSERT-class ACL checks stay.
- Arm 4: inverted as the sibling's arm 4 was. The owner's direct DELETE must be refused with SQLSTATE 42501 and the message `permission denied for table api_keys` (a table-permission denial, not an RLS filter that deletes zero rows), the row must survive (read back as the privileged role), and neither `authenticated` nor `anon` may hold DELETE in the ACL. Unconditional, in both marker states: the DELETE revoke has no landing window and a gate keyed on the privilege it guards would be disarmed by the regression. Twin: `GRANT DELETE ON public.api_keys TO authenticated` (a `sql` step, was an `edit` narrowing `api_keys_owner`).
- `RED-UNDER-SETUP`: now the sibling's measured chain (which ends with 20261221120000 and carries fixture 49, the client ACL) plus `20261127120100_insert_api_key_rpc_and_user_id_immutable.sql` for arm 2b, inserted at its chronological position. Without it the twin changes nothing, because DELETE is still granted on the lane.
- Header prose for arms 4 and 6 and the SKIP notice re-stated.

**Evidence.**
- pg-lane baseline, whole file: all assertions OK (1, 3, 2s, 2a, 2b, 2c, 2w {add_wizard_composite_key, create_wizard_strategy, insert_api_key}, 2w-q, 2w-m, 5, 6, 4), zero SKIP lines.
- `node scripts/mutation-runner/run.mjs --file supabase/tests/test_api_keys_insert_not_client_writable.sql`: `arms: 10/10/0`, `biting: 10`, `annotated 10 / biting 10`, every arm `RED (identity ok)` including arm 4, restore exit 0, `No defects in the narrowed scope.`
- Local stack (`scripts/local-stack/run.sh up`, replayed 20261221120000): `node scripts/local-stack/sql-corpus-report.mjs` over the whole corpus: `files=138 pass=131 fail=0 whole-file-skip=0 lane-only=7`. The file and the six migration-touching gates (cleanup_orphaned_api_keys_sweep, key_lifecycle_tombstone, key_lifecycle_recompute, api_key_delete_atomicity, api_keys_account_identity, api_keys_exchange_not_user_writable) all PASS. Stack torn down, zero surviving containers.
- Censuses: no arm added or moved, so `ARMS_FLOOR` (1378), `FILES_FLOOR`, the ci.yml floors and the gate-family-meta entries are unchanged. Seen RED first: `mutation-annotation-parser.test.ts` `stepsSeen` and `needles.length` read `expected 1441 to be 1442` (the arm 4 twin is no longer an `edit` file step). Both moved 1442 -> 1441 with dated CURRENCY notes. `mutation-runner-floors`, `gate-family-meta`, `drift-check-scripts`, `lint-sql-gates`, `self-referential-oracle` and the other gate suites green; `lint-sql-gates`, `lint-app-guc`, `lint-migration-role-switch` and `run.mjs --parse-only` clean.

**Not run.** The full mutation corpus (1378 arms) and CI's `sql-tests` step itself (the corpus report does not reproduce its sentinel, roster and NOTICE-channel accounting; this file carries none of those).

## Ship record (PR1)

- PR #1563, branch `ship/294-pr1-key-lifecycle`, head `ab227c09796e7861ad8e58fd29c8fd8bc7c18789`, v0.133.162.12, built from origin/main `67a89f9d1` plus the non-planning diff of the phase branch (tree-equal outside CHANGELOG/VERSION/package.json; 0 `.planning` paths).
- CI at that head (2026-12-21): 6 workflow runs; PR checks 31 pass, 2 fail. The two reds are `test-db-drift` (VAC-08 body half: TEST's `sanitize_user/1` differs from the committed snapshot by 1 line because this PR changes it and TEST receives the migration only on merge; the ledger half exempts `20261221120000` above the frontier) and the `frontend` aggregator, which fails only on that row. Same by-construction state as #1451.
- First CI run (head `610669d26`) also found `test_api_keys_insert_not_client_writable.sql` red on the local-stack lane (fixed, commit `2ee345a09`) and a VERSION trailing newline that broke `baseline-redump --self-test` (fixed in the rebuilt ship commit).
- Not merged. Open for the coordinator: the merge call with VAC-08 red, the P-12 founder confirmation, and PR2 re-planning (plans 09 and 11) after the PROD apply.
