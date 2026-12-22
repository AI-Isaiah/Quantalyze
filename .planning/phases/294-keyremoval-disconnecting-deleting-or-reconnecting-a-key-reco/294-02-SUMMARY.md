---
phase: 294-keyremoval
plan: 02
subsystem: database
tags: [postgres, supabase, plpgsql, security-definer, tombstone, gdpr, sql-gate, mutation-runner]

requires:
  - phase: 294-keyremoval
    provides: "plan 01: public._enqueue_lifecycle_recompute and the one migration file this plan appends to"
provides:
  - "api_keys.deleted_at, api_key_encrypted nullable, CHECKs api_keys_credential_required_unless_deleted / api_keys_tombstone_is_departed / api_keys_tombstone_has_no_credentials, GRANT SELECT (deleted_at) to authenticated"
  - "public._tombstone_api_key(uuid, text DEFAULT NULL) RETURNS boolean: the one writer of a tombstone, private (no API role holds EXECUTE)"
  - "public.delete_allocator_api_key(uuid, boolean DEFAULT false, text DEFAULT NULL) RETURNS integer re-created as the tombstone: keeps the row and all history, wipes the five credential columns, enqueues the allocator compose, returns 0"
  - "supabase/tests/test_key_lifecycle_tombstone.sql: the KEY-02 gate, 29 arms, every one with a biting RED-UNDER twin"
  - "the measured RED-UNDER-SETUP list for any gate that needs the history tables and the real sanitize_user (plans 03 to 05 can reuse it)"
affects: [294-03, 294-04, 294-05, 294-06, 294-07, 294-08]

actuals:
  tokens: 16700
  tasks: 3
  commits: 3
plan_head_before: e3d3336501472929a4cf16aa4d5cdaffaec05060
plan_head_after: 887d6d10f1cb29564e54453411e031d611b9d544
commits: 3

tech-stack:
  added: []
  patterns:
    - "tombstone = one UPDATE through a private SECURITY DEFINER writer guarded by deleted_at IS NULL; three CHECKs back every other writer"
    - "DROP + CREATE (never CREATE OR REPLACE) for the new defaulted trailing parameter, ACL pair re-issued"
    - "twin anchors written into the migration as comment lines (DELETE-LOCK, DELETE-INCLUDE-CHECK, DELETE-ALREADY-TOMBSTONE, DELETE-ENQUEUE, DELETE-RETURN, TOMBSTONE-UPDATE) so later appends cannot add a second occurrence"

key-files:
  created:
    - supabase/tests/test_key_lifecycle_tombstone.sql
    - .planning/phases/294-keyremoval-disconnecting-deleting-or-reconnecting-a-key-reco/deferred-items.md
  modified:
    - supabase/migrations/20261221120000_key_lifecycle_tombstone.sql

key-decisions:
  - "The delete validates p_history_inclusion BEFORE the already-a-tombstone return (as disconnect does), so a bad value always surfaces; the plan listed the early return first. No arm depends on the order."
  - "The delete's validation condition is written on two lines so plan 01's KR-INCLUDE-BOGUS find (one line, occurrences 1) stays unique in the whole file; verified by re-running plan 01's gate through the runner (26/26)."
  - "KD-ERASURE-SANITIZE seeds no allocator_holdings row because sanitize_user itself raises 23503 for any user with holdings at HEAD (D-02-1 in deferred-items.md). Recorded, not worked around."

patterns-established:
  - "A neuter is used only where a broader twin would otherwise name an earlier arm: KD-HISTORY-KEPT neuters KD-TOMBSTONE-SHAPE, KD-ERASURE-AUTH neuters KD-ERASURE-SANITIZE. Everything else was cured by arm order."

requirements-completed: ["KEY-02", "KEY-01"]

