# Phase 294: KEYREMOVAL - Research

**Researched:** 2026-12-20
**Domain:** Postgres lifecycle RPCs (SECURITY DEFINER), `api_keys` tombstone schema, compute-job queue enqueue, Python allocator compose worker, Next.js server readers, SQL gate corpus (local-stack lane and pg-lane mutation runner)
**Confidence:** HIGH on code facts (every one read at HEAD `85c903cb1`, base `origin/main` `78b99a19d` has no newer migration); MEDIUM on two-backend races (reasoned, not measured, as the repo's own convention words it)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
(Copied from `294-CONTEXT.md` `## Implementation Decisions`; the "Binding decisions" block is quoted by CONTEXT from its sources.)

- P-10 (REQUIREMENTS.md): "A delete removes the credentials and keeps the key's history (a tombstone). The 2026-09-25 default stays: an unknown-identity key's history is excluded, and the delete dialog says so and offers the existing include switch. Deleting a key still linked to a strategy is refused with a message naming the strategy; disconnect stays available."
- FQ-10 (288-CONTEXT.md, founder 2026-12-20): "Every role (Recommended)": the refused delete of a strategy-linked key applies to every role, manager-only included.
- FQ-15 (288-CONTEXT.md, founder 2026-12-20): "Use the new labels (Recommended)": the removal dialog's buttons are `Keep key`, `Disconnect key` and `Retry check`, and the key row's own button on Profile → Exchanges becomes `Disconnect key` too.
- ROADMAP 294 goal: "The recompute is enqueued inside the lifecycle RPCs, never by a trigger, because the worker also writes `api_keys`." Every `CREATE OR REPLACE` is re-based on the newest definition across all migrations.
- V-3: every migration review happens before the merge; an applied migration is never edited; no new data-reading `DO`-block guard; a refused `apply-test` is answered by reverting the merge.
- P-12: no change that moves any MT5 figure merges until 155.2 passes. This phase changes no valuation, conversion or annualisation rule; it changes what a user's own removal does to their book. The planner states in each plan whether it moves an MT5 figure.
- PROOF-01 / V-2: every gate goes RED on pre-fix code or a neutered copy with its named arm, is restored from a byte backup (`cp`, `cmp`) and goes GREEN; a new SQL gate arm carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
- **Recompute on a lifecycle change (KEY-01).** Disconnect and delete enqueue `derive_allocator_equity` for the caller (allocator-scoped). Reconnect enqueues `derive_broker_dailies` for the key (`p_api_key_id`), whose epilogue enqueues the compose; the researcher confirms that epilogue at HEAD, and if it does not hold, reconnect also enqueues the compose. Reversibility: costly.
- The enqueue runs inside the RPC, in the same transaction, after the state change, as definer (`enqueue_compute_job` is granted to `service_role` only). No trigger on `api_keys`.
- A lifecycle action is NEVER refused because a compose is running (no 55006 for disconnect, delete or reconnect). The RPC folds into an in-flight job through the dedup, and promotes a `failed_retry` compose to `pending` the way `set_departed_key_history_inclusion` does. A queue race the RPC cannot resolve (the `serialization_failure` arm) is retried once inside the RPC, then raises a named error and rolls the whole action back.
- The race with a compose ALREADY RUNNING is closed in the worker: `run_derive_allocator_equity_job`'s step-5a marker re-read (`_markers_rechecked`) gains the lifecycle columns (`disconnected_at`, the new `deleted_at`, `is_active`, `history_inclusion`, and the departed-relevant `sync_status` transitions only: `revoked`, `sign_in_failed`, `error`). Ships in the app-backend PR.
- **The tombstone (KEY-02).** `delete_allocator_api_key(p_api_key_id, p_cascade_holdings)` keeps its signature and becomes, under the existing advisory lock and ownership check: refuse if strategy-linked; `UPDATE api_keys SET deleted_at = now(), disconnected_at = COALESCE(disconnected_at, now()), is_active = false`, every credential column set NULL; enqueue the compose. It deletes NOTHING (no holdings rows, no `allocator_equity_derived` last-key wipe; `p_cascade_holdings` accepted and ignored). Reversibility: one-way.
- Schema: `api_keys.deleted_at timestamptz NULL`; `api_key_encrypted` drops `NOT NULL` and gains `CHECK (api_key_encrypted IS NOT NULL OR deleted_at IS NOT NULL)`; a tombstone is also pinned as departed (`deleted_at IS NULL OR (disconnected_at IS NOT NULL AND is_active = false)`). Reversibility: one-way.
- Identity columns (`venue_account_id`, `venue_server`, `attested_venue`, `account_shared_with_api_key_id`, `account_share_kind`, `history_inclusion`, `label`, `exchange`) are KEPT.
- `reconnect_allocator_api_key` refuses a tombstone with a named `KEY_DELETED` error. `disconnect_allocator_api_key` on a tombstone returns false as for any departed key. `set_departed_key_history_inclusion` keeps working on a tombstone.
- Any writer that could un-tombstone or re-credential a row is checked by the researcher; where one could write credentials onto a tombstone, the CHECK or the RPC refuses it.
- Account deletion and the `quantalyze.sanitize_in_progress='on'` path stay a TRUE delete; a SQL gate proves it.
- **Strategy-linked refusal (KEY-03).** The link predicate is the one `/api/keys/feeds` and `src/lib/key-feeds.ts` use: `strategies.api_key_id = key` OR a `strategy_keys` row for the key; written once in SQL and named; TS reader and SQL refusal pinned to agree. Applies to every caller (FQ-10). Raises a named error with `ERRCODE '23503'`; carries no strategy name. Race-safe: the RPC locks the key row before reading the links, and linking a tombstoned key is refused at the link writers (existing `strategies` / `strategy_keys` triggers gain a tombstone check).
- `delete_api_key_if_unreferenced` is NOT the user's book delete. The researcher measures whether any of its callers can hard-delete a key in an allocator book or with history; if one can, the plan routes it through the tombstone or refuses it, and records which.
- **Include switch with a removal (P-10, S8.2).** `disconnect_allocator_api_key` and `delete_allocator_api_key` take an optional history-inclusion argument (NULL = leave the default rule), applied in the SAME transaction. The two-call order is rejected. Adding the argument means DROP + CREATE with the grants re-pinned, or a new overload; the planner picks one and pins the grants either way.
- **Pending-recompute note's data (S8.4).** Per change: the key, the action, the change time, the state of the recompute (pending or failed), and `computed_at`. Disconnect and delete are dated by `disconnected_at` and `deleted_at`; reconnect gets one new stamp `api_keys.reconnected_at timestamptz NULL` unless the researcher finds a reader that needs more. The job state is read server-side (service client or an owner-scoped SECDEF read; any SECDEF read lands in the migration PR with standard hardening). `{schedule time}` comes from one constant pinned against the `derive-allocator-key-dailies` cron schedule by a test.
- Delivery: THREE PRs in order: migration PR alone and first, then app-backend PR (after the PROD apply), then UI PR (built to the approved 288 UI-SPEC S8). SQL gates in new `supabase/tests/*.sql` file(s) with `RED-UNDER` twins and the migration in `RED-UNDER-SETUP`, run on the local-stack lane. Errors: `KEY_DELETED` (reconnect of a tombstone), `KEY_LINKED_TO_STRATEGY` (23503), and one named queue-race error; the planner fixes the final spellings in the migration plan.

### Claude's Discretion
- The exact migration file split (one migration or several in the same PR), function bodies, and gate arm layout, within the rules above.
- Whether the app-backend PR also regenerates `supabase/schema/functions/*.sql` or that lands in the migration PR (whichever the repo's CI requires). **Researched: it lands in the migration PR, see Q11.**

### Deferred Ideas (OUT OF SCOPE)
- Add-key derive ordering (ARCHITECTURE §3.1 "Add") — not a KEY-01 event.
- A departed or tombstoned key's holdings rows leaving the current holdings view — Phase 292 (EXPO-04).
- One account behind several keys counted once, tombstones included — Phase 295 (KEY-04, KEY-05).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| KEY-01 | Disconnecting, deleting or reconnecting a key recomputes the book, and the page says when the new figures will appear. | Q2, Q3, Q4, Q10: lifecycle enqueue helper, worker marker extension, S8.4 data and its soundness conflict (C3) |
| KEY-02 | A delete follows P-10: credentials removed, history kept, the dialog stating it, the unknown-identity default kept with the include switch offered. | Q1, Q5, Q6, Q8, Q9: tombstone schema, CHECKs, writers, hard-delete paths, same-transaction include argument |
| KEY-03 | Deleting a key that is still linked to a strategy is refused with a message naming the strategy; disconnect stays available. | Q7: one SQL predicate, row lock, link-writer triggers, direct-REST-DELETE bypass (C7) |
</phase_requirements>

## Summary

The lifecycle RPCs are a clean re-base: each has exactly one overload at HEAD, and the grants are explicit. Disconnect and reconnect carry `REVOKE ALL ... FROM PUBLIC, anon` plus `GRANT EXECUTE ... TO authenticated`; delete carries the same revoke plus `TO authenticated, service_role`. The tombstone is feasible with no FK change because the row stays; none of the 8 `api_keys` triggers fires on the tombstone UPDATE. The recompute enqueue is a copy of `set_departed_key_history_inclusion`'s failed_retry promotion minus its refusals, built as ONE private helper called by all three RPCs. The job claim functions use `FOR UPDATE SKIP LOCKED` over `pending` and `failed_retry`, so locking those rows until commit stops a worker claiming a stale-state job early.

Eight places in CONTEXT, ARCHITECTURE or the UI-SPEC do not survive contact with the code. They are named in "Conflicts with upstream documents" and none is smoothed over. The most consequential: (C1) a change that lands after the worker's step-5a re-read is lost until the nightly, so 5a narrows the race and does not close it; (C2) 5a sits after every refusal exit, so the lifecycle re-read must cover those too; (C3) the founder-approved S8.4 rule "note disappears when `computed_at` is later than the change" is unsound under fold-into-running; (C6) CONTEXT's CHECK still admits credentials on a tombstone; (C7) `authenticated` holds table-level DELETE on `api_keys`, so a direct REST DELETE bypasses both the tombstone and KEY-03; (C8) CONTEXT's caller list for `delete_api_key_if_unreferenced` is stale and two draft sweeps CAN erase a key's book history.

**Primary recommendation:** Ship the migration as ONE file that (a) adds `deleted_at`, `reconnected_at`, three CHECKs and one column GRANT, (b) DROP + CREATEs `disconnect`/`delete` with the optional `p_history_inclusion` argument and re-pinned grants, (c) re-bases `reconnect`, (d) adds one private enqueue helper and one owner-scoped status read, and (e) adds a tombstone check to both link triggers. Regenerate `supabase/schema/functions/*.sql` in the same PR. Re-base the four existing gate files that use `delete_allocator_api_key` as their hard-delete path IN THE SAME COMMIT, or their `RED-UNDER-M` twins go `no-red` and `WAIVED_CEILING = 0` absorbs none.

## Conflicts with upstream documents (named, not averaged)

| # | Upstream says | Code says | Recommended resolution |
|---|---------------|-----------|------------------------|
| C1 | ARCHITECTURE §3.3: "The one gap left is a compose that FINISHED between the RPC's dedup check and its commit. The RPC's enqueue then creates a fresh pending job, which is correct." | `_enqueue_compute_job_internal` returns the existing job id on the optimistic path (`IF v_existing_id IS NOT NULL THEN ... RETURN v_existing_id`) and inserts nothing, for `pending`, `running` and `done_pending_children`. A change that commits after the worker's 5a re-read but before the upsert is folded into a job that will save a stale curve. The unique index forbids a second row. | State the residual window (ms, between 5a and `_upsert_curve`, plus the pre-deploy window). Options in Open Question OQ-1. "Never refuse" is locked, so the window is recorded, not closed by refusing. |
| C2 | ARCHITECTURE §3.3 and CONTEXT place the whole race fix in step 5a. | 5a is at `job_worker.py:22474-22509`. Seven refusal exits (eight `_persist_refusal(...)` call lines: 20765, 20962, 21006, 21071, 22099, 22282, 22456 and 22461, the last two two arms of one branch) sit BEFORE it, and none re-reads `api_keys`. | The lifecycle re-read must run before EVERY persist (refusal and curve). Factor 5a into one local coroutine and call it ahead of each exit. |
| C3 | UI-SPEC S8.4 (founder-approved): "The note disappears when `computed_at` is later than the change's enqueue time." | A stale curve saved after the change, by a job the enqueue folded into, has `computed_at` later than the change and clears the note while the figures omit the change. | Flag to founder (Rule 7). Sound shape: the compose records in its payload the lifecycle watermark it read; the note shows while the change stamp is later than the watermark. See Q10 and OQ-2. |
| C4 | CONTEXT: adding the arg "means DROP + CREATE with the grants re-pinned, or a new overload". | `CREATE OR REPLACE` with a defaulted trailing parameter mints a SECOND function, and every call is then ambiguous. Probed on a throwaway cluster, see Q1. The repo's own `insert_api_key` comment says a second candidate gives PGRST203. | DROP + CREATE only. No overload. |
| C5 | CONTEXT: the delete RPC "keeps its signature". | True for delete's first two arguments, but adding `p_history_inclusion` changes arity from 2 to 3, and the arity is pinned in `pronargs = 2` (gate), the drift gate's name/arity identity, `NAME_SET_RATCHET`, and `database.types.ts`. | Plan the pin moves (Q11). Keep the first two parameter names and order byte-identical so a named-argument call from the shipped UI resolves. |
| C6 | CONTEXT's CHECK `api_key_encrypted IS NOT NULL OR deleted_at IS NOT NULL`. | It only forbids a live row without a key; it still admits credentials ON a tombstone. `persistRotatedSecret` (`rotate-key-secret.ts:104-124`) updates by `id`, `user_id`, `exchange='mt5'` only. The Python seam decrypts the stored ciphertext first, so on a tombstone it fails before the write, which makes this defence in depth, not a live hole. | Add the reverse CHECK (`deleted_at IS NULL OR` all five credential columns NULL) and a `deleted_at` pre-check in the route. |
| C7 | CONTEXT: KEY-03 refusal lives in the RPC. | `authenticated` holds table-level DELETE on `api_keys` (`baseline.sql:20984`), the owner policy is FOR ALL (`baseline.sql:19040`), and `test_api_keys_exchange_not_user_writable.sql` arm 4 pins that the owner CAN delete ("DELETE is a live client path"). A direct REST `DELETE` skips the tombstone, skips the strategy-link refusal (`strategies_api_key_id_fkey ... ON DELETE SET NULL`) and cascades `csv_daily_returns`. | Decision needed, OQ-3. Default recommendation: REVOKE DELETE from `authenticated` and `anon`, with that arm and its twin re-based. No browser code deletes (grep in Q6). |
| C8 | CONTEXT: callers of `delete_api_key_if_unreferenced` are "wizard drafts, rotate-secret, draft cleanup cron". | Only `src/app/api/strategies/draft/[id]/route.ts:247` calls it. rotate-secret does not. The cron calls `cleanup_abandoned_wizard_drafts()`, a different function with its own `DELETE FROM api_keys`. Neither checks `csv_daily_returns`, `api_key_nav_marks`, `key_inputs`, nor (the RPC) `strategy_keys`. | Both CAN erase a key's book history. See Q6 and OQ-4. |

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Tombstone state change, credential wipe, link refusal | Database (SECDEF RPC + CHECKs + link triggers) | — | One transaction must hold the state change and the enqueue (KEY-01); CHECKs are the backstop for every other writer. |
| Recompute enqueue | Database (private helper called by the RPCs) | Python worker (consumes) | `enqueue_compute_job` is not callable by the browser; a trigger is ruled out because the worker also writes `api_keys`. |
| Lifecycle re-read race with a running compose | Python worker (`run_derive_allocator_equity_job`) | — | The RPC cannot see a running worker's read set; only the worker can re-read before saving. |
| Pending-recompute status for a user | Database (owner-scoped SECDEF read) | Frontend Server (SSR) shapes it into the payload | `compute_jobs` is deny-all under RLS (`compute_jobs_deny_all`, `baseline.sql:19197`) and `get_user_compute_jobs` joins only strategies and portfolios. |
| Tombstone and note rendering | Browser / Client (dialog, row, note) | Frontend Server (payload) | UI-SPEC S8. |
| Strategy-link predicate for the dialog | Frontend Server (`/api/keys/feeds`) | Database (same predicate, written once) | The SQL refusal and the TS reader must agree; a parity test pins them. |

## Standard Stack

No new package. Everything below already exists in the repo.

| Tool | Version (measured here) | Purpose |
|------|-------------------------|---------|
| PostgreSQL / psql / pg_ctl | 18.6 local binaries [VERIFIED: `psql --version`] | `scripts/pg-lane/run.sh` throwaway cluster for every `RED-UNDER-M` arm and for probes |
| Node | v24.24.0 [VERIFIED: `node --version`] | vitest, the linters in `scripts/` |
| Python | 3.14.3 [VERIFIED: `python3 --version`] | `analytics-service` pytest (run only from `analytics-service/`) |
| Supabase local stack (Docker) | not started, not needed for research | `sql-tests` lane replays the new migration; Docker is NOT required to plan or to run pg-lane |

**Version verification and legitimacy:** this phase installs no external package, so there is nothing to run through `package-legitimacy check`.

## Package Legitimacy Audit

None. No package is added, removed or upgraded by KEY-01..03.

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
 Profile -> Exchanges (browser)
   |  rpc disconnect / delete / reconnect  (named args, authenticated)
   v
 PostgREST --> public.<lifecycle RPC>  SECURITY DEFINER, auth.uid() ownership
                 |  1. pg_advisory_xact_lock('alloc:'||uid)           (delete only, as today)
                 |  2. SELECT ... FROM api_keys WHERE id=.. FOR UPDATE  <-- NEW: blocks link writers
                 |  3. strategy-link predicate (delete only) --refuse--> 23503 KEY_LINKED_TO_STRATEGY
                 |  4. UPDATE api_keys (state / tombstone / reconnected_at)       same transaction
                 |  5. PERFORM _enqueue_lifecycle_recompute(kind, target)         same transaction
                 |        lock pending+failed_retry rows -> promote sole failed_retry
                 |        -> enqueue_compute_job (dedup folds into pending|running)
                 |        -> serialization_failure: retry once, else RAISE named + whole action rolls back
                 v
            COMMIT  (state change + job row appear together, or neither)
                 |
   compute_jobs  pending ----------------------------------------------+
        derive_allocator_equity (disconnect, delete)                     |
        derive_broker_dailies   (reconnect)  --epilogue--> compose job   |
                 v                                                       v
 analytics worker: run_derive_allocator_equity_job
   load keys (api_keys, no status filter) -> compose
   -> lifecycle re-read before EVERY save (curve AND refusal exits)
   -> allocator_equity_derived (allocator_id,'equity_curve') {payload, computed_at}
                 v
 Next.js server (getMyAllocationDashboard): derivedRow.computed_at + owner status RPC
   -> RecomputeNote (role="status") on /allocations (Overview, Holdings) and under the key row
```

### Recommended Project Structure (files the three PRs touch)

```
supabase/migrations/<ts>_key_lifecycle_tombstone.sql        PR1 (one file; down/<ts>-rollback.sql beside it)
supabase/migrations/down/<ts>-rollback.sql                  PR1 (convention, not enforced)
supabase/schema/functions/*.sql                             PR1 (regenerate: npm run schema:functions)
supabase/tests/test_key_lifecycle_*.sql                     PR1 (new gate file(s))
supabase/tests/test_api_key_*.sql, test_api_keys_account_identity.sql,
  test_mt5_server_clock_readings.sql                        PR1 (re-base the 4 hard-delete arms, twins re-pointed)
scripts/mutation-floors.mjs, .github/workflows/ci.yml,
  scripts/dump-sql-functions.ts (NAME_SET_RATCHET),
  scripts/baseline-content-drift-check.mjs (COMPARED_FLOOR) PR1 (censuses, Q11)
analytics-service/services/job_worker.py                    PR2 (lifecycle re-read)
analytics-service/tests/test_derive_allocator_equity_job.py PR2
src/lib/database.types.ts, src/lib/constants.ts (API_KEY_USER_COLUMNS_ARR + its string literal),
  src/lib/types.ts, src/lib/queries.ts, src/lib/recompute-schedule.ts (new)   PR2
src/app/api/keys/[id]/rotate-secret/route.ts + other tombstone-aware readers  PR2
src/components/exchanges/AllocatorExchangeManager.tsx, src/lib/degrade-warnings.ts,
  RecomputeNote (new), AllocationDashboardV2.tsx, HoldingsTabPanel.tsx        PR3
```

### Pattern 1: one private enqueue helper, three callers

**What:** `_enqueue_lifecycle_recompute(p_kind text, p_target uuid) RETURNS uuid`, SECURITY DEFINER, `SET search_path = public, pg_catalog`, `REVOKE ALL ... FROM PUBLIC, anon, authenticated` (a new function gets `anon`, `authenticated` and `service_role` EXECUTE from the default ACL; the migration must revoke explicitly, see `scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql`, which reproduces that on the lane). Called by disconnect, delete (`'derive_allocator_equity'`, allocator id) and reconnect (`'derive_broker_dailies'`, key id). `set_departed_key_history_inclusion` is NOT re-based (it keeps its 55006 contract; the include switch on a Disconnected-card row stays its job).
**When to use:** every lifecycle RPC, after the state UPDATE.
**Example (shape; the planner writes the real body and gate arms):**
```sql
-- Source: pattern copied from set_departed_key_history_inclusion
--   (supabase/migrations/20260927180000_working_holder_rule_d18.sql), minus its three 55006 refusals.
-- 1. Lock the claimable rows, pending and failed_retry ONLY. Both claim functions take candidates
--    with status IN ('pending','failed_retry') through FOR UPDATE SKIP LOCKED, so a row locked
--    here cannot be claimed (and so cannot read the old state) before this transaction commits.
--    A 'running' row is NOT locked: it is already claimed, and the worker's re-read is its
--    only defence (Q4). Locking it would only add a wait on the worker's heartbeat updates.
PERFORM 1 FROM public.compute_jobs
 WHERE kind = p_kind AND <target column> = p_target AND status IN ('pending','failed_retry')
   FOR UPDATE;
-- 2. A failed_retry row that is the ONLY row for (target, kind) is promoted to 'pending'
--    (next_attempt_at = now(), claimed_at/claimed_by/claim_token NULL, attempts untouched).
--    Why: the in-flight unique index ignores failed_retry, so a bare enqueue beside one inserts a
--    pending TWIN, and then claim_compute_jobs raises 23505 (the worker-spin class).
--    A unique_violation on the flip means a sibling appeared: fall through to the enqueue,
--    whose dedup hands the winner back. NEVER raise here (no 55006 for a lifecycle action).
-- 3. enqueue_compute_job(...) with NO p_metadata: _record_enqueue_dedup returns at once for NULL or
--    empty metadata, so nothing is recorded or retracted.
-- 4. serialization_failure -> loop once more; a second failure RAISE a named error
--    (final spelling is the planner's; CONTEXT names it only as "one named queue-race error").
```

### Recommended plan seams (for the planner; the plan owns the final split)

- **PR1, migration, alone.** Plan 01: migration file + rollback + regenerate `supabase/schema/functions` + `NAME_SET_RATCHET`/`COMPARED_FLOOR`. Plan 02: re-base the five existing hard-delete gate arms and re-point the 9 `RECON-*` twins (same commit as plan 01's apply-list extension, or the twins go `no-red`). Plan 03: the new gate file(s): KEY-01 arms, then KEY-02 arms, then KEY-03 arms; then the census edits (`ci.yml` table, `mutation-floors.mjs`, `mutation-runner-floors.test.ts`) from ONE measured full runner run on the final SQL bytes. Gate: `migration-reviewer` and `rls-policy-auditor` clean BEFORE merge (PROD auto-applies). Post-apply: the pre-authorized baseline re-dump PR deletes the `NAME_SET_RATCHET` rows it cleared.
- **PR2, app-backend, after the PROD apply.** Worker lifecycle re-read (all exits) + pytest; `database.types.ts` regeneration; `API_KEY_USER_COLUMNS_ARR` (+ its string literal) gains `deleted_at`, `reconnected_at`; rotate-secret route pre-check; manager key list hides tombstones; `/api/keys/feeds` parity test; `recompute-schedule.ts` + pin; server read of the raw `computed_at`, the status RPC and the watermark (if OQ-2 goes that way) into the dashboard payload; GDPR doc comment.
- **PR3, UI, after PR2.** Dialog S8.1-S8.3 and its removals (RED-before-remove tests), `RecomputeNote` on both mounts, tombstone row S8.5, key-row label, axe and reflow specs.

### Anti-Patterns to Avoid
- **A trigger on `api_keys` that enqueues.** Ruled out by ROADMAP and by the worker writing `api_keys` (sync_status, balances) on every poll.
- **`CREATE OR REPLACE` to add the history-inclusion argument.** Probed: creates a second overload and every call becomes ambiguous (Q1).
- **Locking the running compose row in the helper.** It adds a wait on the worker for nothing; the worker re-read is the correct fence.
- **Passing `p_metadata` to the lifecycle enqueue.** It writes a `compute_job_dedup_events` row on every fold and, for the derive kinds with a `correlation_id`, can retract a ledger-refresh marker.
- **`FOR UPDATE SKIP LOCKED` in the delete RPC's key read.** It must WAIT, so that a concurrent link commits first and is then seen by the predicate.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Enqueue + dedup + failed_retry handling | a second copy of the retry/promote logic in each RPC | one private helper (Pattern 1) | three callers would drift; the existing copy in `set_departed_key_history_inclusion` took five review rounds to get right |
| "Is the key still linked" | a TS-only check, or two SQL copies | one SQL predicate used by the RPC and both link triggers, pinned equal to `/api/keys/feeds` by a parity test | the dialog read and the refusal must agree |
| Departed classification of a tombstone | a new `deleted_at` branch in `departed_history_inclusion`, `eligible_key_predicate`, `isLiveKey` | the existing predicates: a tombstone has `disconnected_at` set and `is_active = false`, pinned by CHECK | zero reader change; both Python and TS twins already read it as departed |
| The schedule time in the note | a literal `"00:40"` in copy | a constant pinned by a test to `scripts/prod-prober/cron-manifest.json` | the manifest is re-captured from PROD, so a PROD change turns the pin RED |
| Per-user compute job status | a policy on `compute_jobs` | an owner-scoped SECDEF read | `compute_jobs` is deny-all (`compute_jobs_deny_all`, `baseline.sql:19197`); opening it widens every kind |

**Key insight:** the repo has already solved every hard sub-problem (failed_retry twin, claim-time 23505, link-write races, derive-vs-compose ordering). The phase's risk is re-deriving them incorrectly, not missing a library.

## Answers to the fourteen planning questions

### Q1. Latest lifecycle RPC definitions, grants, overloads

One overload each, no `DROP FUNCTION` of any of the four anywhere in `supabase/migrations` [VERIFIED: grep `DROP FUNCTION.*(delete_allocator_api_key|disconnect_allocator|reconnect_allocator|set_departed)` returned nothing; one `CREATE ... FUNCTION` per name in `schema/baseline.sql`].

| RPC | Latest definition | Signature / returns | Attributes | EXECUTE today |
|-----|-------------------|---------------------|------------|---------------|
| `delete_allocator_api_key` | `20261104120000_drop_allocator_equity_snapshots.sql:154-222` | `(p_api_key_id uuid, p_cascade_holdings boolean DEFAULT false) RETURNS integer` | `SECURITY DEFINER`, `SET search_path = public, pg_temp`, `SET lock_timeout = '3s'` | `REVOKE ALL ON FUNCTION public.delete_allocator_api_key(uuid, boolean) FROM PUBLIC, anon;` then `GRANT EXECUTE ON FUNCTION public.delete_allocator_api_key(uuid, boolean) TO authenticated, service_role;` (`:221-222`) |
| `disconnect_allocator_api_key` | `20260422101911_api_keys_disconnected_at.sql:58-105` (the only definition) | `(p_api_key_id UUID) RETURNS BOOLEAN` | `SECURITY DEFINER`, `SET search_path = public, pg_temp`, NO lock_timeout | `REVOKE ALL ... FROM PUBLIC, anon;` `GRANT EXECUTE ... TO authenticated;` (`:102-105`) |
| `reconnect_allocator_api_key` | `20261126140500_api_keys_venue_server_index.sql` (body `~105-162`, grants `:168-171`) | `(p_api_key_id UUID) RETURNS BOOLEAN` | `SECURITY DEFINER`, `SET search_path = public, pg_temp` | `REVOKE ALL ON FUNCTION public.reconnect_allocator_api_key(uuid) FROM PUBLIC, anon;` `GRANT EXECUTE ... TO authenticated;` |
| `set_departed_key_history_inclusion` | `20260927180000_working_holder_rule_d18.sql` (grants `:426-428`) | `(p_api_key_id uuid, p_inclusion text) RETURNS boolean` | `SET search_path TO public, pg_catalog` (`:136`) | `REVOKE ALL ... FROM PUBLIC, anon;` `GRANT EXECUTE ... TO authenticated;` |

Verbatim values the new migration reuses:
- delete today: `DELETE FROM api_keys WHERE id = p_api_key_id AND user_id = auth.uid();` (`20261104120000:198`) and the last-key wipe `DELETE FROM allocator_equity_derived d WHERE d.allocator_id = auth.uid() AND (d.kind = 'equity_curve' OR d.kind = 'key_inputs:' || p_api_key_id::text) AND NOT EXISTS (...)` (`:209-214`): both go away.
- reconnect today clears `disconnected_at = NULL, sync_error = NULL, sync_status = 'idle', history_inclusion = NULL` (`:151-158`) and refuses a live sibling with `RAISE EXCEPTION 'KEY_VENUE_ALREADY_CONNECTED' USING ERRCODE = 'unique_violation'` (`:146-147`). Keep that block BYTE-IDENTICAL in the re-base (Q11: twins edit these lines).
- set_departed refusals: `KEY_NOT_DEPARTED` with `ERRCODE = '55000'` (`:185-186`), `HISTORY_RECOMPOSE_IN_PROGRESS` with `ERRCODE = '55006'` (`:235`).
- `service_role` reaches the three non-delete RPCs through the default ACL (the baseline carries `GRANT ALL ... TO "service_role"` for each, lines 20314-20316, 20660-20662, 20795-20797 [VERIFIED: grep of baseline.sql]); the migrations themselves grant it only to delete. Do not change this.

**Adding `p_history_inclusion`:** DROP + CREATE, never `CREATE OR REPLACE`. Probe, run on the throwaway lane cluster (`scripts/pg-lane/run.sh`, torn down afterwards):
```
CREATE FUNCTION public.f_probe(p_api_key_id uuid) ...;
CREATE OR REPLACE FUNCTION public.f_probe(p_api_key_id uuid, p_history_inclusion text DEFAULT NULL) ...;
 overloads = 2
ERROR:  42725: function public.f_probe(p_api_key_id => uuid) is not unique
ERROR:  42725: function public.f_probe(uuid) is not unique
HINT:  Could not choose a best candidate function.
```
[VERIFIED: pg-lane probe 2026-12-20, PostgreSQL 18.6]. A DROP of the old arity and a CREATE of `(p_api_key_id uuid, p_history_inclusion text DEFAULT NULL)` in the SAME migration (one transaction) leaves exactly one candidate, so a shipped UI call `{ p_api_key_id }` still resolves. For delete the new parameter goes LAST: `(p_api_key_id uuid, p_cascade_holdings boolean DEFAULT false, p_history_inclusion text DEFAULT NULL)`. PostgREST's behaviour with two candidates (PGRST203) is cited from the repo's own `insert_api_key` comment (`baseline.sql:8289`: "EXACTLY ONE OVERLOAD OF THIS FUNCTION MAY EXIST ... PostgREST resolves rpc() by named parameters and answers PGRST203 if a second candidate appears ... Add parameters by DROP + CREATE WITH RE-ISSUED GRANTS (pg_default_acl re-grants anon and authenticated on DROP), never by CREATE OR REPLACE") [CITED: that comment].

Re-pin grants after each DROP + CREATE with the exact pairs above (delete: `TO authenticated, service_role`; disconnect, reconnect: `TO authenticated`). `pg_default_acl` re-grants `anon` on create, so the `FROM PUBLIC, anon` revoke is mandatory, not decorative.

Semantics of the new argument: `NULL` = do not touch `history_inclusion`; `'include'` / `'exclude'` = store it in the SAME UPDATE as the departure; anything else raises `22023 HISTORY_INCLUSION_INVALID` (the code and name `set_departed_key_history_inclusion` already uses). The `KEY_NOT_DEPARTED` check is satisfied by construction because the same statement makes the key departed.

### Q2. Does `derive_broker_dailies` (key mode) enqueue the compose? What does reconnect need?

At HEAD the key-mode epilogue enqueues the compose on **success, the <2-day short exit, a named refusal and the outer timeout**, and on nothing else:

| Exit of a key-mode derive | Enqueues compose? | Evidence |
|---|---|---|
| Success epilogue (`_run_key_mode_compose_epilogue`) | yes | `_enqueue_allocator_compose(ctx.supabase, allocator_id)` at `job_worker.py:13540`, wrapped in try/except (logged, swallowed) |
| `<2` interpretable days short exit | yes, same epilogue | comment at `:13579` "F1(a): STILL persist the Option-B key_inputs ... and enqueue the compose"; `:14087` "the SAME Option-B epilogue the <2-day short-circuit runs" |
| Refused incomplete read (named refusal) | yes | `_name_refused_key` at `:7550` |
| Outer-timeout overrun | yes | `_name_key_whose_derive_overran`, `:6210` |
| Preflight exits: `api_key_id` missing, key not found, **`not key_row.get("is_active")` -> FAILED permanent**, circuit-breaker DEFERRED, decrypt/build failure raises | **no** | `_allocator_key_preflight`, `job_worker.py:2118-2208` |
| Other permanent or transient FAILED outcomes before the epilogue | no | no `_enqueue_allocator_compose` caller exists beyond the four above [VERIFIED: grep of `services/*.py routers/*.py`; the only other place naming the kind is `account_identity.py:588`] |

Consequences for reconnect:
1. Reconnect enqueues ONLY `derive_broker_dailies` for the key. Recommended: do NOT also enqueue the compose. A compose enqueued now would count the reconnected key as live (`eligible_key_predicate`: `is_active and sync_status != "revoked" and disconnected_at is None`, `allocator_equity_derive.py:420`) on inputs that are stale since departure; the derive's own epilogue is the right enqueuer. Same-state exposure already exists today (any compose after a reconnect), so this is no regression, but it is not worth manufacturing.
2. A derive that dies at a preflight exit (revoked credentials after reconnect, breaker deferral that exhausts, decrypt failure) never enqueues the compose, so the book is not recomputed and the S8.4 note must be able to say `failed`. That is the reason the status read (Q10) reports the key's `derive_broker_dailies` job as well as the allocator compose.
3. **No crawl-free alternative exists for reconnect.** Reconnect needs the key's series extended past `disconnected_at` and a fresh anchor; only `derive_broker_dailies` produces them. The nightly `enqueue_derive_broker_dailies_for_allocator_keys()` admits `is_active = TRUE AND sync_status IS DISTINCT FROM 'revoked' AND disconnected_at IS NULL` (`schema/functions/enqueue_derive_broker_dailies_for_allocator_keys.sql`), so a reconnected key rejoins it automatically at the next 00:40 UTC run; the reconnect enqueue makes it prompt.
4. `idempotency_key` is not enforced (`COMMENT ON COLUMN compute_jobs.idempotency_key`: "NOT enforced at the DB level at all"), so pass none.
5. UI side already requests a holdings poll after reconnect (`/api/allocator/holdings/sync`, `AllocatorExchangeManager.tsx:~1245`); that is `poll_allocator_positions`, a different kind, and does not produce `key_inputs`.

### Q3. `_enqueue_compute_job_internal` (10-arg): dedup, races, `failed_retry`, `_record_enqueue_dedup`

Read at `supabase/schema/functions/_enqueue_compute_job_internal.sql` (source migration `20261114130000_enqueue_dedup_record_retract.sql`).
- **Target XOR:** exactly one of `p_strategy_id`, `p_portfolio_id`, `p_allocator_id`, `p_api_key_id` (`invalid_parameter_value` otherwise). `compute_jobs_kind_target_coherence` admits `derive_allocator_equity` only with `allocator_id` set and `derive_broker_dailies` with `api_key_id` set (`baseline.sql:2053`).
- **Dedup:** an optimistic `SELECT id ... WHERE allocator_id|api_key_id = ... AND kind = ... AND status IN ('pending','running','done_pending_children') LIMIT 1`; a hit returns that id and calls `_record_enqueue_dedup`. No second row is ever created for an in-flight target+kind (partial unique indexes `compute_jobs_one_inflight_per_kind_allocator` and `compute_jobs_one_inflight_per_kind_api_key`, `baseline.sql:17620`, `17628`, both over `('pending','running','done_pending_children')`).
- **Insert race:** `INSERT ... ON CONFLICT DO NOTHING RETURNING id`; on a lost race it re-reads the winner; if the winner already advanced out of the in-flight set it `RAISE ... USING ERRCODE = 'serialization_failure'` with the message `enqueue race lost: the winning job already advanced past the in-flight statuses` (an operator string; do not surface it).
- **`failed_retry`:** NOT in the in-flight set. A new enqueue beside a `failed_retry` row inserts a fresh `pending` row. Both rows then match the claim ranking and `claim_compute_jobs` raises 23505 on the unique index (measured by the `set_departed` author on the pg-lane 2026-09-26, quoted in its migration comment). Hence the promote-the-sole-failed_retry step.
- **`_record_enqueue_dedup`:** returns at once for a NULL job id, a parented enqueue, or NULL/non-object/empty metadata. The lifecycle enqueue passes no metadata, so it is a no-op there.
- **`enqueue_compute_job` allocator branch gate:** requires `p_allocator_id = auth.uid()` unless `auth.role() = 'service_role'`; inside the SECDEF RPC `auth.uid()` still reads the caller's JWT, so passing `p_allocator_id := v_uid` passes the gate (this is exactly what `set_departed_key_history_inclusion` does). The api-key branch has no ownership check at all (`schema/functions/enqueue_compute_job.sql`), so the RPC's own ownership check is the only one: do it before the enqueue.

**Gate arms the migration's SQL file must pin (each with a `RED-UNDER` twin):**
1. `KR-fresh`: disconnect/delete with no job -> exactly one in-flight `derive_allocator_equity` row for the caller, created in the same transaction as the state change (assert `xmin`-equal or assert both visible in one statement).
2. `KR-fold-pending`: a pending row exists -> its id is reused, row count stays 1, no error. Twin: bare insert (breaks the unique index).
3. `KR-fold-running`: a `running` row exists -> **no 55006**, the state change IS committed, row count stays 1. Twin: re-add a running refusal.
4. `KR-failed-retry-reuse`: sole `failed_retry` row -> promoted (`status='pending'`, `next_attempt_at <= now()`, `claimed_at`/`claimed_by`/`claim_token` NULL, `attempts` unchanged) and the caller has exactly ONE non-terminal row. Twin: bare enqueue (a pending twin appears).
5. `KR-failed-retry-beside-pending`: failed_retry + pending coexist -> no flip, pending id returned.
6. `KR-race-once`: a test-local `BEFORE INSERT` trigger on `compute_jobs` raises `serialization_failure` once -> the RPC retries and succeeds (state committed, one job). Same single-session stand-in technique as arm `HIST-requeued` in `test_api_keys_account_identity.sql` (its header lines 51-53: "installs a test-local trigger on compute_jobs for one call and drops it before any assertion").
7. `KR-race-twice`: the trigger raises always -> the RPC raises the named error AND `api_keys` is unchanged (the plpgsql sub-transaction rolled the UPDATE back). This is the "action and its recompute commit together or not at all" proof.
8. `KR-no-trigger`: the non-internal trigger set on `api_keys` is exactly the 8 known names, and a service-style `UPDATE api_keys SET sync_status = ...` adds no `compute_jobs` row. Twin: add a trigger.
9. `KR-reconnect-key-scope`: reconnect enqueues `derive_broker_dailies` with `api_key_id` and NOT `allocator_id`, and its own failed_retry/fold handling mirrors 2-5 on the `(api_key_id, kind)` index.
10. `KR-idempotent`: a second disconnect on a departed key returns false and enqueues nothing; a second delete on a tombstone returns 0 and enqueues nothing (or, planner's call, enqueues one folded job; pin whichever is chosen).
REASONED, NOT MEASURED: the real two-backend interleavings (a worker claiming between the lock and the commit; two lifecycle calls racing). The repo's own comment in `set_departed_key_history_inclusion` uses the same wording; keep it.

### Q4. Worker: `run_derive_allocator_equity_job`, step 5a, `_load_keys`

- `_load_keys` (`job_worker.py:20625-20638`) selects exactly `id,is_active,sync_status,disconnected_at,exchange,venue_account_id,venue_server,account_shared_with_api_key_id,account_share_kind,history_inclusion` filtered only by `.eq("user_id", allocator_id)`: **no status filter**, so a tombstone is loaded and (is_active false, disconnected set) classed departed by `eligible_key_predicate`. The orphan clean-up reads `key_inputs:%` rows against these ids, so a tombstone's `key_inputs` row is NOT an orphan: history survives by construction.
- Add `deleted_at` to the select list. **Deploy order:** the migration must already be applied (PostgREST answers 400 for an unknown column), which is why the worker change is PR2. The same ordering rule is written into the repo for `venue_server` ("PROD applied the GRANT before this list gained the column").
- The tuple today (`:22485-22488`): `(id, account_shared_with_api_key_id, account_share_kind)` per key, compared as sets. Extend it to
  `(id, share_with, share_kind, bool(is_active), disconnected_at, deleted_at, history_inclusion, sync_status in NOT_WORKING_SYNC_STATUSES)`.
  `NOT_WORKING_SYNC_STATUSES = frozenset({"revoked","sign_in_failed","error"})` already exists (`allocator_equity_derive.py:427`).
- **Sibling-poll churn:** the worker writes `idle`, `syncing`, `complete` etc. to `sync_status` constantly. Collapsing the status to the boolean "is in the not-working set" means only a flip into or out of `{revoked, sign_in_failed, error}` changes the tuple, and each such flip is a real change under the D-18 working-holder rule. A flapping key costs one recompose per flip; the existing guard (`_markers_rechecked`, a second change ends `FAILED transient` so the queue's retry re-reads) bounds it.
- **C2 fix:** the current 5a runs only on the success path. Factor it into one local coroutine, e.g. `_lifecycle_unchanged()`, and call it before EVERY persist: the seven refusal exits and `_upsert_curve`. A refusal that is persisted from a stale key set is the same defect as a stale curve (disconnecting the only key during a compose is exactly the case that ends in `COMPOSE_EMPTY`).
- **C1 residual:** even with the re-read before every persist, a change that commits between the re-read and the upsert (single-digit ms) is folded into the running job and lost to the nightly. Document it as the accepted window, or close it with OQ-1.
- Existing test to extend: `analytics-service/tests/test_derive_allocator_equity_job.py:1618` (`test_a_marker_that_lands_mid_compose_is_recomposed_before_the_curve_is_saved`). Add: a disconnect landing mid-compose; a delete landing mid-compose; a sibling `sync_status` idle->syncing flip landing mid-compose causes NO recompose; a change landing before a refusal exit; a second change ends `FAILED transient`.
- Gate: Python runs under mypy strict in CI (`agent-gates-include-mypy` memory): every new function is fully typed.

### Q5. Every writer of `api_keys`; every reader that breaks when credentials are NULL

**SQL functions that write `api_keys`** [VERIFIED: `grep -lE "(UPDATE|INSERT INTO)\s+(public\.)?api_keys" supabase/schema/functions/*.sql`, then read for the ones that matter]:

| Writer | Writes | Can it write credentials onto, or un-tombstone, a row? |
|---|---|---|
| `insert_api_key` (service_role only) | INSERT a NEW row | No: it inserts, it has no `deleted_at` parameter, it never touches an existing row. |
| `create_wizard_strategy`, `add_wizard_composite_key` | INSERT a NEW row | No (same). |
| `disconnect_/reconnect_allocator_api_key`, `set_departed_key_history_inclusion` | state columns | Only the RPCs under change. Reconnect is the one that can clear `disconnected_at`: it must refuse a tombstone (`KEY_DELETED`), and the CHECK `api_keys_tombstone_is_departed` refuses it for any other path. |
| `swap_account_slot` | `venue_account_id`, `venue_server`, share columns | No credentials. It RAISES `ACCOUNT_SLOT_NOT_LIVE` unless BOTH keys have `disconnected_at IS NULL` (`schema/functions/swap_account_slot.sql`, the `v_new_disc IS NOT NULL OR v_old_disc IS NOT NULL` check), so a tombstone never takes part. |
| `advance_sync_cursor`, `request_allocator_holdings_sync`, `stamp_api_key_429`, `update_api_key_rate_limit` | sync cursor, `sync_status`, `last_429_at` | No credentials, none sets `is_active` true or clears `disconnected_at`. `request_allocator_holdings_sync` reads `disconnected_at` and refuses a disconnected key (a tombstone is one). |
| **`persistRotatedSecret`** (`src/lib/api/rotate-key-secret.ts:104-124`) | `api_key_encrypted`, `api_secret_encrypted`, `passphrase_encrypted`, `dek_encrypted`, `nonce`, `kek_version`, `sync_error`, `sync_status`, maybe `history_inclusion`, `venue_account_id` | **Yes, structurally.** Filter is `.eq("id").eq("user_id").eq("exchange","mt5")`; it has no `deleted_at` predicate. Not reachable in practice because the Python seam `POST /internal/keys/{key_id}/rotate-secret` first decrypts the STORED row (`internal.py:599+`, step 7 "decrypt_credentials the row to recover (login, OLD password, broker_server)"), which a tombstone cannot supply. Close it anyway: (a) the reverse CHECK, (b) the route's pre-read adds `deleted_at` and answers a named 409 before the seam call, (c) `.is("deleted_at", null)` on the update. |
| Python worker (`cron.py:1026` `{"is_active": False}`, `cron.py:1300` `update_data`, derive/poll sync_status and balance writes, the identity stamper) | `is_active` false, `sync_status`, balances, identity | None sets `is_active` true or credentials [VERIFIED: grep of `analytics-service` and `src` for `is_active: true`/`"disconnected_at": None`: only seeds and an optimistic client update]. A `sync_status` or balance write onto a tombstone is harmless to every CHECK. |
| `finalize-wizard` `.update({ last_sync_at })` (`route.ts:2244`) | `last_sync_at` | No. |
| Compensating deletes in `create-with-key/route.ts:2635` and `validate-and-encrypt/route.ts:1080` | DELETE a key this request just inserted, guarded by `.is("venue_account_id", null)` | Hard delete of a brand-new key with no history; stays a true delete (Q6). |
| KEK rotation | none at HEAD | `rotate_kek` (`services/encryption.py:126`) has no caller in `analytics-service`, `scripts` or `docs` [VERIFIED: grep]. A future rotation must skip `deleted_at IS NOT NULL`; the function already raises on a NULL `dek_encrypted`. |

**Secret-bearing columns (CONTEXT asks for the full list, MT5 included):** exactly five on `api_keys`: `api_key_encrypted`, `api_secret_encrypted`, `passphrase_encrypted`, `dek_encrypted`, `nonce`. `encrypt_credentials` stores ALL credentials (MT5 login, password and broker server included) as one blob in `api_key_encrypted` and writes `api_secret_encrypted: None` (`services/encryption.py:83-86`); `dek_encrypted` is the KEK-wrapped data key. `kek_version` is metadata, not a secret, and stays. `venue_account_id` (the MT5 login) and `venue_server` are plaintext non-secret identity by founder ruling and stay (OQ-6). No other table stores credentials for a live key; the only other table with ciphertext columns is `verification_requests_legacy` (`baseline.sql:~17036`), which is unrelated.

**Readers that touch the ciphertext columns** (the schema already allows NULL `dek_encrypted`; only `api_key_encrypted` was NOT NULL):
- Python `services/encryption.py:92-122` `decrypt_credentials` raises a named error when `dek_encrypted` or `api_key_encrypted` is NULL ("malformed credential row"). `routers/cron.py:921` checks both and returns `status: "error", error: "missing_credentials"` before decrypting. `routers/exchange.py:2077` and `scripts/bybit_reconcile.py:618` decrypt a row they selected by id (operator-only). `_allocator_key_preflight` (`job_worker.py:2173`) refuses `not is_active` as permanent BEFORE the decrypt, so a tombstone never reaches it.
- TypeScript: `src/lib/database.types.ts` types `api_keys.Row.api_key_encrypted` as `string` (`:424`) and the `Insert`/`Update` shapes as `string` / `string?` (`:455`, `:486`). Making it `string | null` is a type-only change; the non-test source files that name `api_key_encrypted` are the three INSERT routes and `gdpr-export.ts`, none of which read it back. `API_KEY_USER_COLUMNS` excludes every ciphertext column (SEC-005), so no user-scoped reader sees it. The regenerate step belongs to PR2 (the repo's own rule: "apply the migration, regenerate `src/lib/database.types.ts`", `scripts/check-gdpr-export-coverage.ts:94`). No CI gate compares `database.types.ts` to the schema [VERIFIED: no match for `database.types` in `.github/workflows/*.yml`]; it is a discipline, not a check.
- GDPR export: `API_KEYS_REDACTED_COLUMNS` is a DENYLIST of the five ciphertext columns (`gdpr-export-manifest.ts:493-520`, `redactApiKeysForUser`), so `deleted_at` and `reconnected_at` are exported automatically. **No manifest code change is needed**, only the doc comment CONTEXT mentions.

### Q6. Every path that HARD-deletes an `api_keys` row

| Path | Can it delete a key with book history? | Must it stay a true delete? | Recommendation |
|---|---|---|---|
| `delete_allocator_api_key` | today yes (the product delete) | **No, becomes the tombstone** | KEY-02 |
| `src/app/api/strategies/draft/[id]/route.ts:247` -> `delete_api_key_if_unreferenced` (`20260602183000:~170-203`) | **Yes.** Its only guard is `NOT EXISTS (SELECT 1 FROM public.strategies WHERE api_key_id = p_api_key_id)`; it checks neither `strategy_keys`, nor `allocator_holdings`, nor `csv_daily_returns`, `api_key_nav_marks`, `key_inputs`. A key with holdings is protected only by the RESTRICT FK, which makes the RPC fail (the route logs and skips, "H-0314"). A key with a key-mode derive series but no holdings row yet (the poll has not run) is erased with its history through the cascades. | no (a wizard draft's key is not "the user's book delete") | OQ-4 |
| `cleanup_abandoned_wizard_drafts()` (`20260713120000`, cron, service_role) | **Yes**, same shape: candidate member keys of abandoned composite drafts; it spares keys referenced by `strategies.api_key_id`, `strategy_keys` or `allocator_holdings` and nothing else | no | OQ-4 |
| `sanitize_user` (`DELETE FROM api_keys WHERE user_id = p_user_id`) and the `auth.users -> profiles -> api_keys` cascade (`api_keys_user_id_fkey ... REFERENCES "public"."profiles"("id") ON DELETE CASCADE`, `baseline.sql:18416`) | yes, by design | **YES, must stay** | A tombstone is just a row, so both erase it. Account erasure does not depend on the key FK anyway: `csv_daily_returns.allocator_id`, `allocator_holdings.allocator_id`, `api_key_nav_marks.allocator_id` each `REFERENCES "auth"."users"("id") ON DELETE CASCADE` (`baseline.sql:18376`, `18401`, `18516`). The published-composite guard exempts `quantalyze.sanitize_in_progress = 'on'` (`enforce_api_keys_published_composite_integrity`). |
| Compensating deletes after a failed holder swap (`create-with-key`, `validate-and-encrypt`) | no (key inserted by this request, `.is("venue_account_id", null)`) | yes | untouched |
| **Direct REST `DELETE` by the key's owner** | **Yes** | n/a | C7 / OQ-3 |

Hard-delete FK map at HEAD (`baseline.sql`): `allocator_holdings_api_key_id_fkey` ON DELETE **RESTRICT** (`:18381`); `CASCADE` for `api_key_flow_prices` (`:18396`), `api_key_nav_marks` (`:18406`), `compute_job_attempt_failures` (`:18456`), `compute_jobs` (`:18481`), `csv_daily_returns` (`:18521`), `key_permission_audit` (`:18570`), `mt5_server_clock_readings` (`:18625`), `strategy_fills_reread_bounds` (`:18780`), `strategy_keys` (`:18790`); `SET NULL` for `api_keys.account_shared_with_api_key_id` (`:18411`) and `strategies.api_key_id` (`:18750`) [VERIFIED: grep of `REFERENCES "public"."api_keys"("id")`].

**Account-erasure gate (required by CONTEXT):** the arm must seed `allocator_holdings` ON THE TOMBSTONE, because `allocator_holdings_api_key_id_fkey` is RESTRICT and an erasure that deletes the key before its holdings fails 23503. Exercise both real paths: `sanitize_user` under `quantalyze.sanitize_in_progress = 'on'` (it deletes the subject's records "explicitly, for all four owner keys, before the api_keys", `sanitize_user.sql:137-148`) and `DELETE FROM auth.users` (the pattern of arm 6/7 in `test_api_key_flow_prices.sql` and `test_api_key_nav_marks.sql`). A tombstone with holdings behaves like a live key with holdings, so this is expected to pass; MEASURE it on the lane and record the result rather than assuming.

### Q7. The strategy-link predicate, link writers, row-lock semantics

**One predicate**, matching `GET /api/keys/feeds` (reads `strategy_keys` by `api_key_id` with NO status filter, then `strategies` by `user_id` and `api_key_id`, `route.ts:101-121`) and `cleanup_abandoned_wizard_drafts`:
```sql
EXISTS (SELECT 1 FROM public.strategies     s  WHERE s.api_key_id  = p_key)
OR EXISTS (SELECT 1 FROM public.strategy_keys sk WHERE sk.api_key_id = p_key)
```
Any status counts (draft, archived, published). Write it once as `public._api_key_feeds_strategy(uuid) RETURNS boolean` (SECURITY DEFINER, `STABLE`, revoked from API roles) and call it from the RPC and from both link triggers; add a parity test that runs the SQL function and `/api/keys/feeds` over the same fixture and asserts the same linked set.

**Link writers and their existing guards:**
| Writer | Guard | Latest definition | Needed change |
|---|---|---|---|
| `strategies` INSERT / `UPDATE OF api_key_id` (browser PATCH, wizard RPCs) | trigger `check_strategy_api_key_ownership_trigger` -> `check_strategy_api_key_ownership()`: `SELECT 1 FROM public.api_keys WHERE id = NEW.api_key_id AND user_id = NEW.user_id FOR SHARE`, else `42501` | `20260410225610_sec005_follow_ups.sql` (generated snapshot header; `SECURITY DEFINER`, `SET search_path = pg_catalog, public`) | add `AND deleted_at IS NULL` INSIDE that locking read |
| `strategy_keys` INSERT / UPDATE (`set_wizard_composite_members`, direct writes) | trigger `strategy_keys_owner_coherence` -> `enforce_strategy_keys_owner_coherence()`: PLAIN `SELECT user_id INTO v_key_owner FROM api_keys WHERE id = NEW.api_key_id` (no lock) | `20260710120000_strategy_keys.sql` | change to a locking read `FOR SHARE` that also selects `deleted_at`; refuse a tombstone with a named error. Apply on `TG_OP = 'INSERT' OR NEW.api_key_id IS DISTINCT FROM OLD.api_key_id` so an unrelated UPDATE of an existing member row is not newly refused. |
| `create_wizard_strategy_for_key` | `AND k.disconnected_at IS NULL` already (`schema/functions/create_wizard_strategy_for_key.sql:86`) | | none: a tombstone is disconnected |
| `set_wizard_composite_members`, `add_wizard_composite_key` | no liveness check of their own: `INSERT INTO strategy_keys ... FROM jsonb_array_elements(p_members)` relies on the coherence trigger | | covered once the coherence trigger carries the check |

**Lock the RPC must take.** The tombstone `UPDATE` changes no column that has a unique index usable by a foreign key (the only unique index besides the PK is partial and expressional, `api_keys_user_exchange_venue_account_uniq`), so it takes only `FOR NO KEY UPDATE`, which does NOT conflict with the `FOR KEY SHARE` the foreign-key check takes on `api_keys(id)` when a `strategy_keys` or `strategies` row is inserted [CITED: postgresql.org/docs/current/explicit-locking.html, conflict table and "FOR NO KEY UPDATE ... will not block SELECT FOR KEY SHARE"]. Therefore the delete RPC must read the key with an explicit **`SELECT ... FROM public.api_keys WHERE id = p_api_key_id AND user_id = v_uid FOR UPDATE`** (conflicts with `FOR KEY SHARE`, `FOR SHARE` and itself), BEFORE evaluating the predicate.

Race analysis (REASONED, NOT MEASURED, needs two backends):
- Link tx first: it holds `FOR SHARE` (trigger) or `FOR KEY SHARE` (FK). The RPC's `FOR UPDATE` waits (bounded by the function's `lock_timeout = '3s'`), then the predicate statement runs on a fresh READ COMMITTED snapshot and sees the committed link -> refuses 23503.
- RPC first: the link writer's locking read waits, then re-evaluates its WHERE against the updated row version [CITED: postgresql.org/docs/current/transaction-iso.html: "The search condition of the command (the WHERE clause) is re-evaluated ... In the case of SELECT FOR UPDATE and SELECT FOR SHARE, this means it is the updated version of the row that is locked and returned"]. With `deleted_at IS NULL` in that WHERE the tombstoned row no longer matches, so the link is refused. **This is why the coherence trigger's plain `SELECT` must become a locking read:** the BEFORE trigger runs before the FK's AFTER trigger, so an unlocked read could pass on the pre-tombstone version and the FK check would then wait and succeed.
- Deadlock: the link tx takes strategy-row then key locks; the RPC takes advisory lock then key then (read-only) strategies. No cycle.
The single-session SQL gate can pin the predicate, the refusal, and "a link to a tombstone is refused by both triggers". It cannot exercise the interleaving; say so in the gate header as the repo does.

### Q8. The 8 triggers on `api_keys`: does any refuse the tombstone UPDATE?

[VERIFIED: `grep -n "TRIGGER" supabase/schema/baseline.sql`, `:18144-18192`]. The replay set beyond the baseline is empty (`comm` of `supabase/migrations/*.sql` against `baseline-carried-migrations.txt` returns nothing), so these are the live definitions.

| Trigger | Event | Fires on the tombstone UPDATE? |
|---|---|---|
| `api_keys_account_share_same_owner` | BEFORE INSERT OR UPDATE OF `account_shared_with_api_key_id` | No, as long as the tombstone UPDATE does not list that column |
| `api_keys_insert_writer_fence` | BEFORE INSERT | No |
| `api_keys_lock_exchange` | BEFORE UPDATE OF `exchange` | No |
| `api_keys_published_composite_delete_guard` | BEFORE **DELETE** | No, and **a tombstone bypasses it**: a key that is a member of a PUBLISHED composite would be tombstoned. The KEY-03 predicate (any `strategy_keys` row, any status) refuses that case first, so keep the predicate on `strategy_keys` status-blind |
| `api_keys_scrub_attested_venue`, `api_keys_scrub_venue_account_id` | BEFORE INSERT | No |
| `api_keys_stamp_first_added` | AFTER INSERT | No |
| `api_keys_user_id_immutable` | BEFORE UPDATE WHEN `old.user_id IS DISTINCT FROM new.user_id` | No |

`authenticated` holds no UPDATE on `api_keys` (revoked by `20260810120000`, per the `exchange` column comment), so the tombstone is reachable only through the SECDEF RPC and service role.

### Q9. Constraints, indexes, and adding a CHECK on PROD data

At HEAD [VERIFIED: Read of `baseline.sql:14700-14745` and index lines `:17564-17572`]:
- Columns: `api_key_encrypted text NOT NULL`; `api_secret_encrypted`, `passphrase_encrypted`, `dek_encrypted`, `nonce` nullable; `is_active boolean DEFAULT true NOT NULL`; `kek_version integer DEFAULT 1 NOT NULL` (not a secret, keep).
- CHECKs: `api_keys_account_currency_code`, `api_keys_account_share_both_or_neither`, `..._kind_valid`, `..._not_self`, `api_keys_attested_venue_matches_exchange`, `api_keys_exchange_check`, `api_keys_history_inclusion_valid`, `api_keys_sync_status_check` (values `idle, syncing, computing, complete, complete_with_warnings, error, revoked, rate_limited, sign_in_failed`), `api_keys_venue_account_id_nonblank`, `api_keys_venue_server_normal_form`, `api_keys_venue_server_valid`. None mentions `deleted_at` or constrains credentials.
- Indexes: PK; `api_keys_account_shared_with_idx`; `api_keys_active_by_user_idx ... WHERE disconnected_at IS NULL`; **unique** `api_keys_user_exchange_venue_account_uniq ON (user_id, exchange, venue_account_id, COALESCE(venue_server, '')) WHERE venue_account_id IS NOT NULL AND disconnected_at IS NULL`. There is no unique index on `label` [VERIFIED: the three `CREATE ... INDEX ... "api_keys"` lines]. A tombstone sets `disconnected_at`, so it leaves the unique index: a new key on the same account is admitted, which is the CONTEXT intent.

**The three CHECKs** (names are the planner's; the shapes are the recommendation):
```sql
ALTER TABLE public.api_keys ADD COLUMN deleted_at timestamptz, ADD COLUMN reconnected_at timestamptz;  -- first
ALTER TABLE public.api_keys ALTER COLUMN api_key_encrypted DROP NOT NULL;                            -- then relax
ALTER TABLE public.api_keys
  ADD CONSTRAINT api_keys_credential_required_unless_deleted
      CHECK (api_key_encrypted IS NOT NULL OR deleted_at IS NOT NULL),
  ADD CONSTRAINT api_keys_tombstone_is_departed
      CHECK (deleted_at IS NULL OR (disconnected_at IS NOT NULL AND is_active = false)),
  ADD CONSTRAINT api_keys_tombstone_has_no_credentials                                              -- C6: the reverse direction
      CHECK (deleted_at IS NULL OR (api_key_encrypted IS NULL AND api_secret_encrypted IS NULL
             AND passphrase_encrypted IS NULL AND dek_encrypted IS NULL AND nonce IS NULL));
GRANT SELECT (deleted_at, reconnected_at) ON public.api_keys TO authenticated;   -- owner RLS still scopes rows
```
**Is a plain `ADD CONSTRAINT` a "data-reading DO-block guard"? No.** `scripts/lint-migration-data-dependence.mjs` refuses only an anonymous `DO` block that BOTH reads an application relation AND raises on a condition derived from the read (its header, "WHAT IS REFUSED"). DDL is neither. It also cannot fail on any data: every existing row has `api_key_encrypted IS NOT NULL` (the column is NOT NULL until the DROP) and `deleted_at` is NULL, so all three predicates are TRUE for every existing row on PROD and on TEST. Validation scans a small table under ACCESS EXCLUSIVE; precede with `SET LOCAL lock_timeout = '3s'` as the repo's migrations do. `NOT VALID` + `VALIDATE CONSTRAINT` buys nothing inside one migration (Supabase wraps each migration in a transaction; the header of `20261101120000_api_key_flow_prices.sql` states "NO explicit transaction statements (migration-reviewer invariant 14; Supabase wraps each migration)"), so do not add it. The migration's self-verification must be CATALOGUE-ONLY (`pg_constraint`, `pg_proc`, `has_function_privilege`, `has_column_privilege`), reading no `api_keys` row.

The `GRANT SELECT (deleted_at, reconnected_at)` is mandatory and has a deploy-order rule the repo already states for `venue_server`: the migration carries the GRANT and nothing that reads it; the code PR that adds the columns to `API_KEY_USER_COLUMNS_ARR` (and to the string-literal type beside it, `constants.ts:~212`) comes AFTER the PROD apply, or every user-scoped `api_keys` select answers 42501 (`20261125132334_api_keys_venue_server_owner_read.sql`, `GRANT SELECT (venue_server) ON public.api_keys TO authenticated;` at `:66`).

### Q10. The pending-recompute note (S8.4): data, reader, schema, schedule constant

**What the dashboard reads today.** `getMyAllocationDashboard` reads `allocator_equity_derived` with the USER client under owner RLS: `.select("payload, computed_at").eq("allocator_id", userId).eq("kind", "equity_curve").maybeSingle()` (`queries.ts:5577-5590`). `derivedCurveComputedAt` is then `curveForSource !== null ? (derivedRow?.computed_at ?? null) : null` (`queries.ts:5229-5230`).
- **Defect against the UI-SPEC:** that value is `null` whenever the row is a refusal or an untrustworthy curve. Disconnecting the only key ends in `COMPOSE_EMPTY`, a refusal row whose `computed_at` IS fresh but whose `derivedCurveComputedAt` is null. The note needs the RAW `derivedRow.computed_at`, exposed as a new payload field (planner's name), not `derivedCurveComputedAt` (which UI-SPEC S8.4 names under "Reads").
- Per-key stamps (`disconnected_at`, `deleted_at`, `reconnected_at`) arrive through `API_KEY_USER_COLUMNS` once PR2 adds them.

**Compose job state.** `compute_jobs` is `compute_jobs_deny_all` (`USING (false)`, `baseline.sql:19197`). `get_user_compute_jobs` cannot serve it: its body is `LEFT JOIN strategies s ... LEFT JOIN portfolios p ... WHERE COALESCE(s.user_id, p.user_id) = v_auth_uid` (`baseline.sql:7778-7832`), and an allocator- or api_key-scoped job has neither, so it is never returned. Two options:
1. Service client in the server reader (`createAdminClient` is already imported in `queries.ts:4` and used for `compute_jobs` in `finalize-rerun.ts:181`). No migration object, but it bypasses RLS in a user-facing reader and needs an explicit `.eq("allocator_id", userId)`.
2. **Recommended:** one owner-scoped SECDEF read in the migration PR, `public.get_allocator_recompute_state()` `STABLE`, `SET search_path = public, pg_catalog`, returning ONLY `(kind text, api_key_id uuid, status text, created_at timestamptz)` for (a) the caller's newest `derive_allocator_equity` job and (b) the newest `derive_broker_dailies` job of each of the caller's keys that has `reconnected_at IS NOT NULL`. Scope by `auth.uid()` (`allocator_id = auth.uid()` and `api_key_id IN (SELECT id FROM api_keys WHERE user_id = auth.uid())`), no `last_error`, no `metadata`. `REVOKE ALL ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated;`. This is the standard hardening the CONTEXT asks for, and it is small enough for `rls-policy-auditor` to clear in one pass.
- Mapping to the two S8.4 copies: `failed` iff the newest relevant job is `failed_final` and was created at or after the change stamp; `failed_retry` is shown as pending (the queue is retrying); no job row yet counts as pending.

**`reconnected_at`.** Needed: reconnect NULLs `disconnected_at`, so without a new stamp the change time is unrecoverable. One nullable `timestamptz`, set by the reconnect RPC to the same `now()` as the enqueue, GRANTed `SELECT` to `authenticated`. No event table is required for S8.4 as specified, with one stated limit: a key keeps only its LATEST change, so "one line per change" collapses a disconnect followed by a reconnect inside one pending window to a single `reconnected` line. Record that as the accepted reading unless the founder wants every change listed (that would need an event table).

**C3 / OQ-2, the disappearance rule.** "Disappears when `computed_at` is later than the change's enqueue time" is unsound whenever the enqueue folded into a job that read the key set BEFORE the change and saves AFTER it (the Q4 residual window, plus every refusal exit before the C2 fix, plus the whole window before PR2 deploys). The sound shape is value-based: the compose writes into its payload the lifecycle watermark of the key rows it saved from (`max(disconnected_at, deleted_at, reconnected_at)` over the keys in its final tuple), and the note shows while a key's change stamp is later than that watermark. This needs: an optional field in the version-2 payload, in `refusal_payload` (`allocator_equity_derive.py:308`) as well as the curve payload (two writers), and a check that `extractTrustworthyDerivedSeries` / `derivedPayloadRejection` (`queries.ts:4637-4646`) tolerate an extra key. For `reconnected` use the stricter done-signal, "the key's `key_inputs:<id>` row (`allocator_equity_derived`, owner-readable) has `computed_at` later than `reconnected_at` AND the curve watermark covers it", because any unrelated compose that runs before the key's derive finishes would otherwise carry the new stamp while still using stale inputs.

**`{schedule time}` constant.** `scripts/prod-prober/cron-manifest.json:57-64` records job `derive-allocator-key-dailies` with `"schedule": "40 0 * * *"` [VERIFIED: Read]. The migration `20260717233529_allocator_equity_derived_surface.sql` registered it at 05:30 UTC; it was moved to `40 0 * * *` by hand on PROD (`CHANGELOG.md:9559`, `docs/runbooks/navmtm-chain-move-go-live.md:232`). The migration is NOT the source of truth for the current time; the manifest, re-captured from PROD, is. Put the constant in a new `src/lib/recompute-schedule.ts` (`DAILY_RECOMPUTE_CRON = "40 0 * * *"` plus a pure `nextDailyRecomputeDay(now)`), and pin it with a vitest that reads `scripts/prod-prober/cron-manifest.json` (existing readers of that file: `src/__tests__/prod-prober-wiring.test.ts`, `accounttruth-census.test.ts`) and fails when the manifest entry's schedule differs. Neither the copy nor the component may carry a time literal. The copy says the recompute "starts at" that time; the compose follows each key's derive epilogue minutes later, which the UI-SPEC wording ("starts at") already respects.

### Q11. SQL gate conventions, censuses, replay, linters

**Impersonating a user with no `SET ROLE`.** The convention (header of `supabase/tests/test_api_keys_account_identity.sql:79-82`): "Callers are impersonated the way test_api_key_delete_atomicity.sql does it: request.jwt.claims carries sub + role, and the SECURITY DEFINER RPCs read auth.uid(). No SET ROLE, so no role can leak past an aborted arm." Concretely `PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);` (`test_api_key_delete_atomicity.sql:~164`). `SET LOCAL ROLE authenticated` followed by a call to a function that role CAN execute is accepted (arm 6 of `test_api_key_flow_prices.sql` does it); it must NEVER be followed by a call to a function `authenticated` may not execute, and `GRANT <role> TO CURRENT_USER` is forbidden (CLAUDE.md interim operating rule: both kill the backend with signal 11). **Consequence for this phase:** the private helpers are revoked from `authenticated`, so the gate calls them only as the session owner (no `SET ROLE`) and asserts the denial with `has_function_privilege('authenticated', '<sig>', 'EXECUTE')`.

**Annotation format** (grammar in `scripts/mutation-runner/GRAMMAR.md`; markers count only at comment line start):
```sql
  -- RED-UNDER: <the human claim: what mutation makes THIS arm the first failure>
  -- RED-UNDER-M: {"arm":"KR-fold-running","apply":[{"kind":"edit","file":"supabase/migrations/<ts>_key_lifecycle_tombstone.sql","find":"<exact text, unique>","replace":"<mutated text>","occurrences":1}]}
  -- also: {"kind":"sql","stmt":"ALTER TABLE ... DROP CONSTRAINT ..."} and "neuter":[{"arm":"2"}] to silence an earlier arm
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql", ... ,"supabase/migrations/<ts>_key_lifecycle_tombstone.sql"]}
```
Copy the `RED-UNDER-SETUP` line from `test_api_keys_account_identity.sql:69` (it already carries fixtures 01, 15, 02, 03, 05, 07, 11, 20, 21, 24, 36, 04 and migrations through `20261126140500`) and extend it: append the new migration last; add `20260624120000` (per-key `csv_daily_returns`) and `20261029120000` (`api_key_nav_marks`) when the history-kept arms use them; add whatever `delete_allocator_api_key`'s body needs (`allocator_holdings` `20260420073003` and `allocator_equity_derived` `20260717233529` are already listed). Measure the list, do not guess it: `node scripts/mutation-runner/run.mjs --file supabase/tests/<new>.sql` (a narrowed DIAGNOSTIC run, never exits 0). The lane builds `api_keys` from FIXTURES, not migrations: `scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql:57-62` adds `exchange, is_active, sync_status, disconnected_at, last_sync_at`; `21-fixture-api-keys-credential-columns.sql` adds `api_secret_encrypted, passphrase_encrypted, dek_encrypted, nonce, kek_version`. The new migration's `DROP NOT NULL` and three CHECKs replay on that shape only if 03 and 21 precede it in the list (they do in the account_identity list).

**Existing gates that assert the HARD delete (all red after PR1 unless re-based in the same commit):**
| File | What it asserts today | Re-base to |
|---|---|---|
| `supabase/tests/test_api_key_delete_atomicity.sql` Part 1 | `pronargs = 2`, `has_function_privilege(... 'public.delete_allocator_api_key(uuid, boolean)' ...)`, `v_code LIKE '%hashtext(''alloc:'' ||%'`, `lock_timeout=3s`; Part 3 last-key cascade: after `delete_allocator_api_key(v_key1, true)` "no key and no holdings row remain" and the derived `equity_curve` / `key_inputs` rows are gone, another allocator's untouched | arity 3; Part 3 becomes tombstone shape + history kept + NO last-key wipe. No `RED-UNDER` markers, so it runs on `sql-tests` only, not in the mutation corpus. |
| `supabase/tests/test_api_key_flow_prices.sql` arm 6 (`:410-470`) | delete through `delete_allocator_api_key(v_ka, false)` then `count(*) FROM api_keys WHERE id = v_ka` = 0 and the price rows gone via FK CASCADE; twin edits `20261101120000` (`ON DELETE CASCADE` -> NO ACTION) | the "key is deleted" step uses a TRUE delete (`DELETE FROM public.api_keys WHERE id = v_ka` as the table owner, or the auth-user cascade) so the FK-cascade twin still bites; add a new arm that the RPC keeps the rows |
| `supabase/tests/test_api_key_nav_marks.sql` arm 6 (`:402-428`) | same shape for `api_key_nav_marks` ("the key is deleted the way the app does it") | same |
| `supabase/tests/test_api_keys_account_identity.sql` ACCT-j (`:364-387`) | "delete_allocator_api_key must succeed and leave the dependent with holder AND kind NULL" (the `ON DELETE SET NULL` action) | true delete for the SET NULL arm; the RPC path gets its own arm (a tombstone keeps `account_shared_with_api_key_id` pointing at it) |
| `supabase/tests/test_mt5_server_clock_readings.sql` (`:~647-690`) | `delete_allocator_api_key(v_ka, false)` "still erase the readings" through the cascade | true delete; RPC arm asserts the readings are KEPT |
| `src/__tests__/oneaccountonce-delete-sql-exec.test.ts` (`:260`, `:441`) | reads `fn("delete_allocator_api_key.sql")` and asserts it contains the name | regenerate with the snapshot |
| `src/__tests__/holdings-history-reader-census.test.ts` (`:234`) | census entry for `supabase/schema/functions/delete_allocator_api_key.sql` | update the expected symbols |
| `src/__tests__/audit-coverage.test.ts` (`:414`), `legacyretire-runbook-forms.test.ts` (`:466`) | name the function in lists | re-check, likely no change |
| `src/__tests__/delete-allocator-api-key-rpc.test.ts` | live-DB integration test of migration 069 semantics | rewrite to the tombstone contract |

**Re-based functions and the old twins ("migration overwrites", `scripts/mutation-floors.mjs:~2325-2340`).** The record there: plan 03 "RE-POINTED all 30 pre-existing edit-kind twins ... IN THE SAME COMMIT as the apply-list extension ... Split across two commits, up to 30 arms would have gone `no-red` against a body the new migration overwrites, and WAIVED_CEILING = 0 can absorb exactly none of them." Applied here:
- **9** `RED-UNDER-M` twins in `test_api_keys_account_identity.sql` edit `supabase/migrations/20261126140500_api_keys_venue_server_index.sql` (the reconnect refusal). The new migration re-bases `reconnect_allocator_api_key` AFTER it, so each such twin must be re-pointed at the new file in the same commit, and its `find` string must still exist exactly once there. Keep the reconnect block (`:105-162`) BYTE-IDENTICAL except for the lines you add, so no `find` needs rewriting.
- The 9 twins are arms `RECON-twin`, `RECON-ok`, `RECON-hist`, `RECON-tenant`, `RECON-other-exchange`, `RECON-server-other`, `RECON-server-null`, `RECON-server-keynull`, `RECON-server-same` (each edits the `IF v_venue_acct IS NOT NULL AND EXISTS (` refusal block, the `history_inclusion = NULL` line, or the server-wildcard line) [VERIFIED: `grep -o` over the file's `RED-UNDER-M` lines].
- **9** twins (`ACCT-h`, `-e`, `-i`, `-l`, `-m`, `-n`, `-o`, `-p`, `-j`) edit `20260925120000_api_keys_account_identity.sql`'s same-owner trigger and **16** edit `20260927180000_working_holder_rule_d18.sql` (`set_departed`, NOT re-based here because the helper is separate): unaffected as long as the link-trigger edit in THIS migration is to different functions (`check_strategy_api_key_ownership`, `enforce_strategy_keys_owner_coherence`). Do not re-base `set_departed_key_history_inclusion` or `enforce_api_keys_account_share_same_owner`.
- No existing annotated twin edits `20261104120000` (delete) or `20260422101911` (disconnect) [VERIFIED: `grep -c "RED-UNDER-M:.*<file>"` over `supabase/tests/*.sql` returned 0 for both].

**Censuses a new gate file moves (grep them all; the memory rule).** `ALL N ARMS EXECUTED (...)` sentinel at the foot of the file. Then: (1) `.github/workflows/ci.yml` anti-skip table (a contiguous, equally-indented block of `test_*.sql  N` rows; prose between rows reads as table GONE) plus the `SENTINEL_FLOOR` and `ARMS_FLOOR` sentences beside it, cross-checked by `src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts`; (2) `scripts/mutation-floors.mjs` `FILES_FLOOR` (`108` at HEAD), `ARMS_FLOOR` (`1250`, `:3651`) and `WAIVED_CEILING` (`0`, `:3769`), each raised ONLY to a measured full-run value (a full run took ~9 minutes in the last recorded measurement and the corpus has grown; the narrowed `--file` run enforces no floor); (3) `src/__tests__/mutation-runner-floors.test.ts` (stale-low ratchet and the `totalAnchored` prose-anchor count); (4) `src/__tests__/drift-check-scripts.test.ts` (references `SENTINEL_FLOOR`); (5) `scripts/lint-sql-gates.mjs` seven rules apply to the new file (handlers record only SQLSTATE/message/constraint and every probe runs after the handler's END, R1).

**How the local-stack lane replays the new migration.** `comm -23` of `supabase/migrations/*.sql` against `supabase/schema/baseline-carried-migrations.txt` is EMPTY at HEAD (baseline sha `055ff53cdbb3...`), so the new migration will be the ONLY replayed file: `scripts/local-stack/run.sh up` loads `supabase/schema/baseline.sql`, applies `migrations/*.sql` not in the marker, and writes a ledger row after each (CLAUDE.md DECISION F). A replayed migration that errors is FATAL. The marker is regenerated in the SAME commit as the re-dump (`supabase/schema/BASELINE.md`, `## Regenerating`), which is the pre-authorized post-apply re-dump PR, not PR1.

**Linters a migration PR must pass** (all hermetic, none needs a database): `node scripts/lint-migration-data-dependence.mjs` (DO-block guard refusal; the migration has no DO block), `node scripts/lint-migration-role-switch.mjs` (no `SET ROLE`, no `GRANT <role> TO CURRENT_USER`; plain GRANT/REVOKE are fine), `node scripts/lint-sql-gates.mjs` + `lint-app-guc.mjs` over `supabase/tests`, `npm run schema:functions:check` (CI workflow `sql-function-snapshot.yml`: a migration that changes a function body without regenerating `supabase/schema/functions/*.sql` FAILS, which answers the Claude's-Discretion question: **the regeneration lands in PR1**), `node scripts/baseline-content-drift-check.mjs` (re-based functions print a green sha-bound `awaiting-redump` row; a NEW function needs a `snapshot-only` row in `NAME_SET_RATCHET` in `scripts/dump-sql-functions.ts`, as the Phase 297 plan 01 row did, plus a `COMPARED_FLOOR` move; a CHANGED ARITY changes the name/arity identity used by that gate, so expect `disconnect_allocator_api_key/1` and `/2` and `delete_allocator_api_key/2` and `/3` rows; MEASURE with the script, do not predict), `migration-policy.yml` (backdate guard; the new timestamp must exceed `20261220120000`, and `origin/main` `78b99a19d` carries nothing newer under `supabase/migrations` [VERIFIED: `git diff --name-only HEAD origin/main -- supabase/migrations` empty]), and `npm run lint` including `scripts/check-planning-hygiene.ts`. **There is no `database.types.ts` drift gate** (Q5): regeneration is a PR2 discipline, so write it into the PR2 plan explicitly.

### Q12. UI files, shipped literals, and where the note mounts

`src/components/exchanges/AllocatorExchangeManager.tsx` (2292 lines at HEAD): `openDeleteConfirm` (`:1021`), `runDeleteChecks` (`:1031`), `handleDeleteKey` (`:1066`), `handleReconnect` (`:1173`), `renderDepartedHistory` (`:951`), the dialog (`:2074-2280`), the Disconnected section (`:~1900-2000`), state `deletingHard`/`cascadeHoldings` (`:724-728`), `canHardDeleteKey`/`managerOnly` (`:709-710`).
- **Literals S8.1 removes, with their shipped locations:** `DELETE_REMOVES_HISTORY_HEAD` (`:412`), `DELETE_REMOVES_HISTORY` (`:413`), `CASCADE_REMOVES_DERIVED_HISTORY` (`:432-433`), the checkbox label "Also delete {n} historical holding(s) from this key" and its two help lines (`:2181-2193`), the body sentence "We'll stop syncing this key. Your historical holdings stay available for audit and are reflected in past performance." (`:2100`), the manager body "This removes the key from your account. A strategy that uses it can no longer read its exchange." (`:2099`), the title `${managerOnly ? "Delete" : "Disconnect"} ${confirmVenue}?` (`:2095`), the button labels `Cancel` (`:2245`), `Disconnect` (`:2261`), `Retry` (`:513` in `KeyFeedsLine`, `:2220` in the dialog; note the row-level `Retry` at `:513` belongs to `KeyFeedsLine`, which the UI-SPEC does not rename: only the REMOVAL dialog's `Retry` becomes `Retry check`).
- **Left unspecified by the UI-SPEC (needs a call, OQ-5):** (a) `allocator-delete-manager-holdings` ("This key has {n} historical holdings from an allocator role, so it cannot be deleted from a manager account", `:2164-2168`) and `MANAGER_KEY_HAS_HOLDINGS_ERROR` / `OWNER_KEY_HAS_HOLDINGS_ERROR` (`:425`, `:430`) were true only because the holdings FK is RESTRICT and the cascade deleted history; after PR1 a delete of a key with holdings succeeds for every role. S8.1 says `Delete key` is offered "once the feeds and holdings reads have answered" (any count). Recommend removing both literals and the `deleteHoldingsCount === 0` gate in `offersDeleteKey` (`:2078`), and say so in the UI plan. (b) `StrategiesSection.tsx` (`DisconnectKeyConfirm`, `:~100-175`, its own body copy and `Disconnect` button, calls the same RPC) is not in S8; it inherits the recompute with no UI change. Recommend leaving its labels alone and recording that FQ-15 names only Profile → Exchanges.
- **Tombstone row (S8.5):** the Disconnected section needs `deleted_at` (add to `API_KEY_USER_COLUMNS_ARR`, `src/lib/types.ts:~1349-1380` `ApiKeyRow`-style type, the optimistic client row in `handleDeleteKey`), a heading that reads `Disconnected and deleted keys` when one exists, a `Deleted` badge, no `Reconnect` and no `Sync now` for a tombstone. `renderDepartedHistory` and `departed-history.ts` need no logic change (`isLiveKey` reads `is_active`, `sync_status`, `disconnected_at`, `departed-history.ts:93-99`; a tombstone is departed by the CHECK). `ownWindow` ends at `min(day of disconnected_at, last_returns_day)`, so a tombstone's `COALESCE(disconnected_at, now())` never extends a revoked key's history past its last returns day.
- **Registry:** `src/lib/degrade-warnings.ts` (1348 lines) already has `A-OWNER-RELOAD` ("Reload this page to see the latest status.", `:206-209`) and `A-CONTACT-CHECK` ("Use the contact form to have it checked.", link `contact`, `:143-147`), which the S8.4 copies end with. There is NO `RecomputeNote`, `allocation.recompute.*` id or `A-RECONNECT-TO-COUNT` at HEAD [VERIFIED: grep in `src`]; 288 produced only the spec. `formatDay` (`src/lib/utils.ts:158`) and `formatDayTime` (`:180`) exist.
- **Where the note mounts on My allocation:** `AllocationDashboardV2.tsx` renders `GlancePanel` at `:301` (Overview, "above the glance panel"); `HoldingsTabPanel.tsx` renders the Exposure section at `:~851` (`<section aria-label="Exposure"`), "above Exposure on Holdings". Under the key's row on Profile → Exchanges: beside `KeyFeedsLine` (`AllocatorExchangeManager.tsx:1833`, `:1957`). `RecomputeNote` is `role="status"`; the server-refusal sentence in the dialog is `role="alert"` and amber, never red (S8.3).
- Tests that must go RED on each removed literal before it is removed (UI-SPEC rule): `AllocatorExchangeManager.test.tsx` (and the strategies tests `StrategiesSection.disconnect.test.tsx`, `page.key-pill.test.tsx` for the row label), plus `e2e/` axe and reflow specs named in UI-SPEC § Responsive.

### Q13. Does anything here move an MT5 figure (P-12; 155.2 has NOT passed: `155.2-VERIFICATION.md` is `human_needed` in STATE)?

State per PR, plainly:
- **PR1 (migration):** no valuation, conversion, annualisation, anchor or return rule is touched, and no stored row is changed at apply time (the migration backfills nothing; no existing row gets `deleted_at`). It moves an MT5 owner's displayed figures only as a CONSEQUENCE OF THEIR OWN ACTION: a disconnect or delete now enqueues a compose (the requested KEY-01 effect), a delete no longer erases the key's history (today it does, via the `csv_daily_returns` cascade), and a reconnect enqueues a key-mode `derive_broker_dailies` for an MT5 key on demand. That last one is genuinely new on-demand behaviour for MT5: today a reconnect only requests a holdings poll through the UI and the nightly 00:40 UTC fan-out derives the key. It runs the SAME derive code under the SAME frozen rules. Recommend the orchestrator records "no MT5 figure moves by rule or at merge; owner-initiated actions recompute through unchanged code" and gets the founder's explicit nod on the reconnect-derive wording, because P-12's text ("no change that moves any MT5 figure") does not say whether a user-triggered recompute counts.
- **PR2 (backend):** the worker re-read changes WHEN a recompose runs, never how a figure is computed. No MT5 rule moves.
- **PR3 (UI):** copy, dialog and note only. No figure moves.

### Q14. The interim window (PR1 applied to PROD, PR2 and PR3 not yet live)

Nothing found breaks outright (no exception path reachable from shipped code); several things read wrong. [Method: read the shipped code paths; nothing was run against PROD or TEST.]
1. **Delete.** `handleDeleteKey` (`:1066-1100`) calls `delete_allocator_api_key` with `{p_api_key_id, p_cascade_holdings}`; the RPC now succeeds with return `0`, `setKeys(prev.filter(...))` hides the row. With the checkbox ticked the dialog TELLS the owner "Checked: holdings are permanently deleted and excluded from all historical metrics." and "...your allocator equity history built from it ... is deleted too." (`:2189-2204`). Both are now untrue. The window should be short; the report names it.
2. **The tombstone reappears** on the next load in the Disconnected section (its `disconnected_at` is set) WITH a `Reconnect` button. `handleReconnect` maps only `23505` to a specific line (`RECONNECT_ACCOUNT_ALREADY_CONNECTED`) and every other code to `RECONNECT_FAILED_HELPER` "Reconnect failed — try again" (`:1228-1243`). **Choose an ERRCODE for `KEY_DELETED` that is not `23505`.** Recommended `55000` (`object_not_in_prerequisite_state`), the code `KEY_NOT_DEPARTED` already uses (`20260927180000:185-186`); the shipped UI then shows the generic failure, which is honest enough.
3. **The KEY-03 refusal.** The shipped dialog answers `23503` as the holdings refusal: `OWNER_KEY_HAS_HOLDINGS_ERROR` ("This key still has allocator holdings tied to it. Tick the box to delete them too, or Disconnect to keep them.") or the manager variant, and re-runs `runDeleteChecks` for a non-manager (`:1089-1097`). Nothing is deleted; the sentence names the wrong reason. The shipped dialog also still OFFERS `Delete key` for a linked key (the feeds line is a warning only today). Accepted, because CONTEXT chose `23503` on purpose; PR3's `role="alert"` amber line replaces it.
4. **Managers.** `ApiKeyManager.tsx:604` lists `api_keys` with no `disconnected_at` or `deleted_at` filter and never reads `disconnected_at` at all (0 matches in the file). A deleted key stays on the manager's key list as an ordinary card until PR2 filters it (PR2 can only filter once `deleted_at` is in the projection). Its Update-password path then fails: the route read passes, the Python seam cannot decrypt a NULL, the user sees an error. Reads wrong, no crash. This is the strongest argument for keeping PR2 immediately behind PR1.
5. **Disconnect** works and now enqueues; there is no note until PR3.
6. **Worker.** The old worker (before PR2) loads tombstones through `_load_keys` (no new column needed), classes them departed, and keeps their `key_inputs` and series; a change landing mid-compose waits for the next run, today's behaviour, as CONTEXT records.
7. **`database.types.ts`** still says `api_key_encrypted: string`; no non-test code reads it back, so the stale type cannot throw.

## Common Pitfalls

### Pitfall 1: `CREATE OR REPLACE` with a new arity
**What goes wrong:** a second overload; every call is `42725` in SQL and `PGRST203` over PostgREST; the shipped UI's delete and disconnect both die at once.
**Why it happens:** `CREATE OR REPLACE` matches on argument types; a trailing defaulted parameter is a new signature. **How to avoid:** DROP the old arity and CREATE the new one in the same migration, re-pin both ACLs, and add a gate arm asserting `count(*) FROM pg_proc WHERE proname = ... AND pronamespace = 'public'::regnamespace` is exactly 1 per name. **Warning signs:** `pg_proc` shows two rows.

### Pitfall 2: Existing twins going `no-red`
**What goes wrong:** re-basing reconnect overwrites the text 9 existing twins mutate; the runner reports `no-red`, and `WAIVED_CEILING = 0` absorbs none. **How to avoid:** re-point them in the same commit (Q11). **Warning signs:** `ARMS_FLOOR regression` or a `no-red` row in `node scripts/mutation-runner/run.mjs`.

### Pitfall 3: The grant before the reader
**What goes wrong:** adding `deleted_at` to `API_KEY_USER_COLUMNS_ARR` before the GRANT is applied makes every owner-scoped `api_keys` select answer 42501. **How to avoid:** GRANT in PR1, projection in PR2 (Q9).

### Pitfall 4: The new function inherits `anon` EXECUTE
**What goes wrong:** `pg_default_acl` re-grants `anon`, `authenticated`, `service_role` on every CREATE; a private helper callable by the browser would let a user enqueue arbitrary jobs for any target. **How to avoid:** `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated;` on every helper, and a gate arm with `has_function_privilege` for each role.

### Pitfall 5: A stale curve clears the note
**What goes wrong:** C3. **How to avoid:** watermark or accept-and-record (OQ-2).

### Pitfall 6: Reading the raw tombstone state through `derivedCurveComputedAt`
**What goes wrong:** the note never shows, or never clears, after the only key is removed (refusal row, null stamp). **How to avoid:** expose the raw `derivedRow.computed_at` (Q10).

### Pitfall 7: Draft sweeps erase book history
**What goes wrong:** Q6. **How to avoid:** OQ-4.

### Pitfall 8: Direct REST DELETE bypasses everything
**What goes wrong:** C7. **How to avoid:** OQ-3.

### Pitfall 9: `set_departed_key_history_inclusion` stays refusing while a compose runs
**What goes wrong:** the card's own include switch on a tombstone row still answers `55006 HISTORY_RECOMPOSE_IN_PROGRESS` while a compose runs. That is unchanged and out of scope; the removal dialog's switch avoids it by riding the removal. The open TODO `[164.9.3.2.1-OQ1-DEPARTED-KEY-55006-DEFEATS-RETRY]` (`TODOS.md:441`) concerns `set_departed_key_history_inclusion` only, so **294 does NOT close it** unless a plan also moves that RPC onto the helper (not recommended). Do not delete it under V-4(b).

### Pitfall 10: A skip trailer in a commit or PR text
CLAUDE.md "CI gate integrity": never write the skip-CI tokens anywhere in a commit message or PR body, not even to deny them.

## Code Examples

### Delete, re-based (shape only; the planner writes the body and its comments)
```sql
-- Source: re-base of supabase/migrations/20261104120000_drop_allocator_equity_snapshots.sql:154-222
DROP FUNCTION public.delete_allocator_api_key(uuid, boolean);
CREATE FUNCTION public.delete_allocator_api_key(
  p_api_key_id        uuid,
  p_cascade_holdings  boolean DEFAULT false,   -- accepted and IGNORED (documented in COMMENT ON FUNCTION)
  p_history_inclusion text    DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
SET lock_timeout = '3s'
AS $$
DECLARE v_uid uuid := auth.uid(); v_owner uuid; v_deleted_at timestamptz; v_job uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('alloc:' || v_uid::text));        -- unchanged
  SELECT user_id, deleted_at INTO v_owner, v_deleted_at
    FROM public.api_keys WHERE id = p_api_key_id AND user_id = v_uid FOR UPDATE;   -- FOR UPDATE is new
  IF v_owner IS NULL THEN RAISE EXCEPTION 'delete_allocator_api_key: caller does not own api_key %', p_api_key_id
       USING ERRCODE = '42501'; END IF;
  IF v_deleted_at IS NOT NULL THEN RETURN 0; END IF;                         -- idempotent
  IF p_history_inclusion IS NOT NULL AND p_history_inclusion NOT IN ('include','exclude') THEN
    RAISE EXCEPTION 'HISTORY_INCLUSION_INVALID' USING ERRCODE = '22023'; END IF;
  IF public._api_key_feeds_strategy(p_api_key_id) THEN
    RAISE EXCEPTION 'KEY_LINKED_TO_STRATEGY' USING ERRCODE = '23503';        -- no strategy name in the message
  END IF;
  UPDATE public.api_keys SET deleted_at = now(), disconnected_at = COALESCE(disconnected_at, now()),
         is_active = false, api_key_encrypted = NULL, api_secret_encrypted = NULL,
         passphrase_encrypted = NULL, dek_encrypted = NULL, nonce = NULL,
         history_inclusion = COALESCE(p_history_inclusion, history_inclusion)
   WHERE id = p_api_key_id AND user_id = v_uid;
  v_job := public._enqueue_lifecycle_recompute('derive_allocator_equity', v_uid);
  RETURN 0;
END; $$;
REVOKE ALL ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) TO authenticated, service_role;
```
Notes for the planner: the message string of `KEY_LINKED_TO_STRATEGY` carries no strategy name (UI-SPEC S8.3 R9: a composite's name may belong to another tenant); `kek_version` stays; `sync_status` is left as is (CONTEXT `<keep or 'idle'>`: keep, because a tombstone's last status is evidence); `p_history_inclusion` is applied in the SAME statement so there is no race with the recompute.

### The parity pin for the link predicate
```ts
// src/__tests__/key-feeds-sql-parity.test.ts (new): seed one key with a single-key strategy, one with a
// composite member of an ARCHIVED strategy, one with neither; the SQL predicate and the /api/keys/feeds
// handler must report the same linked set.
```

## State of the Art

| Old approach | Current approach | When changed | Impact |
|--------------|------------------|--------------|--------|
| Delete = hard `DELETE` + holdings cascade + last-key wipe of the derived curve | Tombstone: credentials NULL, history kept | this phase | cascades never fire from the product path |
| Lifecycle change waits for the nightly compose | Enqueue in the same transaction | this phase | change visible within minutes; note says when |
| `set_departed_key_history_inclusion` refuses while a compose runs | lifecycle RPCs fold and promote instead | this phase | refusal stays only on the card's own switch |

**Deprecated/outdated:** the delete dialog's holdings checkbox and "deletes your history" copy; the `anon`-style direct delete as a product path.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `55000` is an acceptable SQLSTATE for `KEY_DELETED` and unmapped by every shipped client except the generic reconnect failure | Q14 | A mapped code would show a wrong sentence; low |
| A2 | A key keeps only its LATEST change on the note (one line per key) is the acceptable reading of "one line per change" | Q10 | founder may want every change; would need an event table |
| A3 | `extractTrustworthyDerivedSeries` tolerates an extra optional payload key | Q10 / OQ-2 | the watermark option needs a reader change first |
| A4 | Two-backend lock behaviour (FOR UPDATE vs FOR SHARE/KEY SHARE, EvalPlanQual re-check) behaves as the PG docs state under this repo's READ COMMITTED default | Q7 | a single-session gate cannot catch it; reviewed, not measured |
| A5 | No browser or other non-test code path depends on `authenticated` holding table DELETE on `api_keys` | OQ-3 | the REVOKE would break it; a grep of `src` found only service-role deletes and tests |
| A6 | Deleting an already-disconnected key still enqueues a compose (CONTEXT says delete enqueues) | Q3 | an unneeded recompose; harmless |
| A7 | The founder reads "an MT5 owner's own removal recomputing their book" as outside P-12 | Q13 | PR1 could be blocked until 155.2 |

## Open Questions (RESOLVED)

All six were resolved on 2026-12-20 in `294-CONTEXT.md` § "Resolved after research": OQ-1 → [C1, OQ-1]; OQ-2 → [C3, OQ-2]; OQ-3 → [C7, OQ-3]; OQ-4 → [C8, OQ-4]; OQ-5 → [UI]; OQ-6 → the "Identity columns ... are KEPT" line of § The tombstone. The text below is the question as researched, kept as lineage.

1. **OQ-1. The residual fold-into-running window (C1).**
   - What we know: "never refuse" is locked; the worker re-read narrows the window to the interval between the re-read and the upsert; a change landing there is lost to the nightly.
   - What's unclear: whether that is acceptable. Options: (a) accept and record (~ms); (b) the RPC, when it folds into a `running` job, also stamps a marker the worker's post-save step reads, and the worker enqueues one more compose if the stamp is newer than the row it saved (a self-healing follow-up, no refusal); (c) `mark_compute_job_done`-time requeue. Recommend (a) plus the C3 watermark, which makes the note truthful even in the window.
2. **OQ-2. S8.4's disappearance rule (C3).** Founder-approved text uses `computed_at`. Recommend telling the founder it is replaced by "the change is later than the watermark the saved figures were built from"; fallback is the approved rule plus the extended re-read, with the window recorded.
3. **OQ-3. Direct REST DELETE on `api_keys` (C7).** Options: (a) `REVOKE DELETE ON public.api_keys FROM authenticated, anon` (recommended; changes the pinned arm 4 of `test_api_keys_exchange_not_user_writable.sql` and its twin, needs `rls-policy-auditor` and `migration-reviewer`); (b) a `BEFORE DELETE` trigger exempting `quantalyze.sanitize_in_progress = 'on'` and FK-cascade depth; (c) accept it, recording that the tombstone is a product path and not a security boundary. (a) is the root-cause fix (Rule 6) and has no browser consumer.
4. **OQ-4. The two draft sweeps (C8).** Route the history-bearing case through the tombstone via a shared private helper, or refuse (leave the key): the refuse form keeps stored credentials of an abandoned draft indefinitely (a security regression against CLEAN-02's purpose); the tombstone form wipes credentials and keeps history but then lists a manager's abandoned key as a deleted key unless PR2 filters it. Recommend the tombstone form, only when the key has key-mode `csv_daily_returns` or `api_key_nav_marks` rows, with a true delete otherwise.
5. **OQ-5. UI details S8 leaves open** (Q12): removal of the manager-holdings refusal and the `deleteHoldingsCount === 0` gate; `StrategiesSection` label parity.
6. **OQ-6. Tombstones keep `venue_account_id` and the MT5 login** by CONTEXT decision (identity kept for the departed-history bound). The login is "an ACCOUNT NUMBER, not a credential" (`COMMENT ON COLUMN api_keys.venue_account_id`), and `sanitize_user` / account erasure still removes it. Record it in the delete dialog's honesty copy review, not a change.

## Project Constraints (from CLAUDE.md)

- **Which database am I on:** `supabase/.temp/project-ref` is linked to PRODUCTION. Never `supabase db push`, `db reset --linked`, `--project-ref`, `--db-url` from this checkout. Run the marker query before any write. This research ran nothing against PROD or TEST.
- **Migration lane:** a merge touching `supabase/migrations/**` applies to TEST, then auto-applies to PROD (no human stop since 2026-09-23); every review, `migration-reviewer` and `rls-policy-auditor` included, BEFORE the merge; a refused `apply-test` is answered by reverting the merge.
- **No data-reading `DO`-block guard** (`lint-migration-data-dependence`); **no role switch** (`lint-migration-role-switch`); the interim operating rule forbids `SET ROLE` followed by a call to a function the role may not execute, and `GRANT <role> TO CURRENT_USER`.
- **SQL gate integrity:** `FILES_FLOOR`/`ARMS_FLOOR`/`WAIVED_CEILING` read by symbol from `scripts/mutation-floors.mjs`; never restate numbers; `WAIVED_CEILING` stays 0.
- **CHANGELOG discipline:** every ship writes an entry, in the same commit as the VERSION bump, naming the TODOS entries closed; never run `npm version`; `VERSION` and `package.json` byte-equal.
- **TODOS.md holds open work only (V-4):** LOW/Info survivors are not booked; delete the entries a ship closes, in the same PR. 294 closes none that is named today (Pitfall 9).
- **No skip-CI tokens** in any commit or PR text.
- **Completion is historical:** verification files use `verified_at_sha` + `drift_subjects`, never `covered_digest`/`covered_files`; never list `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` in `drift_subjects`.
- **Never dispatch a `gsd-*` agent by hand**; run the workflow's dispatch step.
- **Design system:** read `DESIGN.md` before any UI decision (UI-SPEC already cites it).
- Memory rules that bind plans: pytest only from `analytics-service/`; mypy strict in every analytics-touching brief; "a new supabase/tests file or arm moves several censuses: grep them all"; money-math and data-integrity gates must be able to fail (neuter, RED, restore from a byte backup); no AI authorship attribution in commits.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| psql, pg_ctl, initdb | pg-lane, mutation runner, probes | yes | 18.6 | none needed |
| Node | vitest, linters, mutation runner | yes | v24.24.0 | none |
| Python | analytics-service pytest and mypy | yes | 3.14.3 | none |
| Docker Desktop | local-stack lane (`sql-tests`, `frontend-local-stack`) | installed (`docker info` answers), nothing running | 29.9.2 client | pg-lane covers every `RED-UNDER-M` arm without Docker; the local-stack lane runs in CI. If used, stop the stack and clean up afterwards (memory rule). |
| Supabase test MCP | read-only TEST checks | no (connect timed out) | — | not needed; never write to shared TEST |

**Missing dependencies with no fallback:** none.

## Validation Architecture

`workflow.nyquist_validation` is `true` in `.planning/config.json` (read this session).

### Test Framework
| Property | Value |
|----------|-------|
| Frameworks | vitest (`vitest.config.ts`), pytest (`analytics-service/`, run from that directory only), SQL gate files run by `psql -v ON_ERROR_STOP=1` on the local-stack lane (CI `sql-tests`) and by the pg-lane mutation runner |
| Config files | `vitest.config.ts`, `analytics-service/pyproject.toml`/`pytest` config, `scripts/mutation-runner/run.mjs`, `scripts/mutation-floors.mjs` |
| Quick run | `npx vitest run <file>`; `cd analytics-service && pytest tests/test_derive_allocator_equity_job.py -x`; `node scripts/mutation-runner/run.mjs --file supabase/tests/<gate>.sql` (narrowed diagnostic) ; `bash scripts/pg-lane/run.sh --workdir <dir> --apply <fixtures+migrations> --gate <gate>.sql` |
| Full suite | `npm test`; `npm run typecheck`; `npm run lint`; `cd analytics-service && pytest && mypy`; `node scripts/mutation-runner/run.mjs` (full, ~9 min); `npm run schema:functions:check` |

### Phase Requirements → Test Map
| Req | Behaviour | Test type | Automated command | File exists? |
|-----|-----------|-----------|-------------------|--------------|
| KEY-01 | disconnect and delete enqueue exactly one in-flight `derive_allocator_equity` in the same transaction; fold into pending/running with no 55006; sole `failed_retry` promoted, no twin; queue race retried once then named error and the action rolled back | SQL gate (arms KR-fresh, KR-fold-pending, KR-fold-running, KR-failed-retry-reuse, KR-failed-retry-beside-pending, KR-race-once, KR-race-twice) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_key_lifecycle.sql` | no, Wave 0 |
| KEY-01 | reconnect enqueues `derive_broker_dailies` (api_key scope) | SQL gate (KR-reconnect-key-scope) | same | no, Wave 0 |
| KEY-01 | no trigger enqueues; a worker `sync_status` write enqueues nothing | SQL gate (KR-no-trigger) | same | no, Wave 0 |
| KEY-01 | worker re-reads lifecycle columns before every save, including refusal exits; a sibling `sync_status` churn does not recompose | pytest | `cd analytics-service && pytest tests/test_derive_allocator_equity_job.py -x -k lifecycle` | extend `:1618` |
| KEY-01 | the note's state, watermark and schedule constant | vitest | `npx vitest run src/lib/recompute-schedule.test.ts "src/app/(dashboard)/allocations/components/RecomputeNote.test.tsx"` | no, Wave 0 (PR2/PR3) |
| KEY-01 | schedule constant equals the prober manifest | vitest | `npx vitest run src/__tests__/recompute-schedule-pin.test.ts` | no, Wave 0 (PR2) |
| KEY-02 | tombstone shape (5 credential columns NULL, `deleted_at` set, `is_active` false, `disconnected_at` set, identity columns kept) | SQL gate (KD-tombstone-shape) | run runner `--file` | no, Wave 0 |
| KEY-02 | history kept: `csv_daily_returns`, `api_key_nav_marks`, `key_inputs`, holdings rows all still there; no last-key wipe | SQL gate (KD-history-kept, KD-no-last-key-wipe) | same | no, Wave 0 |
| KEY-02 | CHECKs refuse a revived tombstone (`is_active` true, `disconnected_at` NULL, credentials written) | SQL gate (KD-check-*, three arms, each `sql` twin drops its constraint) | same | no, Wave 0 |
| KEY-02 | reconnect of a tombstone raises `KEY_DELETED`; disconnect returns false; `set_departed_key_history_inclusion` works on a tombstone | SQL gate (KD-reconnect-refused, KD-disconnect-noop, KD-history-switch) | same | no, Wave 0 |
| KEY-02 | the include argument is applied in the same transaction; invalid raises 22023 | SQL gate (KD-include-arg) | same | no, Wave 0 |
| KEY-02 | account erasure still removes a tombstone and its holdings, history and marks (real `sanitize_user` and `auth.users` paths) | SQL gate (KD-erasure) | same | no, Wave 0 |
| KEY-02 | tombstone readers: `departed-history` treats a tombstone as departed, key list shows the Deleted row, manager list hides it, rotate-secret refuses | vitest | `npx vitest run src/lib/departed-history.test.ts src/components/exchanges/AllocatorExchangeManager.test.tsx` | extend |
| KEY-03 | delete of a key linked via `strategies.api_key_id` or any `strategy_keys` row (any strategy status) raises 23503 `KEY_LINKED_TO_STRATEGY`, row untouched, for allocator, both and manager callers; disconnect still works | SQL gate (KD-linked-single, KD-linked-composite, KD-linked-all-roles) | same | no, Wave 0 |
| KEY-03 | linking a tombstone is refused by BOTH triggers; unrelated UPDATE of an existing `strategy_keys` row is not newly refused | SQL gate (KD-link-tombstone-strategies, KD-link-tombstone-strategy-keys, KD-link-unrelated-update) | same | no, Wave 0 |
| KEY-03 | SQL predicate equals `/api/keys/feeds` | vitest + live lane | `npx vitest run src/__tests__/key-feeds-sql-parity.test.ts` | no, Wave 0 (PR2) |
| KEY-03 | dialog hides `Delete key`, shows the three S8.3 forms, amber `role="alert"` on a server refusal | vitest | `npx vitest run src/components/exchanges/AllocatorExchangeManager.test.tsx` | extend (PR3) |

**RED/GREEN protocol (PROOF-01 / V-2) for every gate arm and every vitest/pytest pin:** (1) `cp` the file under test to a byte backup; (2) neuter or revert the production line the arm protects (named in its `RED-UNDER:` prose; for SQL arms the `RED-UNDER-M` edit is applied by the runner itself); (3) see RED with the NAMED arm as the FIRST failure; (4) restore from the backup with `cp` and prove `cmp` equal; (5) see GREEN. Never `git checkout`, `restore` or `stash` over uncommitted work. The removed UI literals each get a test that goes RED on the literal before it is removed (Rule 9).

### Sampling Rate
- **Per task commit:** the narrowed runner for the touched SQL gate, or the single vitest/pytest file.
- **Per wave merge:** `npm run lint`, `npm run typecheck`, `npm test`, `cd analytics-service && pytest -q && mypy`, `npm run schema:functions:check`, `node scripts/baseline-content-drift-check.mjs`.
- **Phase gate:** a FULL `node scripts/mutation-runner/run.mjs` on a clean tree at the final SQL bytes (its measured arm and file counts raise the floors), the full CI aggregate green and BOUND TO THE HEAD SHA with the expected check count, and migration-reviewer and rls-policy-auditor clean before PR1 merges.

### Wave 0 Gaps
- [ ] `supabase/tests/test_key_lifecycle.sql` (and a second file if arms exceed one file's readability) with `RED-UNDER-SETUP`, sentinel `ALL N ARMS EXECUTED`; covers KEY-01..03.
- [ ] Re-base the five existing SQL gate files and the four `src/__tests__` files listed in Q11, twins re-pointed in the same commit.
- [ ] `analytics-service/tests/test_derive_allocator_equity_job.py`: lifecycle-recheck arms.
- [ ] `src/lib/recompute-schedule.ts` + pin test; `src/__tests__/key-feeds-sql-parity.test.ts`; `RecomputeNote` and its tests.
- [ ] Census edits: `ci.yml` anti-skip table, `mutation-floors.mjs`, `NAME_SET_RATCHET`, `COMPARED_FLOOR`, `mutation-runner-floors.test.ts`.
- [ ] No framework install needed.

## Security Domain

`security_enforcement` is not set to false (absent = enabled).

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | unchanged |
| V3 Session Management | no | unchanged |
| V4 Access Control | **yes** | `auth.uid()` ownership check in every RPC; link triggers carry tombstone check; private helpers revoked from every API role; status read scoped by `auth.uid()`; direct DELETE decision (OQ-3); `FOR UPDATE` row lock |
| V5 Input Validation | yes | `p_history_inclusion` validated to `include`/`exclude`/NULL (22023); no free text reaches SQL |
| V6 Cryptography | yes | credentials wiped to NULL (no re-encryption path); never hand-roll; KEK rotation must skip tombstones |
| V7 Error Handling / Logging | yes | `KEY_LINKED_TO_STRATEGY` carries NO strategy name (ADR-0020 least disclosure, R9); operator race string never surfaced |
| V8 Data Protection | yes | GDPR export denylist already includes new columns; erasure gate; MT5 login retained per CONTEXT (OQ-6) |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Browser enqueues arbitrary compute jobs | Elevation | helper revoked from `PUBLIC, anon, authenticated`; gate asserts all four roles |
| Cross-tenant enqueue via `p_allocator_id` | Spoofing | helper takes the id from `auth.uid()` inside the RPC, never from a parameter of a public function |
| Existence oracle through error text | Information disclosure | constant message, no id, no name (copy the `published composite` guard's discipline) |
| Revived tombstone re-credentialed | Tampering | reverse CHECK + route pre-check + seam decrypt |
| Concurrent link to a key being deleted | Tampering | `FOR UPDATE` + locking read in both link triggers |
| Credential material left after "delete" | Information disclosure | five columns NULL by CHECK; no other table stores credentials (only `verification_requests_legacy`, which is unrelated) [VERIFIED: grep of `baseline.sql` for `*_encrypted` columns] |

## Sources

### Primary (HIGH confidence)
- Repo files read this session at `85c903cb1` (line ranges cited inline): `294-CONTEXT.md`, `294-UI-SPEC.md`, `.planning/REQUIREMENTS.md`, `.planning/research/ARCHITECTURE.md` §3-4, `supabase/migrations/20261126140500_api_keys_venue_server_index.sql:140-171`, `20261104120000_drop_allocator_equity_snapshots.sql:150-224`, `20260927180000_working_holder_rule_d18.sql:180-190,422-428`, `20260422101911_api_keys_disconnected_at.sql:56-107`, `supabase/schema/baseline.sql:14700-14745,20982-20985`, `scripts/prod-prober/cron-manifest.json:56-64`, `analytics-service/services/job_worker.py:20523-20640,22474-22535`, `src/app/api/keys/feeds/route.ts:74-124`.
- Generated function snapshots in `supabase/schema/functions/` (`_enqueue_compute_job_internal.sql`, `_record_enqueue_dedup.sql`, `enqueue_compute_job.sql`, `enqueue_derive_broker_dailies_for_allocator_keys.sql`, `check_strategy_api_key_ownership.sql`, `enforce_strategy_keys_owner_coherence.sql`, `enforce_api_keys_published_composite_integrity.sql`, `swap_account_slot.sql`, `cleanup_abandoned_wizard_drafts.sql`, `delete_api_key_if_unreferenced.sql`).
- pg-lane probe 2026-12-20 on PostgreSQL 18.6 (the `42725` ambiguity).
- [PostgreSQL docs: Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html) (row-level lock conflict table).
- [PostgreSQL docs: Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html) (Read Committed re-evaluation of `WHERE` after a lock wait).

### Secondary (MEDIUM confidence)
- Repo comments quoted as citations where noted (`insert_api_key` PGRST203 comment, `set_departed_key_history_inclusion` race comments).

### Tertiary (LOW confidence)
- Two-backend interleavings: REASONED, NOT MEASURED, as the repo's own convention words it.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, no new package.
- Architecture: HIGH on the lifecycle/tombstone/trigger/grant facts (read at HEAD); MEDIUM on the S8.4 data design (C3 changes an approved rule).
- Pitfalls: HIGH for the pin and overwrite hazards (measured by grep and a probe); MEDIUM for concurrency.

**Research date:** 2026-12-20
**Valid until:** 2026-12-27 (fast-moving: PR #1542 landed during research, other v1.25 phases touch the same files; re-measure the twin counts, the censuses and the migration timestamp at plan time)