coverage:
  - id: D1
    description: "A delete leaves the api_keys row with deleted_at and the departure stamped, all five credential columns NULL, identity columns and kek_version unchanged, called with the shipped UI's call shape; returns 0"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-TOMBSTONE-SHAPE (pg-lane runner RED/GREEN and local-stack psql)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A delete erases no history: key-mode daily returns, nav marks, flow prices, clock readings, allocator holdings and the allocator's equity_curve and key_inputs rows all survive, including when the deleted key was the last one"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-HISTORY-KEPT,KD-NO-LAST-KEY-WIPE"
        status: pass
    human_judgment: false
  - id: D3
    description: "A delete enqueues the caller's derive_allocator_equity in the same transaction; a repeated delete of a tombstone changes and enqueues nothing; the history choice rides the delete; only the owner may delete (42501, also for no caller)"
    requirement: "KEY-01"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-ENQUEUE,KD-IDEMPOTENT,KD-INCLUDE-ARG,KD-OWNER"
        status: pass
    human_judgment: false
  - id: D4
    description: "Three CHECKs hold both directions (a live row has a credential, a tombstone is departed, a tombstone holds no credential); delete is one SECURITY DEFINER overload with the shipped parameter names and the right ACL; the private writer is closed to every API role; authenticated reads deleted_at"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-CHECK-*,FN-*-DELETE,ACL-DELETE-*,ACL-TOMBSTONE-*,COL-DELETED-AT"
        status: pass
    human_judgment: false
  - id: D5
    description: "Account erasure stays a true delete: DELETE FROM auth.users removes a tombstone together with its holdings, history, marks and derived series; sanitize_user removes a tombstone with its history, marks, prices and readings. The sanitize path with an allocator_holdings row is NOT covered because sanitize_user raises 23503 for it at HEAD, live key or tombstone"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-ERASURE-AUTH,KD-ERASURE-SANITIZE"
        status: pass
    human_judgment: true
    rationale: "The plan's truth names sanitize_user removing a tombstone WITH its holdings. That is unmet and is a pre-existing sanitize_user defect (deferred-items.md D-02-1). A human decides whether to fix sanitize_user in this phase."
  - id: D6
    description: "A tombstone keeps the include switch (set_departed_key_history_inclusion), is a no-op for disconnect, and frees the venue-account slot for a new key"
    requirement: "KEY-02"
    verification:
      - kind: integration
        ref: "supabase/tests/test_key_lifecycle_tombstone.sql#KD-SET-DEPARTED,KD-DISCONNECT-NOOP,KD-SLOT-FREED"
        status: pass
    human_judgment: false

duration: 3h
completed: 2026-12-20
status: complete
---

# Phase 294 Plan 02: tombstone delete Summary

**A delete now keeps the api_keys row and all of the key's history, wipes the five credential columns, enqueues the allocator compose in the same transaction, and is backed by three CHECKs; proven by a 29-arm gate (29/29 biting on the pg-lane runner, green on the local Supabase stack). One plan truth is NOT met: `sanitize_user` cannot erase a user who has any holdings row, with or without a tombstone, and that is flagged for a decision (see Deviations).**

## Performance

- **Duration:** about 3 h wall clock (the machine was loaded by other agents; the runner took 4 to 20 s per arm lane against 3 s in plan 01)
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files:** 1 modified (migration), 1 created (gate), 1 created (deferred-items.md)

## Accomplishments

- **STEP 3 schema** (migration, appended above the verify block): `ALTER TABLE ... ADD COLUMN deleted_at timestamptz`, `ALTER COLUMN api_key_encrypted DROP NOT NULL`, the three named CHECKs as plain `ADD CONSTRAINT` (no NOT VALID), `COMMENT ON COLUMN`, `GRANT SELECT (deleted_at) ... TO authenticated` with the DEPLOY ORDER paragraph of `20261125132334` (the app column list moves in PR2 after the PROD apply; nothing in PR1 reads the column).
- **STEP 4** `public._tombstone_api_key(p_api_key_id, p_history_inclusion)`: private (`REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role`, no grant), one UPDATE guarded by `deleted_at IS NULL`, reads no `auth.uid()`, enqueues nothing, leaves `sync_status` and `account_shared_with_api_key_id` alone.
- **STEP 5** `public.delete_allocator_api_key(uuid, boolean, text)`: bare `DROP FUNCTION (uuid, boolean)` then `CREATE`, re-based on `20261104120000` (advisory lock, `lock_timeout`, search_path, ownership 42501 and message, ACL pair copied; the holdings cascade and last-key wipe NOT copied). New body: lock the caller's row (`FOR UPDATE`, waiting, scoped to `auth.uid()`; no row, a stranger, or no caller gets the same 42501), validate the history choice (22023), return 0 for an existing tombstone, a marked `PLAN-03-LINK-REFUSAL` placeholder for plan 03, `_tombstone_api_key`, `_enqueue_lifecycle_recompute('derive_allocator_equity', v_uid)`, `RETURN 0`.
- **Verify block**: catalogue-only checks inserted in a nested block above plan 01's NOTICE (column, nullability, the three constraints, the grant, one delete overload and its ACL, the writer's closed ACL). Plan 01's lines are untouched.
- **The gate**: 29 arms, no `SET ROLE` anywhere, callers impersonated by `request.jwt.claims`.

## Task Commits

1. **Task 1 (tracer): a delete leaves a credential-free tombstone that keeps its row** - `36d572ff0` (feat)
2. **Task 2: catalogue, ACL, column-grant and CHECK arms** - `06beb2375` (test)
3. **Task 3: behaviour arms** - `887d6d10f` (test)

**Plan metadata:** the commit that adds this SUMMARY and `deferred-items.md` (docs).

## The measured RED-UNDER-SETUP list (reusable)

Not plan 01's list. The gate needs the history tables, `sanitize_user` and `20260602183000` (so the bare `DROP FUNCTION (uuid, boolean)` has something to drop). MEASURED by building the union and applying it on the lane (every file applied, exit 0): the `test_compute_job_attempt_failures.sql` list (which carries the real `sanitize_user` chain) merged with plan 01's list, with each migration the union lacked inserted at its chronological position and the fixtures left where their source list had them. Additions over plan 01's list, with the reason:

| Added | Why |
|---|---|
| `fixtures/12-fixture-profiles-is-admin.sql` (before `20260522111839`) | policies of `csv_daily_returns` |
| `20260522111839_csv_daily_returns.sql`, `20260624120000_csv_daily_returns_per_key_axis.sql` | per-key daily returns |
| `20261029120000_api_key_nav_marks.sql`, `20261101120000_api_key_flow_prices.sql`, `20261117120000_mt5_server_clock_readings.sql` | marks, prices, clock readings (plan 02 named the first two and the clock migration) |
| `20260827120000`, `20260827130000`, `20261124120000`, `20261124120100`, `20261124120700`, `20261201150000` and the compute_jobs-family migrations and fixtures `test_compute_job_attempt_failures.sql` carries | the real `sanitize_user` and what its body names (`compute_job_attempt_failures`, `strategy_shares`, `log_audit_event_service` stand-in) |
| `fixtures/41-fixture-api-keys-user-id-fk.sql` (just before this migration) | the `auth.users -> profiles -> api_keys` cascade the erasure arm needs; applied after the migrations that seed keys, as its header requires |

The plan's sample list (`20260624120000`, `20261029120000`, `20261101120000`, clock, `20260420073003`, `20260717233529`) was a floor: `20260420073003` and `20260717233529` were already in plan 01's list.

## PROOF-01 (V-2): runner output

The runner mutates a scratch COPY of the corpus per arm (the repo file is never edited, so there is nothing to restore by hand; `git status` is clean of migration changes), requires the named arm to be the FIRST `TEST FAILED`, then re-runs the pristine copy. Command (narrowed diagnostic run, exits 2 when clean by design):

```
node scripts/mutation-runner/run.mjs --file supabase/tests/test_key_lifecycle_tombstone.sql
```

Verbatim, final bytes (`887d6d10f`):

```
scope: DIAGNOSTIC supabase/tests/test_key_lifecycle_tombstone.sql
  baseline  supabase/tests/test_key_lifecycle_tombstone.sql — exit 0 (9.2s)
  arm FN-ONE-DELETE            exit   3  RED (identity ok)  (12.4s)
  arm FN-ARGS-DELETE           exit   3  RED (identity ok)  (11.0s)
  arm FN-SECDEF-DELETE         exit   3  RED (identity ok)  (9.1s)
  arm FN-PATH-DELETE           exit   3  RED (identity ok)  (8.8s)
  arm FN-LOCKTIMEOUT-DELETE    exit   3  RED (identity ok)  (7.9s)
  arm ACL-DELETE-PUBLIC        exit   3  RED (identity ok)  (7.9s)
  arm ACL-DELETE-ANON          exit   3  RED (identity ok)  (9.0s)
  arm ACL-DELETE-AUTH          exit   3  RED (identity ok)  (8.6s)
  arm ACL-DELETE-SVC           exit   3  RED (identity ok)  (8.6s)
  arm ACL-TOMBSTONE-PUBLIC     exit   3  RED (identity ok)  (8.3s)
  arm ACL-TOMBSTONE-ANON       exit   3  RED (identity ok)  (9.3s)
  arm ACL-TOMBSTONE-AUTH       exit   3  RED (identity ok)  (5.0s)
  arm ACL-TOMBSTONE-SVC        exit   3  RED (identity ok)  (4.9s)
  arm COL-DELETED-AT           exit   3  RED (identity ok)  (4.3s)
  arm KD-TOMBSTONE-SHAPE       exit   3  RED (identity ok)  (4.7s)
  arm KD-HISTORY-KEPT          exit   3  RED (identity ok)  (4.2s)
  arm KD-NO-LAST-KEY-WIPE      exit   3  RED (identity ok)  (4.0s)
  arm KD-ENQUEUE               exit   3  RED (identity ok)  (4.4s)
  arm KD-IDEMPOTENT            exit   3  RED (identity ok)  (5.4s)
  arm KD-SET-DEPARTED          exit   3  RED (identity ok)  (5.4s)
  arm KD-INCLUDE-ARG           exit   3  RED (identity ok)  (5.1s)
  arm KD-OWNER                 exit   3  RED (identity ok)  (4.2s)
  arm KD-DISCONNECT-NOOP       exit   3  RED (identity ok)  (5.6s)
  arm KD-CHECK-CRED-REQUIRED   exit   3  RED (identity ok)  (4.9s)
  arm KD-CHECK-DEPARTED        exit   3  RED (identity ok)  (7.9s)
  arm KD-CHECK-NO-CRED         exit   3  RED (identity ok)  (11.3s)
  arm KD-ERASURE-SANITIZE      exit   3  RED (identity ok)  (11.2s)
  arm KD-ERASURE-AUTH          exit   3  RED (identity ok)  (12.6s)
  arm KD-SLOT-FREED            exit   3  RED (identity ok)  (10.7s)
  restore   supabase/tests/test_key_lifecycle_tombstone.sql — exit 0 (8.3s)
arms: 29/29/0   (executed/annotated/waived)
biting: 29   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 29   (arm lanes actually spawned — tallied inside runLane, independent of the 29 the verdict loop counted; plus 1 baseline / 1 restore leg(s))
No defects in the narrowed scope.
```

`baseline exit 0` and `restore exit 0` are the pristine GREEN legs either side of the 29 RED legs. The tracer run (Task 1) printed `arms: 2/2/0`, `biting: 2`, `lane-invocations: 2`; Task 2 printed `18/18/0`, `biting: 18`.

### Twin per arm (kind, measured `occurrences`; each `edit` `find` counted with `str.count` on the final migration = 1)

| Arm | Twin |
|---|---|
| FN-ONE-DELETE | `sql`: create the old `(uuid, boolean)` overload |
| FN-ARGS-DELETE | `sql` x2: drop the 3-arg function, create it with the first two parameter NAMES swapped (types kept, so FN-ONE-DELETE stays green) |
| FN-SECDEF-DELETE / FN-PATH-DELETE / FN-LOCKTIMEOUT-DELETE | `sql`: `ALTER FUNCTION ... SECURITY INVOKER` / `RESET search_path` / `RESET lock_timeout` |
| ACL-DELETE-PUBLIC, -ANON, -AUTH, -SVC | `sql`: `GRANT ... TO PUBLIC` / `TO anon`, `REVOKE ... FROM authenticated` / `FROM service_role` |
| ACL-TOMBSTONE-PUBLIC, -ANON, -AUTH, -SVC | `sql`: `GRANT EXECUTE` on the writer to PUBLIC / anon / authenticated / service_role |
| COL-DELETED-AT | `sql`: `REVOKE SELECT (deleted_at) ... FROM authenticated` |
| KD-TOMBSTONE-SHAPE | `edit` (1): remove the `nonce = NULL,` line of the tombstone UPDATE; the CHECK then refuses the UPDATE and the arm names the 23514 |
| KD-HISTORY-KEPT | `edit` (1): the tombstone UPDATE becomes a DELETE of the row; **neuter KD-TOMBSTONE-SHAPE** (it would name the vanished row first) |
| KD-NO-LAST-KEY-WIPE | `edit` (1): before `RETURN 0`, delete the caller's derived rows when no live key is left |
| KD-ENQUEUE | `edit` (1): remove the delete body's enqueue `PERFORM` (the find carries the `DELETE-ENQUEUE` comment, unique in the file) |
| KD-IDEMPOTENT | `edit` (1): remove the already-a-tombstone early return |
| KD-SET-DEPARTED | `sql`: CHECK forbidding `history_inclusion = 'include'` on a row with `deleted_at` |
| KD-INCLUDE-ARG | `edit` (1): the delete's validation `IF` becomes `IF FALSE` |
| KD-OWNER | `edit` (1): drop `AND user_id = v_uid` from the delete's row lookup |
| KD-DISCONNECT-NOOP | `edit` (1): disconnect's already-departed `IF v_already_disc IS NOT NULL` becomes `IF FALSE` |
| KD-CHECK-CRED-REQUIRED / -DEPARTED / -NO-CRED | `sql`: `DROP CONSTRAINT` of the matching CHECK |
| KD-ERASURE-SANITIZE | `sql` x2: a BEFORE DELETE trigger on `api_keys` that skips rows with `deleted_at` set |
| KD-ERASURE-AUTH | the same two `sql` steps; **neuter KD-ERASURE-SANITIZE** (the shared twin would name it first) |
| KD-SLOT-FREED | `sql` x2: replace `api_keys_user_exchange_venue_account_uniq` with one that omits `disconnected_at IS NULL` |

Two neuters, both named above, both because a broader twin shares a code path with an earlier arm. Every other pre-emption was cured by arm order (catalogue arms first, KD-SET-DEPARTED before KD-INCLUDE-ARG, the CHECK arms after the behaviour arms).

## Regression loop (Task 3, last verify): every gate file whose `RED-UNDER-SETUP` applies this migration

```
clean: supabase/tests/test_key_lifecycle_recompute.sql: arms: 26/26/0 ... biting: 26
clean: supabase/tests/test_key_lifecycle_tombstone.sql: arms: 29/29/0 ... biting: 29
gate files re-run: 2
```

Plan 01's twins still bite after this plan's append: nothing this plan wrote repeated one of plan 01's `find` strings.

## Local stack

`bash scripts/local-stack/run.sh up` replayed the migration (`replayed 20261221120000_key_lifecycle_tombstone.sql (ledger row written)`), then, `psql -X -v ON_ERROR_STOP=1 -f`:

```
supabase/tests/test_key_lifecycle_tombstone.sql: exit 0: ALL 29 ARMS EXECUTED (FN-ONE-DELETE, ... KD-SLOT-FREED)
supabase/tests/test_key_lifecycle_recompute.sql: exit 0: ALL 26 ARMS EXECUTED
```

At Task 1 both gates passed (2 and 26 arms); at Task 2 this gate passed with 18 arms (the migration did not change after Task 1). Teardown: `down`, then `--assert-teardown` printed `SELF-TEST: surviving quantalyze containers -> 0`. Nothing ran against PROD or shared TEST; `supabase db push`, `db reset --linked`, `--project-ref` and `--db-url` were never used.

### MEASURED erasure result on both paths (RESEARCH Q6 asked for a measurement)

| Path | Subject | Result |
|---|---|---|
| `DELETE FROM auth.users` | tombstone with holdings, daily returns, marks, prices, clock readings, equity_curve and key_inputs | **removes all of it** (pg-lane and local stack); control user untouched |
| `sanitize_user` | tombstone with daily returns, marks, prices, clock readings (NO holdings) | **removes the tombstone and all of it**; control untouched |
| `sanitize_user` | a LIVE key (and so a tombstone) that has an `allocator_holdings` row | **raises 23503, nothing erased**, pre-existing, see Deviations |
| `sanitize_user` | the user's `allocator_equity_derived` rows | **left in place** (only the `auth.users` cascade removes them), pre-existing |

Lint, at the final bytes: `lint-migration-data-dependence: ... 83 refusal(s), 83 allowlisted, 0 NEW.`, `lint-migration-role-switch: ... 0 refusal(s).`, `lint-sql-gates: scanned 138 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).` Acceptance greps: `DELETE FROM (api_keys|allocator_holdings|allocator_equity_derived)` outside whole-line comments in the migration = 0; `SET [LOCAL] ROLE` in the gate = 0; `TEST FAILED (KD-CHECK-` = 3 (needs 3); `TEST FAILED (KD-ERASURE-` = 2 (needs 2).

## Decisions Made

- The three arms the plan pinned to twin shapes that would pre-empt earlier arms were adjusted, each named under Deviations.
- `KD-IDEMPOTENT` marks the first compose done before the second delete and asserts no new in-flight row. The plan wording ("exactly one in-flight compose") would pass vacuously, because the enqueue dedup folds a second enqueue into the pending row and hides it.

## Deviations from Plan

### Flagged for a decision (not auto-fixed)

**1. [Rule 4 - out-of-scope pre-existing defect] `sanitize_user` cannot erase a user who has a holdings row**
- **Found during:** Task 3 (before designing the erasure arms; measured on the lane, then on the local stack)
- **Issue:** the plan's truth "sanitize_user ... remove[s] a tombstone with its holdings, history and marks" cannot hold. At this commit `sanitize_user` raises 23503 (`allocator_holdings_api_key_id_fkey`, ON DELETE RESTRICT) for any user whose key has an `allocator_holdings` row. It does so for a LIVE key too, so this is not caused by the tombstone and was there before this plan. `DELETE FROM auth.users` is unaffected.
- **What was done:** nothing in `sanitize_user` (a GDPR function outside this plan's files, needing a VAC-04 ack and a schema/functions regeneration). `KD-ERASURE-SANITIZE` seeds history, marks, prices and readings but no holdings row and says why in its header; `KD-ERASURE-AUTH` seeds holdings. Logged in `deferred-items.md` D-02-1 with the one-line fix (`DELETE FROM allocator_holdings WHERE allocator_id = p_user_id` ahead of the api_keys delete, in this migration re-based on `20261201150000`, or its own phase).
- **Decision needed:** fix `sanitize_user` in PR1, or book it. Until then PROD erasure of an allocator with holdings fails at `sanitize_user`.

**2. [Observation] `sanitize_user` leaves `allocator_equity_derived` rows** (D-02-2). After this plan a tombstone keeps the derived curve by design (P-10), so the curve now outlives both a key delete and `sanitize_user`; only the `auth.users` delete removes it. Founder GDPR call; not asserted either way.

### Plan-vs-execution adjustments

- **Validation before the idempotent return** in the delete (the plan listed the early return first). Same order as disconnect; no arm depends on it.
- **Two-line validation condition** in the delete so plan 01's `KR-INCLUDE-BOGUS` find stays unique (re-measured by running plan 01's gate through the runner after the append, and again in the final loop).
- **FN-ARGS-DELETE twin swaps the parameter NAMES, keeping the types**: swapping the types would have turned FN-ONE-DELETE red first.
- **KD-SET-DEPARTED twin forbids only `history_inclusion = 'include'` on a tombstone** (the plan said any non-NULL value), and the arm runs before KD-INCLUDE-ARG, because the seeded identity (`exclude`) would otherwise have turned KD-TOMBSTONE-SHAPE red first.
- **Arm order differs from the plan's task order**: the catalogue and ACL arms sit before KD-TOMBSTONE-SHAPE, the behaviour arms between it and the CHECK arms, the erasure and slot arms last. The FN-ARGS-DELETE twin replaces the function and would otherwise redden KD-TOMBSTONE-SHAPE first.
- **Plan 01's "STEP 3: self-verify" header was left as it is**, so the file now has two sections labelled STEP 3 (the schema, then the verify block at the end). The locked contract forbids rewriting plan 01's lines; whoever lands the last plan can relabel.
- **No census edits** (plan 08 owns them): `FILES_FLOOR`, `ARMS_FLOOR` and the `ci.yml` anti-skip row for this file (29 arms) and for plan 01's are still to be raised from ONE full `node scripts/mutation-runner/run.mjs`. The three `mutation-runner-floors` assertions that are RED since plan 01 stay RED; one more annotated file with 29 arms moves the figures plan 08 must take.

**Total deviations:** 1 flagged for a decision, 1 observation, 6 named adjustments. **Impact:** the contract of plan 02 is met except the sanitize-with-holdings half of one truth, which is blocked by a pre-existing defect.

## Issues Encountered

- The Supabase MCP and the stale `origin/main` ledger were not needed: no stamp change (highest stamp on any ref is still `20261220150000`; `git merge origin/main` brought in only planning files).
- The runner is slow while other agents load the machine (4 to 20 s per arm lane); long runs were backgrounded.

## Known limits (recorded, not fixed)

- Two-backend interleavings (a worker claiming the pending compose between the helper's lock and the commit; the row-lock wait of the delete itself) are REASONED, NOT MEASURED, as in plan 01.
- The strategy-link refusal is plan 03's (`PLAN-03-LINK-REFUSAL` marks the spot); reconnect's refusal of a tombstone is plan 04's.
- Interim, as the plan records: `test_api_key_delete_atomicity.sql`, arm 6 of `test_api_key_flow_prices.sql` and `test_api_key_nav_marks.sql`, `test_mt5_server_clock_readings.sql` and the live-DB `delete-allocator-api-key-rpc.test.ts` assert the old hard delete and go red until plan 06 re-bases them. NOT run here.
- Plan 08 still owes: a `prod-body-ack` pragma for the re-created delete (VAC-04), regenerated `supabase/schema/functions/*.sql`, the `NAME_SET_RATCHET` row, the census floors, and `migration-reviewer` / `rls-policy-auditor` clean before the merge. P-12: this plan moves no MT5 figure by rule.

## Threat Flags

None new. The register's four mitigations are gated: T-294-05 (credential residue: KD-TOMBSTONE-SHAPE, KD-CHECK-NO-CRED), T-294-06 (revive or re-credential: KD-CHECK-DEPARTED, KD-CHECK-NO-CRED), T-294-07 (erasure: KD-ERASURE-AUTH proven with holdings, KD-ERASURE-SANITIZE proven without; see Deviations 1), T-294-08 (reachability: ACL-DELETE-*, ACL-TOMBSTONE-*).

## Known Stubs

None.

## Next Phase Readiness

Ready for 294-03 (strategy-link refusal): its insertion point is the `PLAN-03-LINK-REFUSAL` comment in `delete_allocator_api_key`, after the row lock and before `_tombstone_api_key`. Twin anchors plans 03 to 05 must not repeat: `DELETE-LOCK`, `DELETE-INCLUDE-CHECK`, `DELETE-ALREADY-TOMBSTONE`, `DELETE-ENQUEUE`, `DELETE-RETURN`, `TOMBSTONE-UPDATE`, plus plan 01's `DISCONNECT-UPDATE` and `DISCONNECT-ENQUEUE`. Plan 05 re-states the migration acceptance grep `DELETE FROM api_keys|allocator_holdings|allocator_equity_derived` = 0 and moves it when its sweep keeps its own delete.

## Self-Check: PASSED

- FOUND: `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql`, `supabase/tests/test_key_lifecycle_tombstone.sql`, `deferred-items.md`
- FOUND commits: `36d572ff0`, `06beb2375`, `887d6d10f` (all ancestors of HEAD)
- `git rev-list --count e3d3336501472929a4cf16aa4d5cdaffaec05060..HEAD` = 3 before the SUMMARY commit
- STATE.md and ROADMAP.md untouched (orchestrator-owned); no CHANGELOG, VERSION or package.json change; no attribution trailer in any commit
