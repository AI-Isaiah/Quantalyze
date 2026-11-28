# Phase 224: DEADLEFTOVERS - Research

**Researched:** 2026-11-28 (worktree `quantalyze-wt-224`, branch `gsd/phase-224-deadleftovers`, HEAD = `origin/main` `a407333d4` + the CONTEXT commit)
**Domain:** dead-code and dead-schema removal across Python worker, Next.js app and Postgres (two-PR order, one auto-applying migration)
**Confidence:** HIGH for the in-repo census (every claim below was read or run this session); MEDIUM for cross-branch collisions (open branches move); LOW/none for PROD runtime state (not touched, CONTEXT holds those measurements)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Shipping order (two PRs)
- PR-1 removes code only: every Python and TS reader or writer of the items below, and their tests. No migration. It ships, merges and is confirmed deployed (Railway and Vercel) before PR-2 merges. — **Reversibility:** costly — a migration auto-applies to PROD on merge with no human gate, while the worker deploys later, so a column or table drop that lands before the code stops reading it breaks live reads.
- PR-2 carries the one migration. Its timestamp sorts after the PROD ledger tip and after every open phase's migration (at discuss time Phase 257's `20261128120000`, PR #1419), and it merges after those. It re-bases any CREATE OR REPLACE on the latest definition across all migrations.

#### DEAD-01: get_admin_compute_jobs
- The migration drops `get_admin_compute_jobs` by its exact signature, taken from `pg_proc` on PROD and TEST (every overload). Its `supabase/schema/functions/` file, its `database.types.ts` entry and its test arms go in PR-2. Comments that cite it as lineage (for example `route.ts`) may stay as lineage, and the `audit-coverage.test.ts` example string is changed to a function that exists.

#### DEAD-02: the retired compute_analytics kind
- The migration deletes the `compute_job_kinds` row `compute_analytics` and removes the kind from `compute_jobs_kind_check` and `compute_jobs_kind_target_coherence`. PROD and TEST both hold zero rows of the kind, so the FK permits it. The migration contains no data-reading DO-block guard (repo lint), so the zero-row precondition is the measurement above, re-taken immediately before PR-2 merges.
- Every test fixture that inserts a `compute_analytics` row (SQL corpus, Python live tests, TS mocks) moves to a live strategy-scoped kind that keeps the test's meaning, and TS kind lists (`src/lib/compute-state.ts` and friends) drop it. The SQL gate that asserted the kind is still in the CHECK (`test_compute_analytics_kind_retired.sql`) is rewritten to assert it is gone from the registry and both CHECKs.
- `poll_positions`: untouched (F-8). The CHANGELOG names F-8 as the reason.

#### DEAD-03: Phase 176 inert TS leftovers
- `managerSideKeyIds`, `excludedManagerSide` and the `"legacy"` `equityCurveSource` value are deleted with their tests. Before narrowing `equityChartWidgetDataSchema`'s enum, the planner checks whether any persisted or cached JSON (database rows, Next cache) can still carry `"legacy"`; if any can, the parse must still accept it rather than throw.

#### DEAD-04: the reconstruct cap and marker machinery and the crawl's orphans
- Every item in `[176-RECONSTRUCT-CAP-MARKER-INERT]` is re-measured at HEAD before planning its deletion, because the entry's list is stale. Rule: an item with no caller is deleted; an item with a live caller stays and is recorded with its caller.
- Delete (PR-1, code): the ten cap and marker helpers, `_capture_history_reconstruct_capped`, `report_orphaned_capped_reconstructs` and its watchdog call, `TIMEOUT_PER_KIND`'s two retired-kind entries and the `main_worker` override, the TS `reconstructCappedKeyIds`, `historyReconstructFailed`, `RECONSTRUCT_JOB_KIND`, the Python and TS twin tests, and `test_the_d04_inert_helpers_stay` (retired or rewritten to pin the removal).
- Drop (PR-2, migration): `api_keys.history_reconstructed_at`, `api_keys.history_reconstruct_attempts`, their CHECK and column grants, and `backfill_api_keys_history_reconstructed_at`. The 3 marker values and 2 attempt counts on PROD belong to a job kind that no longer runs and have no reader once PR-1 is deployed. — **Reversibility:** one-way — a column drop loses those 5 values; the ROADMAP books these columns for removal by name.
- `services/trade_read_store.py`: deleted with `main_worker`'s `purge_expired` call (PR-1); its tables `allocator_trade_reads` and `allocator_trade_read_windows` (0 rows on PROD) are dropped in PR-2. — **Reversibility:** one-way — table drop; both are empty.
- `services/okx_bills_chain.py` and `services/okx_opening_balance.py` STAY: `scripts/walletoffset_probe.py` (the named action of open `[184-BINANCE-SFOX-OFFSET-WAIT]`), `scripts/derivegaps_probe.py` and `scripts/okx_chain_record.py` import them. Individual functions in them with no caller at all are deleted.
- The no-caller helpers (`perp_quote`, `sort_events_stable`, `is_price_gap_holding`, `close_on_or_before`, `gap_holds_the_day`) are deleted if the re-measure at HEAD, and again on the rebased tree before ship, still finds no caller outside their own tests.
- The `compute_job_kinds` rows `reconstruct_allocator_history` and `refresh_allocator_equity_daily` STAY in this phase, with their CHECK entries. PROD holds 64 terminal history rows of those kinds, the FK forbids deleting the kind rows while they exist, and this phase deletes no job history (standing rules: never delete queue history; keep data). Retention removes the `done` rows 30 days and the `failed_final` rows 90 days after creation, so the last row ages out by about 2027-01-21. A new dated TODOS entry owns removing the two kind rows, their CHECK entries and their two partial unique in-flight indexes after that date. — **Reversibility:** costly — the alternative, deleting 64 history rows in a migration, cannot be undone; waiting can be.

#### DEAD-05: generated types
- Decision recorded: `src/lib/database.types.ts` is a hand-curated partial declaration (84 functions), not a full regeneration target, so no regeneration step is added. A static vitest gate asserts that every function declared under `Functions` has a file in `supabase/schema/functions/`, which every migration PR already updates. The gate goes RED today on `create_allocator_connected_strategy`, whose declaration is removed. The decision is written in the file's header comment and in the gate. No workflow file grows.

#### Decided autonomously
- [DEAD-02] Q: 'Rewrite _enqueue_compute_job_internal to drop its compute_analytics guard?' → Selected: 'No; the FK now rejects the kind, and re-basing two overloads of the hottest enqueue function for a dead-branch removal is risk with no gain. The guard comment is updated only if the planner finds a gate that requires it.' — cheap to undo: a later migration can remove the branch.
- [Census] Q: 'How is PROOF-01's census of cron.job and RPC callers recorded?' → Selected: 'Full-text match on cron.job.command, pg_proc.prosrc and pg_views on PROD and TEST, plus a repo grep, pasted verbatim in the PR-2 plan SUMMARY.' — cheap to undo: a read-only record.
- [Scope] Q: 'How are write scopes listed while Phases 252, 257 and 259 edit job_worker.py and closed_sets.py?' → Selected: 'By symbol, and caller greps re-run on the rebased tree before each ship.' — cheap to undo: planning convention.

### Claude's Discretion
- How many plans, and their waves, inside the two-PR order above.
- Which live kind each moved test fixture uses, provided the test still means what it meant.

### Deferred Ideas (OUT OF SCOPE)
- Removing the `reconstruct_allocator_history` and `refresh_allocator_equity_daily` kind rows, CHECK entries and in-flight indexes once retention has emptied them (about 2027-01-21): a new dated TODOS entry.
- Removing the `compute_analytics` guard branch from `_enqueue_compute_job_internal` (see Decided autonomously).

Out of scope by ROADMAP: `enqueue_poll_positions_for_all_strategies` and its `daily_enqueue_tick` caller (founder ruling F-8, 2026-11-23). Not touched, not edited, not re-based.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| DEAD-01 | `get_admin_compute_jobs` gone from TEST and PROD, no caller/test/census names it | One overload only: `public.get_admin_compute_jobs(integer, integer, text, text, text)`; census of every file naming it in section 3.1; DROP precedent `20261104120000_drop_allocator_equity_snapshots.sql` |
| DEAD-02 | `compute_analytics` registry row and both CHECK entries removed after a zero-row PROD count | Latest CHECK definitions = `20261026120000_okx_archive_rebuild.sql`; full list of fixtures and TS lists in section 2; three hidden parity gates (status-bridge drift, display-labels, restore refdata audit) in Pitfalls 1-3 |
| DEAD-03 | `managerSideKeyIds`, `excludedManagerSide`, `"legacy"` deleted with tests | Consumer and test inventory in section 5; no persisted or cached carrier of `"legacy"` (Section 5.3) |
| DEAD-04 | cap/marker/crawl orphans removed or given a live caller; `test_the_d04_inert_helpers_stay` retired | Caller census at HEAD (section 1); TS side is larger than the entry lists (section 1.5); `okx_chain_record.py` is itself callerless (Pitfall 9) |
| DEAD-05 | `database.types.ts` declares no function the schema lacks; maintenance method written down | Exactly one mismatch today (`create_allocator_connected_strategy`); gate design and location in section 6 |
</phase_requirements>

## Summary

The phase is a removal across three layers, and the repo's own gates make the removal order stricter than CONTEXT's two-PR sketch alone implies. Four findings change the plan shape and are listed first because they are not in CONTEXT.

1. **The migration cannot `DELETE FROM compute_job_kinds` as written.** `scripts/extract-reference-inserts.mjs --audit` (CI step at `.github/workflows/ci.yml:1522`) refuses any top-level or DO-body DELETE on a table that an allowlist INSERT entry fills, and `public.compute_job_kinds` is such a table. I reproduced it: with a one-line probe migration added to a scratch copy of the migrations directory, the audit printed `REFUSED 20261201000000_probe_delete.sql:1 [public.compute_job_kinds]: a top-level DELETE on a table the replay fills, and C5 replays UPDATE only` and exited non-zero. Needs a decision before planning (Open Question 1).
2. **Three vitest/pytest parity gates tie the TS kind lists to the newest CHECK in the migrations**, so `FACTSHEET_CHAIN_KINDS` and `COMPUTE_JOB_KIND_LABELS` must change in PR-2 (the migration's PR), not PR-1, or existing tests go RED in PR-1. A fourth floor (`kinds.size >= 10`) goes RED in PR-2 unless lowered to 9.
3. **Floors and census pins move with every deleted gate or test.** Deleting the two SQL gates moves `FILES_FLOOR` 101 to 99 and `ARMS_FLOOR` 1134 to 1099; `ci.yml` `SENTINEL_FLOOR=42`/`ARMS_FLOOR=627`, `COMPARED_FLOOR=151`, `len(TIMEOUT_PER_KIND) == 16`, and the live-DB roster floor `9` all move. Each is pinned in both directions by a test.
4. **The gate `dump-sql-functions.ts --check` is RED at HEAD** (stale `NAME_SET_RATCHET` row for `enforce_api_keys_insert_writer_fence`), and the workflow path-filters on `supabase/**`, so PR-2 will run it. Whoever touches migrations first must delete that row.

**Primary recommendation:** ship PR-1 as code-and-test deletion only (Python + TS DEAD-03/04 + the non-parity-pinned parts of DEAD-02, plus the DEAD-05 gate and the one `database.types.ts` function removal), then PR-2 as one migration + the schema-side census moves + the parity-pinned TS lists, with the registry-row removal method decided first (Open Question 1).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Drop dead RPC / tables / columns / kind row | Database | CI gates (census, floors) | One auto-applying migration; the schema snapshot and census pins follow it |
| Stop reading dropped columns (`api_keys` select list, zod schema) | Frontend Server (Next.js SSR, `getUserApiKeys`) | Browser (types only) | PostgREST select list in `src/lib/constants.ts` fails the whole read if a selected column is gone |
| Retire cap/marker watchdog, trade-read purge | Worker (analytics-service, Railway) | Database (tables) | `main_worker` watchdog loop calls both; worker deploys on its own path |
| Kind-list parity (TS vs CHECK) | Test layer | Database (CHECK is the authority) | Parity tests read the migration text; the CHECK is truth |
| `database.types.ts` vs schema | Test layer (new vitest gate) | `supabase/schema/functions/` snapshot | Snapshot is regenerated and gated by `dump-sql-functions.ts --check` |

## Standard Stack

No new packages are installed by this phase. Existing tooling only.

### Core
| Tool | Version | Purpose | Why Standard |
|------|---------|---------|--------------|
| vitest | ^5.0.3 [VERIFIED: package.json] | TS gates and updated tests | repo test runner (`npm test` = `vitest run`) |
| pytest + mypy strict | repo `.venv` | Python tests and type gate | CI python job: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` [VERIFIED: .github/workflows/ci.yml:4746] |
| `scripts/mutation-runner/run.mjs` + `scripts/pg-lane/run.sh` | repo | RED-UNDER proof of SQL gates on a throwaway cluster | the established SQL-gate oracle |
| `scripts/dump-sql-functions.ts` | repo | regenerates/gates `supabase/schema/functions/` | `npm run schema:functions` / `:check` |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| New regeneration step for `database.types.ts` | static gate (decided) | CONTEXT decision; no workflow file grows |
| `DELETE` of the registry row | keep row, remove from CHECKs only | see Open Question 1 |

**Installation:** none.

## Package Legitimacy Audit

No external packages are added, upgraded or removed. Not applicable.

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram (what flows where, and what the two PRs cut)

```
sync_trades/derive jobs ──► compute_jobs table ◄── claim RPCs ◄── worker dispatch (job_worker.dispatch)
                               │  kind FK ──► compute_job_kinds (registry)      │ stub for the 2 retired 176 kinds STAYS
                               │  CHECK compute_jobs_kind_check / _target_coherence (lists kinds)
                               ▼
        PR-2 migration: removes `compute_analytics` from registry + both CHECKs

main_worker.watchdog_loop ──► watchdog_tick
        ├─► report_orphaned_capped_reconstructs ─► compute_jobs(kind=reconstruct_allocator_history)   [PR-1 deletes]
        ├─► sweep_expired_trade_reads ─► trade_read_store.purge_expired ─► allocator_trade_reads(+_windows) [PR-1 deletes, PR-2 drops tables]
        └─► page_readmit_exhaustions (stays)

Next.js getMyAllocationDashboard ─► getUserApiKeys(select API_KEY_USER_COLUMNS incl. history_reconstruct*)  [PR-1 stops selecting; PR-2 drops columns]
        ├─► reconstructCappedKeyIds / readReconstructInFlightKeyIds ─► historyReconstructFailed (no UI reader)  [PR-1 deletes]
        └─► equityCurveSource ("derived"|"legacy") ─► EquityChart provenance label

CI census gates read migration TEXT: status-bridge-side-kinds-drift, display-labels, restore refdata --audit,
dump-sql-functions --check, baseline-content-drift, mutation floors, ci.yml anti-skip table
```

### Recommended PR split (inside CONTEXT's order)

| Item | PR-1 (code only) | PR-2 (migration) |
|------|------------------|------------------|
| Python cap/marker/trade_read/orphan helpers + tests | yes | - |
| TS `reconstructCappedKeyIds`, `historyReconstructFailed`, constants, the two column names in `API_KEY_USER_COLUMNS_ARR`, zod/type fields, tests | yes | - |
| TS `database.types.ts` api_keys columns, `get_admin_compute_jobs` entry | no (types must match the DB at merge) | yes |
| `create_allocator_connected_strategy` types entry + DEAD-05 gate + header comment | yes | - |
| DEAD-03 TS deletions | yes | - |
| SQL fixtures that insert `compute_analytics` (move to a live kind) | yes (they work on both lanes; keeps PR-2 small) | - |
| `FACTSHEET_CHAIN_KINDS`, `COMPUTE_JOB_KIND_LABELS`, `compute-state.ts` private `COMPUTE_JOB_KINDS`, `status-bridge-side-kinds-drift` floor 10 to 9 | **no** (Pitfall 2) | yes |
| The migration, its down file, its gate, floors/census, schema snapshot files | - | yes |
| Dated TODOS entry for the two 176 kind rows (due about 2027-01-21), deletion of the 5 closed entries, CHANGELOG | in the PR that closes each | yes |

### Anti-Patterns to Avoid
- **Moving a parity-pinned TS kind list in PR-1.** The CHECK still has the kind until PR-2.
- **Editing `scripts/extract-reference-inserts.mjs` or the allowlist to wave a DELETE through** without a decision: its header calls that "normalising the hazard".
- **A data-reading DO-block self-verify** (`scripts/lint-migration-data-dependence.mjs` refuses R1-R4, no opt-out). Verify by catalogue only: `to_regprocedure`, `to_regclass`, `pg_get_constraintdef`, `information_schema.columns`.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| "No production string names a dropped object" | a new scanner | extend `DROPPED_OBJECTS` in `analytics-service/tests/test_legacy_table_not_named.py` (git ls-files + AST string scan, docstrings excluded) | Phase 176 precedent for exactly this class; PostgREST names reach PROD at run time, not in CI |
| Function snapshot / baseline name-set handling after a DROP | manual edits | `npm run schema:functions` plus dated `baseline-only` rows in `NAME_SET_RATCHET` (`scripts/dump-sql-functions.ts`) | Precedent `ce9014d4e` (PR #1185) |
| Rollback file | hand-written from memory | copy `supabase/migrations/down/20261104120000-rollback.sql` shape (precondition DO, recreate empty, catalogue verify, ledger-row warning) | Convention; 775-line precedent |
| TEST/PROD census | ad-hoc query | PG word-boundary regex `\mcompute_analytics\M` over `cron.job.command`, `pg_proc.prosrc`, `pg_views` | a plain `LIKE '%compute_analytics%'` matches the live cron command at `scripts/prod-prober/cron-manifest.json:145`, which contains `'compute_analytics_from_csv'` |

**Key insight:** every object in this phase is pinned by at least one census or parity test that reads migration or source TEXT. The risk is not the deletion, it is the number of pins that must move in the same commit.

## Runtime State Inventory

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | PROD `api_keys`: 3 keys with `history_reconstructed_at`, 2 with `history_reconstruct_attempts > 0` (CONTEXT); `allocator_trade_reads*`: 0 rows PROD (CONTEXT); `compute_jobs`: 0 `compute_analytics` rows, 64 terminal rows of the two retained 176 kinds (CONTEXT) | PR-2 column drop loses 5 values (one-way, accepted in CONTEXT); no data migration; re-take the zero-row count immediately before PR-2 merges |
| Live service config | No `cron.job` names the kinds or the function (CONTEXT, first 300 chars). Repo cron command that DOES contain a lookalike: `scripts/prod-prober/cron-manifest.json:145` inserts `'compute_analytics_from_csv'` | Re-run census on FULL command text with `\m..\M`; record verbatim in PR-2 SUMMARY |
| OS-registered state | None - verified: no launchd/pm2/Task Scheduler artefacts in the repo for these names (grep of `scripts/`, `docs/`, `.github/`) | none |
| Secrets/env vars | None - no env var or secret names these objects (grep) | none |
| Build artifacts | `supabase/schema/baseline.sql` (PROD dump) keeps all dropped objects until the bot re-dump after the PROD apply; `supabase/schema/baseline-carried-migrations.txt` regenerated by the bot; `supabase/schema/functions/*.sql` snapshot; `src/lib/database.types.ts`; `NAME_SET_RATCHET`; `COMPARED_FLOOR` | See Pitfalls 4-6 and section 3.5 |

## Common Pitfalls

### Pitfall 1: the registry-row DELETE is refused by the reference-data audit
**What goes wrong:** CI step `node scripts/extract-reference-inserts.mjs --audit` goes red on PR-2.
**Why:** `compute_job_kinds` is filled by 16 allowlisted INSERT statements (`scripts/restore-test-refdata-allowlist.txt:384-404`); the audit refuses "a top-level DELETE on a table the replay fills" and a DO-body DELETE is "a HARD refusal" unless keyed by a block-local `gen_random_uuid()` (`freshKeyProof`). Reproduced: scratch dir `…/scratchpad/mig` (copy of `supabase/migrations/*.sql`) + file `20261201000000_probe_delete.sql` containing `DELETE FROM public.compute_job_kinds WHERE name = 'compute_analytics';` printed `extract-reference-inserts: REFUSED 20261201000000_probe_delete.sql:1 [public.compute_job_kinds]: a top-level DELETE on a table the replay fills, and C5 replays UPDATE only — no allowlist line can account for it; classify it by hand at review` then `audit C5 FAILED: 1 unaccounted C5 refusal(s)`. The unmodified tree prints `audit OK: 23 entr(ies), 20 file(s), 8 table(s), 24 statement(s)` and `audit C5 OK: 6 update statement(s) over 4 file(s) and 2 table(s) replayed; 6 declined over 5 file(s); 0 unaccounted.`
**Second-order effect:** even with the audit satisfied, a future TEST restore replays `20260411144407_compute_jobs_queue.sql`'s INSERT and re-creates the `compute_analytics` registry row on TEST. The restore's kind leg only refuses "a CHECK that admits a value the registry lacks" (`scripts/restore-test-from-baseline.sh:1776-1784`, direction CHECK-subset-of-registry), so the extra row is tolerated, but TEST then differs from PROD by one reference row.
**How to avoid:** Open Question 1. Do not use `EXECUTE`-built dynamic DELETE to dodge the lexer (the header lists "dynamic SQL built from a string" as NOT traced - that is a hole, not a route).
**Warning signs:** `extract-reference-inserts audit C5 FAILED`; `SELF_TEST_KINDS_FLOOR` (`scripts/extract-reference-inserts.mjs`) moves if a new self-test kind is added.

### Pitfall 2: parity gates force TS kind lists to change WITH the CHECK
**What goes wrong:** (a) `src/__tests__/status-bridge-side-kinds-drift.test.ts` asserts the strategy-carrying kinds of the NEWEST `compute_jobs_kind_target_coherence` equal side kinds + `FACTSHEET_CHAIN_KINDS` + `stitch_composite`; its message says "A retired kind must leave the list it sits in, in the same change." (b) `src/lib/display-labels.test.ts` `expectSameSet("compute_jobs_kind_check", Object.keys(COMPUTE_JOB_KIND_LABELS))` is exact two-way equality against the newest CHECK in `supabase/migrations`.
**Why it bites in both directions:** removing `compute_analytics` from either TS list in PR-1 makes the test RED (CHECK still admits it). Not removing it in PR-2 makes it RED the other way.
**Hidden floor:** the same test asserts `kinds.size >= 10` ("ten are known at the time of writing"). Today the strategy-carrying kinds are the 9 in the list arm (`sync_trades, compute_analytics, poll_positions, sync_funding, reconcile_strategy, compute_intro_snapshot, compute_analytics_from_csv, derive_broker_dailies, stitch_composite`) plus the `process_key_long` arm = 10. After the migration it is 9, so the floor must become 9 in PR-2 (edit the number and its message).
**Shape constraint on the new CHECK:** the test's `COHERENCE_ADD_RE` is `/ALTER\s+TABLE\s+(?:public\.)?compute_jobs\s+ADD\s+CONSTRAINT\s+compute_jobs_kind_target_coherence\s+CHECK\s*\(/i`, arms split on `OR (( kind`, head parsed as `kind = ANY (ARRAY[...])` or `kind = '...'`. Re-declare in the same text shape as `20261026120000_okx_archive_rebuild.sql:128-145`.
**The two retained 176 kinds:** both CHECK lists, `COMPUTE_JOB_KIND_LABELS` (`reconstruct_allocator_history`, `refresh_allocator_equity_daily`) and the api_key arms keep them; no parity gate forces anything to move for them. `reconstruct_allocator_history` in TS `constants.ts` (`RECONSTRUCT_JOB_KIND`) is an ordinary constant, not pinned to a CHECK.

### Pitfall 3: lane fixtures: which kinds exist on which lane
**What goes wrong:** a moved fixture works on `sql-tests` (full chain) and fails on the mutation pg-lane, or the reverse.
**Why:** each annotated gate's `RED-UNDER-SETUP` apply list registers only the kinds its listed migrations insert (`scripts/pg-lane/fixtures/37-fixture-side-compute-job-kinds.sql:2`: "The lane's registry holds only the kinds its apply list registers, and the compute_jobs.kind FK refuses the rest with 23503"). Measured setup lists: `test_compute_job_metadata_merge.sql` and `test_set_compute_job_progress.sql` list only `20260411144407_compute_jobs_queue.sql` (which registers `sync_trades`, `compute_analytics`, `compute_portfolio` per `restore-test-refdata-allowlist.txt:384` "(3 rows)"), so their only strategy-scoped substitute without a setup edit is `sync_trades`. `test_claim_compute_jobs_failed_retry_pending_pair.sql` and `test_sync_status_analytics_scope.sql` also list `20260522111858_compute_analytics_from_csv_kind.sql`, so `compute_analytics_from_csv` is available there.
**How to avoid:** choose per file by reading its `RED-UNDER-SETUP`; prove RED then GREEN on the lane for every annotated file touched (PROOF-01).

### Pitfall 4: `dump-sql-functions.ts --check` is already RED
**What goes wrong:** the `snapshot-drift` check on PR-2 (workflow `sql-function-snapshot.yml`, path filter includes `supabase/migrations/**`, `supabase/schema/**`, `scripts/dump-sql-functions.ts`) fails.
**Evidence (run this session, read-only, `tsx` from the main checkout against the worktree):** `ratchet-stale: enforce_api_keys_insert_writer_fence — recorded 'snapshot-only' on 2026-11-27, but it is now present on BOTH sides. The disagreement is gone: DELETE this NAME_SET_RATCHET entry.` `scripts/dump-sql-functions.ts:394-406` holds that single row.
**How to avoid:** delete that row (check `git fetch` first; origin/main equalled the worktree base at research time). Then add `baseline-only` rows for `get_admin_compute_jobs` and `backfill_api_keys_history_reconstructed_at` (shape: precedent diff of `ce9014d4e` for the four 176 rows: fields `name`, `side: "baseline-only"`, `capturedAt`, `clearedBy`, `reason`); they must be DELETED by the PR that follows the bot re-dump (a name on neither side is a hard failure).

### Pitfall 5: floors and census pins (every number is pinned both directions)
| Pin | Today (read this session) | Moves when |
|-----|---------------------------|-----------|
| `scripts/mutation-floors.mjs` `FILES_FLOOR` | `export const FILES_FLOOR = 101;` (measured `coverage: files 101/128` by `node scripts/mutation-runner/run.mjs --parse-only`) | each annotated gate file added/removed |
| same `ARMS_FLOOR` | `export const ARMS_FLOOR = 1134;` (`arms: 0/1134/0`) | arms added/removed |
| same `WAIVED_CEILING` | `export const WAIVED_CEILING = 0;` | never (do not add a waiver) |
| `.github/workflows/ci.yml:4423-4424` | `SENTINEL_FLOOR=42  # files declaring a sentinel`, `ARMS_FLOOR=627` plus a sum table and a row `test_allocator_trade_reads.sql 8` | file with an `ALL N ARMS EXECUTED` sentinel added/removed; pinned by `src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts` and by `src/__tests__/drift-check-scripts.test.ts:4821` (`"ci.yml still declares SENTINEL_FLOOR=42 and ARMS_FLOOR=627 at HEAD"`) |
| `scripts/baseline-content-drift-check.mjs:421` | `export const COMPARED_FLOOR = 151;` (run: `functions compared 151 — MATCH 148, DRIFT 3, SNAPSHOT_MISSING 0`) | functions leave the chain (-2 for this phase: 149); pinned both directions by `src/__tests__/baseline-content-drift-allowlist.test.ts:437` |
| `src/__tests__/mutation-runner-floors.test.ts`, `mutation-annotation-parser.test.ts` (`UNREACHABLE_27` exact name list, filesTotal/armsSeen/stepsSeen), `gate-family-meta.test.ts` `KNOWN_THRESHOLD_SITES` strings (`"scripts/mutation-floors.mjs :: FILES_FLOOR=83"` style), `lint-sql-gates.test.ts` (`scanned 128 file(s)`, allowlist inline snapshot, total 43) | read off one lane run | gate file added/removed/renamed |
| `analytics-service/tests/test_main_worker.py:1526` | `assert len(TIMEOUT_PER_KIND) == 16` | PR-1 removes two entries: 14 (the test's own message says re-derive `STRATEGY_ANALYTICS_REAP_THRESHOLD` if the ceiling moved; the retired kinds are not in `JOB_CHAIN_FOLLOW_ON`, so it does not) |
| `analytics-service/tests/test_live_db_reach_roster.py:99-101` | `assert len(CANNOT_RUN_ON_LANE) >= _ROSTER_SIZE_FLOOR == 9`, roster has exactly 9 entries (counted by AST) | deleting `test_trade_read_store_live.py` removes entry 233: roster 8 < 9 -> RED until the floor is deliberately set to 8 |
| `lint-sql-gates.mjs:255` ALLOWLIST entry `test_compute_analytics_kind_retired.sql` R2 count 6 and `lint-sql-gates.test.ts:529` snapshot | exact count | if the gate is rewritten so its R2 findings change, or deleted/renamed |

**Rule (precedent PR #1185):** read every number off one real run of the tool, never sum; the runner's stale-high direction fails first (`FILES_FLOOR regression: 79 annotated file(s) < floor 83` in that PR).

### Pitfall 6: PR-2 will conflict with Phase 257 on the same census files
`gsd/phase-257-seedhold-pr` (PR #1419) edits `scripts/baseline-content-drift-check.mjs`, `scripts/dump-sql-functions.ts`, `scripts/mutation-floors.mjs`, `src/__tests__/gate-family-meta.test.ts`, `lint-sql-gates.test.ts`, `mutation-annotation-parser.test.ts`, `mutation-runner-floors.test.ts` plus `CHANGELOG.md`/`VERSION`/`package.json`/`TODOS.md`. PR-2 must merge after it and re-read every floor from a fresh run on the rebased tree.
**Semantic collision:** 257's NEW gate `supabase/tests/test_compute_job_seed_hold.sql` seeds a job with `INSERT INTO public.compute_jobs (id, kind, strategy_id, status, claim_token, metadata) VALUES (v_job, 'compute_analytics', v_strat, p_status, p_token, p_meta);` (helper at about line 93 in that branch). After PR-2's migration that INSERT FK-fails on the `sql-tests` lane. Re-run `grep -rnw compute_analytics supabase/tests` on the rebased tree; move it to a live kind in PR-2 (its setup list decides, as in Pitfall 3).
**Semantic collision:** 259's NEW `analytics-service/tests/test_okx_archive_fills_chain.py` asserts `assert len(TIMEOUT_PER_KIND) == 16` (in addition to the `test_main_worker.py` pin). Whichever of PR-1 and PR #1421 merges second must fix the literal (14 after PR-1).

### Pitfall 7: TS select list and zod schema fail the whole key read
`src/lib/constants.ts:201-209` puts `history_reconstructed_at` and `history_reconstruct_attempts` in `API_KEY_USER_COLUMNS_ARR`; `src/lib/types.ts:1391-1392,1448-1449` requires them in a `.strict()` schema. A PostgREST select of a dropped column errors the entire list. This is why PR-1 must stop selecting them and be live on Vercel before PR-2. `src/lib/constants.ts:270` carries a hand-typed literal type of the joined projection; `src/lib/sec-005-api-keys-projection.test.ts:132-190` pins array = joined string and reads migration `20261014120000` for the grant list - delete that `it` (lines 166-194) with the columns.

### Pitfall 8: removing the reconstruct note orphans two reads in `getMyAllocationDashboard`
`src/lib/queries.ts:5467-5472` destructures `phase151OwnStrategiesRes` and `phase151StrategyKeyLinksRes`; their only remaining consumers are `reconstructLinkSource` (5906-5945) and the non-fatal error block (6135-6147, Sentry tag `role_discriminator_read_failed`). The comment at 6128-6131 says so ("because the reconstruct note (`reconstructLinkSource`) still reads them"). After PR-1 they are dead reads. `deriveStrategyLinkedKeyIds` (queries.ts:1338) stays - it has another caller at queries.ts:1400. Decide at plan time whether to drop the two reads (recommended: yes, same PR, after confirming no other reader and re-checking `queries.my-allocation.test.ts` mock call order).

### Pitfall 9: `scripts/okx_chain_record.py` is itself callerless
CONTEXT keeps `okx_bills_chain.py` and `okx_opening_balance.py` because three scripts import them. Verified: `scripts/okx_chain_record.py`'s docstring says "The probe splices CHAIN_KEYS ... and calls measure_chain once" - that probe is `allocator_history_probe.py`, which Phase 176 deleted (TODOS.md `176-RECONSTRUCT-CAP-MARKER-INERT`: "The scripts `allocator_history_probe.py` and `e2_allocator_ground_truth.py` were deleted with it"). `grep -rnw "measure_chain\|okx_chain_record" analytics-service --include='*.py'` finds only `tests/test_okx_chain_record.py`. So the okx_bills_chain functions other than `BudgetedExchange`/`CallCeilingReached` (used by `walletoffset_probe.py:130` and `derivegaps_probe.py:111`) are reached only through that callerless script. Follow CONTEXT literally (the script counts as a caller): see section 1.3 for the per-function table and the recommendation. Raise Open Question 2.

### Pitfall 10: SQL gate G1 cannot keep its meaning with a live kind
`supabase/tests/test_sync_status_analytics_scope.sql` ARM G1 (line 742 onward) asserts "the retired compute_analytics kind still counts": a registered strategy-scoped kind that is NOT on the closed side list resolves a failed run to `failed`. Every live strategy-scoped kind is either on the side list (`sync_funding`, `poll_positions`, `reconcile_strategy`, `compute_intro_snapshot`) or named as a counting kind. No live unnamed kind exists, so "unknown resolves loud" cannot be re-expressed by substitution. Options: retire G1 (arms 20 to 19; sentinel `ALL 20 ARMS EXECUTED` at line 1446 to 19; `ci.yml` row `test_sync_status_analytics_scope.sql 20`; ARMS_FLOOR -1; its RED-UNDER-M edits `supabase/migrations/20261023120000_sync_status_runner_stamps_computed_at.sql` - note the NEWEST bridge definition is `20261105120000_sync_status_protect_refused_derive.sql:174`, check which file the arm should edit), or rewrite it to a live counting kind with the side-list edit adapted. Decide at plan time (Open Question 3).

### Pitfall 11: new gate needs an annotation decision (census effect)
`test_compute_analytics_kind_retired.sql` is currently UNANNOTATED and named in `UNREACHABLE_27` (`src/__tests__/mutation-annotation-parser.test.ts:3184`) and in the lint ALLOWLIST. If the rewrite keeps the filename and stays unannotated, no census moves except the R2 allowlist count if its content changes; if it becomes annotated, `UNREACHABLE_27` shrinks, `unreachable: 27` becomes 26, FILES/ARMS floors rise. Either is legal; pick one and move the pins in the same commit.

## Code Examples

### DEAD-05 gate (static vitest; verified structure of the file)
`src/lib/database.types.ts` has exactly one `Functions: {` at 4-space indent (line 3791) and `Enums: {` at line 4549; function names sit at 6-space indent. Current result: 84 names, set difference against `supabase/schema/functions/*.sql` is exactly `create_allocator_connected_strategy` (computed with `comm -23` this session).
```typescript
// src/__tests__/database-types-functions-have-schema-files.test.ts  (new; flat in src/__tests__ by convention)
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const ROOT = join(__dirname, "..", "..");
const types = readFileSync(join(ROOT, "src/lib/database.types.ts"), "utf8");
const start = types.indexOf("\n    Functions: {");
const end = types.indexOf("\n    Enums: {", start);
expect(start).toBeGreaterThan(0); expect(end).toBeGreaterThan(start); // liveness: a vacuous slice must fail
const declared = [...types.slice(start, end).matchAll(/^ {6}"?([A-Za-z0-9_]+)"?: /gm)].map((m) => m[1]);
const files = new Set(readdirSync(join(ROOT, "supabase/schema/functions")).filter((f) => f.endsWith(".sql")).map((f) => f.slice(0, -4)));
describe("database.types.ts declares only functions the schema snapshot carries", () => {
  it("is not vacuous", () => expect(declared.length).toBeGreaterThanOrEqual(80));
  it("every declared function has supabase/schema/functions/<name>.sql", () => {
    expect(declared.filter((n) => !files.has(n))).toEqual([]);
  });
});
```
Record the decision in the header comment of `database.types.ts` (today it says "GENERATED FILE - do not hand-edit", which is false per CONTEXT) and in the test docblock. PROOF-01: with the declaration of `create_allocator_connected_strategy` still present the test must print it; neuter by byte backup (`cp` back, `cmp`), then GREEN.

### Removal pin (extend the Phase 176 precedent)
Add to `DROPPED_OBJECTS` in `analytics-service/tests/test_legacy_table_not_named.py` (it scans non-docstring string constants of tracked `.py` files under `services routers models scripts` + four entry points): `"get_admin_compute_jobs"`, `"backfill_api_keys_history_reconstructed_at"`, `"allocator_trade_reads"`, `"allocator_trade_read_windows"`, `"history_reconstructed_at"`, `"history_reconstruct_attempts"`. Only after PR-1 (strings gone from production code). `test_legacy_allocator_jobs_retired.py::test_the_d04_inert_helpers_stay` (lines 160-190 region; tuple `_D04_INERT_HELPERS`) becomes `test_the_d04_helpers_are_gone` asserting `not hasattr(er, name)` for the 10 names plus `importlib.util.find_spec("services.trade_read_store") is None`, and `not hasattr(jw, "_capture_history_reconstruct_capped")`, `not hasattr(jw, "report_orphaned_capped_reconstructs")`, `not hasattr(main_worker, "sweep_expired_trade_reads")`. Never `importlib.reload` (repo rule).

### Migration skeleton for PR-2 (values quoted from files read this session)
```sql
SET LOCAL lock_timeout = '3s';
DROP FUNCTION public.get_admin_compute_jobs(integer, integer, text, text, text);   -- single overload: baseline.sql:7448
DROP FUNCTION public.backfill_api_keys_history_reconstructed_at();                 -- baseline.sql:1774
DROP TABLE public.allocator_trade_read_windows;                                    -- 20261031120000, RLS forced, 0 policies
DROP TABLE public.allocator_trade_reads;
ALTER TABLE public.api_keys
  DROP COLUMN history_reconstructed_at,
  DROP COLUMN history_reconstruct_attempts;  -- takes CHECK api_keys_history_reconstruct_attempts_nonneg (baseline.sql:14144) and the two column GRANT SELECT lines (baseline.sql:20383,20387) with it [ASSUMED: standard PG DROP COLUMN behaviour; the catalogue verify below proves it]
ALTER TABLE compute_jobs DROP CONSTRAINT IF EXISTS compute_jobs_kind_check;
ALTER TABLE compute_jobs ADD CONSTRAINT compute_jobs_kind_check CHECK (kind = ANY (ARRAY[ ...20261026120000's 17 kinds minus 'compute_analytics'::text... ]));
-- same for compute_jobs_kind_target_coherence (copy 20261026120000:128-145, remove 'compute_analytics' from the strategy list arm only)
-- COMMENT ON CONSTRAINT for both (precedent text)
-- registry row removal: BLOCKED, see Open Question 1
DO $verify$ ... catalogue only: to_regprocedure(...) IS NULL, to_regclass(...) IS NULL, information_schema.columns absence,
  position('compute_analytics' IN pg_get_constraintdef(oid)) = 0 for BOTH, derive_broker_dailies api_key arm still present, count of public functions
  whose comment-stripped prosrc names the dropped objects = 0 (precedent 20261104120000 §5) ... $verify$;
```
No `BEGIN`/`COMMIT` in the forward file (Supabase wraps; migration-reviewer invariant 14 per the 20261031120000 header). The down file under `supabase/migrations/down/<ts>-rollback.sql` runs as one transaction (`psql --single-transaction`), recreates the function from the schema file, the two tables EMPTY from `20261031120000_allocator_trade_reads.sql`, the two columns + CHECK + `GRANT SELECT (...) ON public.api_keys TO authenticated` (values lost), restores both CHECK lists and the registry row, and leaves the ledger row (copy the warning paragraph of `down/20261104120000-rollback.sql`).

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Keep dead SQL "for audit" | drop with exact signature + dated baseline-only ratchet rows until the bot re-dump | Phase 176 PR 3 (`ce9014d4e`, 2026-11-02) | PR-2 follows this precedent file for file |
| Verify block counting rows | catalogue-only verify, lint `lint-migration-data-dependence.mjs` | Phase 164.9 | no `SELECT ... FROM compute_job_kinds` + RAISE in the migration |

**Deprecated/outdated:** the TODOS entry's claim of "30 PROD rows" of `compute_analytics` (CONTEXT measured 0; rows aged out).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `z.literal("derived").optional().catch(undefined)` is valid in zod 4.6.7 (`.catch` exists on schemas) | 5 | schema edit fails typecheck; fall back to `z.enum(["derived"]).optional()` |
| A2 | The Supabase migration role bypasses RLS on `compute_job_kinds` (FORCE RLS, only a SELECT policy) so a DELETE really removes the row on PROD/TEST | Pitfall 1 | silent 0-row DELETE; the gate asserting absence on the lane runs as superuser and would not catch it; add a post-apply read at the PROD census. Restore script comment (`restore-test-from-baseline.sh` ~1580-1598) asserts BYPASSRLS for the same table for INSERTs |
| A3 | `compute_analytics_from_csv` / `sync_trades` as substitute fixture kinds change no claim, fan-in or bridge behaviour the moved tests rely on | Pitfall 3 | a moved arm stops proving what it proved; only a lane run (Docker or pg-lane) settles it |
| A4 | PostgreSQL `DROP COLUMN` removes single-column CHECKs and column ACLs | skeleton | verify block catches it; low risk |
| A5 | Open-branch contents of 252/257/259 are as measured 2026-11-28 | Pitfall 6, section 7 | collisions shift; re-run the diff greps before each ship |
| A6 | No tracked consumer outside the repo (dashboards, external scripts) selects the two `api_keys` columns | Runtime State | PR-2 breaks an unseen reader; PROD census covers DB-side callers only |

## Open Questions (RESOLVED)

Resolutions, 2026-11-28 (this section's questions below are kept as asked):
- **OQ1 RESOLVED** by founder ruling 2026-11-28, verbatim choice "Block it, delete later (Recommended)" (recorded in 224-CONTEXT.md and the ROADMAP's amended SC-2): the `compute_analytics` registry row stays, the kind is removed from both CHECK constraints, no DELETE on `compute_job_kinds`; the extractor `delete:` class and all three registry rows go in one later change (`[224-RETIRED-KIND-ROWS]`, around 2027-01-21). The rollback restores no registry row. Where this file's locked-decisions copy, migration skeleton or rollback line say the row is deleted, the ruling supersedes them.
- **OQ2 RESOLVED** (orchestrator): delete the `opening_agrees` group (`opening_agrees`, `OPENING_TOLERANCE_USD`, `OPENING_TOLERANCE_REL`) and its tests; keep `read_okx_opening`, `okx_chain_record.py` and everything the probe scripts import.
- **OQ3 RESOLVED** (orchestrator): retire ARM G1 of `test_sync_status_analytics_scope.sql`.
- **OQ4 RESOLVED** (orchestrator): EquityChart shows no provenance line when the curve source is not "derived".

1. **How is the `compute_analytics` registry row removed given the audit refusal?**
   - What we know: CONTEXT locks "the migration deletes the `compute_job_kinds` row". The audit refuses every DELETE on that table and no allowlist line can clear it (Pitfall 1). A restore replay re-inserts the row on TEST regardless.
   - What's unclear: whether to (a) extend `extract-reference-inserts.mjs` with a literal-keyed `delete:` class replayed after the INSERTs (own self-test arms, `SELF_TEST_KINDS_FLOOR` moves, restore workflow wiring), (b) keep the registry row and remove the kind only from both CHECKs (CONTEXT amendment; FK still admits the kind via direct INSERT only if CHECK allows - it does not, so the row is inert), or (c) a dynamic-SQL DELETE (evades the gate: not recommended).
   - Recommendation: (b) as the PR-2 floor of the phase, with a one-line CONTEXT amendment recorded in CONTEXT and the ROADMAP (user rule: record overrides in both), unless the founder prefers (a). Orchestrator should ask.
2. **`okx_chain_record.py` and the okx subtree.** CONTEXT counts it as a live importer; it has no caller of its own (Pitfall 9). Recommendation under CONTEXT's rule: delete only `opening_agrees`, `OPENING_TOLERANCE_USD`, `OPENING_TOLERANCE_REL` (no caller outside tests; section 1.3), keep `read_okx_opening` (it is the only producer of `OkxOpeningReading`, the input type of `measure_chain`, and its tests build fixtures with it), and record in the SUMMARY that deleting the callerless script would be the next step if the founder agrees.
3. **G1 (Pitfall 10) retire or rewrite.** Planner call; recommendation: retire, with every pin moved from one lane run.
4. **EquityChart provenance copy when the source is not `"derived"`** (section 5.2). User-facing copy today is "Broker snapshot history", which is false after Phase 176. Recommendation: render no provenance line when the source is absent, consistent with DESIGN.md "steady-state, honest-empty". Read DESIGN.md before touching it (project rule).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| node | vitest, scripts | yes | v25.8.1 | - |
| tsx | `dump-sql-functions.ts`, lint | yes, main checkout only (`/Users/<user>/claude-projects/quantalyze/node_modules/.bin/tsx`) | - | the worktree has NO `node_modules` and NO `analytics-service/.venv`; executors must install or symlink |
| python3 / `.venv` mypy, pytest | analytics gates | `.venv` in main checkout only; system python3.14.3 | - | run from main checkout's venv against worktree files, or create a venv |
| psql / pg_ctl / initdb | `scripts/pg-lane/run.sh`, mutation runner | yes (`/opt/homebrew/bin`, postgresql@16) | 16 | - |
| Docker | `scripts/local-stack/run.sh up` (sql-tests lane replay of a PR's migration) | present (`/usr/local/bin/docker`); not used by research | - | pg-lane covers annotated gates; `sql-tests` full-chain runs in CI. Memory rule: clean up Docker after use, put it in executor briefs |
| gh | PR/branch reads | yes | - | - |

**Missing with no fallback:** none for research. **Missing with fallback:** deps in the worktree (above).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest ^5.0.3 (TS), pytest (analytics-service, run only from `analytics-service/`), psql gates under `supabase/tests/` on pg-lane / local-stack lane |
| Config file | `vitest.config.ts`, `analytics-service/pyproject.toml`, `scripts/mutation-floors.mjs` |
| Quick run command | `npx vitest run <files>`; `cd analytics-service && pytest <files> -x` |
| Full suite command | `npm test`; `cd analytics-service && pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` (ci.yml:4882) |

### Phase Requirements to Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| DEAD-01 | function absent; no caller names it | SQL gate (new) + vitest | `bash scripts/pg-lane/run.sh --workdir <scratch> --apply <setup files + PR-2 migration> --gate supabase/tests/<new>.sql`; `npx vitest run src/__tests__/audit-coverage.test.ts src/app/api/admin/compute-jobs/route.test.ts` | gate: Wave 0; vitest: yes |
| DEAD-01 | snapshot + ratchet + compared floor | script | `npx tsx scripts/dump-sql-functions.ts --check`; `node scripts/baseline-content-drift-check.mjs`; `npx vitest run src/__tests__/baseline-content-drift-allowlist.test.ts` | yes |
| DEAD-02 | row/CHECK entries gone; guard still in both overloads | SQL gate (rewrite of `test_compute_analytics_kind_retired.sql`) | same lane command; plus `node scripts/mutation-runner/run.mjs --subset-from <list>` for annotated twins | rewrite: Wave 0 |
| DEAD-02 | TS lists + parity | vitest | `npx vitest run src/__tests__/status-bridge-side-kinds-drift.test.ts src/lib/display-labels.test.ts src/lib/compute-state.test.ts "src/app/factsheet-share/[token]/page.test.tsx" src/app/api/admin/compute-jobs/route.test.ts` and `cd analytics-service && pytest tests/test_resync_draft_dedup.py -x` | yes |
| DEAD-02 | audit / refdata | script | `node scripts/extract-reference-inserts.mjs --audit` and `--self-test`; `npx vitest run src/__tests__/extract-reference-inserts-selftest-floor.test.ts src/__tests__/refdata-allowlist.test.ts` | yes |
| DEAD-03 | deletions + no throw on stored JSON | vitest | `npx vitest run "src/app/(dashboard)/allocations" src/lib/queries.test.ts src/lib/queries.my-allocation.test.ts src/lib/__tests__/derive-refusal-rows.test.ts src/__tests__/phase-52-frozen-spine-guards.test.ts` | yes |
| DEAD-04 | helpers gone, twin tests gone, pins moved | pytest | `cd analytics-service && pytest tests/test_legacy_allocator_jobs_retired.py tests/test_legacy_table_not_named.py tests/test_main_worker.py tests/test_readmit_ceiling_alert.py tests/test_live_db_reach_roster.py tests/test_closed_sets.py tests/test_dateday.py tests/test_price_rule.py tests/test_okx_opening_balance.py tests/test_okx_close_precision.py -x` | yes |
| DEAD-04 | type gate | mypy | `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | yes |
| DEAD-04 | columns/tables gone | SQL gate (new) | lane command above | Wave 0 |
| DEAD-05 | types vs snapshot | vitest (new) | `npx vitest run src/__tests__/database-types-functions-have-schema-files.test.ts` | Wave 0 |

### Sampling Rate
- **Per task commit:** the narrowest command from the map for the files touched.
- **Per wave merge:** `npx vitest run src/__tests__ src/lib` slice for touched areas + `cd analytics-service && pytest` slice + mypy command above.
- **Phase gate:** full vitest, full pytest with coverage, `node scripts/mutation-runner/run.mjs` FULL on the rebased tree (the only source for FILES/ARMS floors), `lint-sql-gates` self-test, `dump-sql-functions --check`, `baseline-content-drift-check`, refdata audit; all bound to the PR head SHA.

### Wave 0 Gaps
- [ ] `src/__tests__/database-types-functions-have-schema-files.test.ts` - DEAD-05
- [ ] new SQL gate for PR-2 (name TBD, e.g. `supabase/tests/test_deadleftovers_drop.sql`) with `RED-UNDER` twins and `RED-UNDER-SETUP` listing: pg-lane fixtures `01,07,02,03,10,15,...` as in `test_strategy_analytics_unit_segments.sql:58` plus the registry migrations, `20261026120000_okx_archive_rebuild.sql` and the PR-2 migration
- [ ] rewrite of `test_compute_analytics_kind_retired.sql`; decision on G1
- [ ] PROOF-01 neuter records for every gate (byte backup, `cmp`, RED with named arm, GREEN) in plan SUMMARYs

## Security Domain

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V4 Access Control | yes | dropping an admin-only SECDEF RPC and two RLS-forced service-role tables shrinks surface; `compute_jobs_admin` view + `isAdminUser` gate in `src/app/api/admin/compute-jobs/route.ts` stays the path; migration-reviewer + rls-policy-auditor clean before merge (ROADMAP SC-5) |
| V5 Input Validation | yes (narrowly) | zod schemas keep `.strict()`/`.loose()` as today; removing fields only |
| V2/V3/V6 | no | no auth, session or crypto change |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Auto-applied destructive migration with no human gate | Tampering/DoS | two-PR order, catalogue-only verify, zero-row census re-taken before merge, `SET LOCAL lock_timeout = '3s'`, rollback file |
| Information disclosure via `get_admin_compute_jobs` (un-redacted `last_error`) | Information disclosure | dropped; the view read stays behind `isAdminUser` |
| Public repo: tracked text must hold no secrets/PROD ids/paths | Information disclosure | PR-2 SUMMARY census paste must omit hosts/ids; never quote a credential-shaped literal in CHANGELOG (gitleaks note in CLAUDE.md) |

## Sources

### Primary (HIGH confidence, read or run this session)
- `.planning/phases/224-.../224-CONTEXT.md`, `.planning/REQUIREMENTS.md:239-243`, ROADMAP `### Phase 224:` (line 1092), TODOS.md entries at lines 573, 817, 2442, 4563, 4575
- Code: `analytics-service/services/{equity_reconstruction,job_worker,trade_read_store,okx_bills_chain,okx_opening_balance,closed_sets,dateday,holding_equity,price_rule}.py`, `analytics-service/main_worker.py`, `src/lib/{queries,constants,types,compute-state,display-labels,database.types}.ts`, `src/app/(dashboard)/allocations/**`
- Migrations/schema: `supabase/migrations/{20260412094449,20261026120000,20261031120000,20261104120000,20261014120000}*`, `supabase/schema/baseline.sql` (lines cited inline), `supabase/schema/functions/`
- Gates: `scripts/{mutation-floors.mjs,dump-sql-functions.ts,baseline-content-drift-check.mjs,extract-reference-inserts.mjs,restore-test-refdata-allowlist.txt,lint-sql-gates.mjs}`, `.github/workflows/ci.yml`, `src/__tests__/{status-bridge-side-kinds-drift,drift-check-scripts,mutation-*}.test.ts`, `src/lib/display-labels.test.ts`, `analytics-service/tests/{test_main_worker,test_live_db_reach_roster,test_legacy_allocator_jobs_retired,test_legacy_table_not_named}.py`
- Runs: `node scripts/mutation-runner/run.mjs --parse-only`; `node scripts/baseline-content-drift-check.mjs`; `node scripts/lint-sql-gates.mjs`; `tsx scripts/dump-sql-functions.ts --check`; `node scripts/extract-reference-inserts.mjs --audit [--migrations <scratch>]`; `git diff origin/main...<branch>` for 252/257/259; precedent commit `ce9014d4e`

### Secondary / Tertiary
- none (no web sources were needed; no external library behaviour is in scope)

## Appendix A - Caller census (re-run these)

Census helper: `python3 -I <scratchpad>/tools/census.py services/<file>.py` (AST: top-level names, in-file refs, non-test refs, test refs; scripts counted as non-test). Equivalent grep: `cd analytics-service && grep -rnw --include='*.py' <name> . | grep -v '\.venv'`.

### 1.1 `services/equity_reconstruction.py` (1734 lines)
| Symbol (def line) | Non-test callers at HEAD | Tests naming it | Verdict |
|---|---|---|---|
| `_reconstruct_outcome_completes_the_key` (320) | none | `test_legacy_allocator_jobs_retired.py:167` | delete |
| `_mark_api_key_history_reconstructed` (345) | none | `test_legacy_allocator_jobs_retired.py:168` | delete |
| `_account_marker_key_ids` (375) | none | `test_legacy_allocator_jobs_retired.py:169` | delete |
| `_ACCOUNT_ZERO_CONTRIBUTION_VENUES` (429), `_key_venue` (432) | only `_account_marker_key_ids` | `test_legacy_allocator_jobs_retired.py:170-171` | delete with it |
| `_api_key_already_reconstructed` (438) | none | `test_legacy_allocator_jobs_retired.py:172` | delete |
| `_RECONSTRUCT_IN_FLIGHT_STATUSES` (489) | none | `test_fanout_owed_predicate_twins.py:43,177`, `test_legacy_...:173` | delete |
| `HISTORY_RECONSTRUCT_ATTEMPT_CAP` (501) | `job_worker.py:20454,20491` (inside `_capture_history_reconstruct_capped`, itself deleted) | `test_fanout_owed_predicate_twins.py`, `test_history_reconstruct_cap_orphan_sweep.py:32,40`, `test_history_reconstruct_cap_event.py:26,35`, `test_history_reconstruct_cap_twins.py:27,63,77`, `test_legacy_...:174` | delete after the hook (zero callers then) |
| `_NON_RETRYABLE_SYNC_STATUSES` (507) | only `_fanout_would_still_retry` | `test_fanout_owed_predicate_twins.py:42,172`, `test_legacy_...:175` | delete |
| `_fanout_would_still_retry` (510) | none | `test_fanout_owed_predicate_twins.py:154`, `test_legacy_...:176` | delete |
Docstring lines 10-14 of the module name the helpers; update. Survivors with live callers (do not touch): `_read_newest_priced` (in-file), `ForcedRebuildRefusedError` (raised at lines 936-981 in `_fetch_current_equity`, caught 983 and 1418; test `test_nav_marks_bybit_uta.py`), `read_marked_equity_usd`, `read_okx_option_exposure`, `EquityCurveBuilder`, `_fetch_current_equity` (`exchange.py`), `_NO_CAPITAL_ANCHOR_REASONS` (`job_worker.py:18641`, `scripts/deribit_book_oracle.py`).

### 1.2 `services/job_worker.py` (about 20,700 lines) and `main_worker.py`
- `_HISTORY_RECONSTRUCT_CAPPED_MESSAGE` (20405), `_CapVerdict` (20414), `_capture_history_reconstruct_capped` (20417; callers: `report_orphaned_capped_reconstructs` at 20579 only - `dispatch` no longer calls it, comment at about 20765 says "stays"), `_ORPHAN_CAP_LOOKBACK` (20507), `_orphan_cap_reported` (20513), `report_orphaned_capped_reconstructs` (20516-20591): delete all. Callers: `main_worker.py:123` (import), `main_worker.py:1777` (call inside `watchdog_loop`, comment block 1770-1778 and the `except` at 1778-1779).
- Tests naming them: `tests/test_history_reconstruct_cap_orphan_sweep.py` (whole file), `tests/test_history_reconstruct_cap_event.py` (whole file), `tests/test_history_reconstruct_cap_twins.py`, `tests/test_fanout_owed_predicate_twins.py` (these read the migration TEXT `20261021120000_refresh_fanout_owed_key_reconstruct.sql`, which still exists but whose function was dropped by `20261104120000`), `tests/test_trade_read_resume.py:82` (whole file goes with the store), `tests/test_readmit_ceiling_alert.py:483,525` do `monkeypatch.setattr(main_worker, "report_orphaned_capped_reconstructs", ...)` and `:484,526` `(main_worker, "sweep_expired_trade_reads", ...)`: setattr on an absent attribute RAISES, so these four lines must be edited, not just the sources.
- `TIMEOUT_PER_KIND` lines 1100-1101 (the two retired kinds; dict header at 1090) and `WATCHDOG_PER_KIND_OVERRIDES["reconstruct_allocator_history"]` at `main_worker.py:356` (comment 351-355 goes with it): remove together; `tests/test_main_worker.py::test_every_kind_has_watchdog_headroom` iterates `TIMEOUT_PER_KIND`; `BACKFILL_KINDS` is `("derive_broker_dailies", "derive_allocator_equity")` (`main_worker.py:252-255`) and `c_backfill_kinds` in `20261020120000_ops_staleness_check.sql:103` is the same two, so `tests/test_ops_staleness_parity.py` is unaffected. `dispatch` arms for the two kinds (`job_worker.py:20698-20701`) and `run_retired_allocator_equity_job` STAY (kind rows stay); `tests/test_job_worker.py:757-780` pin the routes.
- After deletion confirm each import is still used: `db_read_with_retry` (23 refs), `_read_failure_text` (18), `Literal` (12), `timedelta` (27), `sentry_sdk` (24) - all stay used.
- `main_worker.py`: `from services import trade_read_store` (115), `sweep_expired_trade_reads` (1732-1761: `_TRADE_READ_SWEEP_INTERVAL_S`, `_sweep_clock`, `_last_trade_read_sweep`) and its guarded call (1783-1787).

### 1.3 `services/trade_read_store.py`, okx modules, helpers
- `trade_read_store.py`: every function (list: `begin_claim`, `_begin_claim`, `claim_deadline`, `current_trade_read_scope`, `deadline_passed`, `job_too_old`, `load_window`, `purge_keys`, `purge_expired`, `record_progress`, `save_window`, `project_trade`, `unproject_trade`, `trade_read_scope`, classes `TradeReadScope`, `TradeReadDeferred`, `TradeReadStalled`, `WindowMeta`, `ReadState`, constants) has NO production caller except `purge_expired` at `main_worker.py:1761`. Module-wide delete in PR-1. Importers: `main_worker.py:115`; tests `tests/test_trade_read_store.py`, `tests/test_trade_read_store_live.py`, `tests/test_trade_read_resume.py` (delete), `tests/test_live_db_reach_roster.py:233` (+ floor, Pitfall 5). Verified: the only importers of the module are `main_worker.py:115` (`from services import trade_read_store`) and the three test files (`grep -rn "trade_read_store" analytics-service --include='*.py'`). The census script matches by NAME, so its non-test hits for `_created_ms` (`scripts/walletoffset_probe.py:732`), `_is_int` (`services/mt5_parity_report.py:558`), `_iso`, `_upsert`, `_monotonic`, `_wall_ms`, `_SCOPE` are same-named local definitions elsewhere, not callers; do not treat them as blockers.
- `okx_opening_balance.py` (`obal`) per symbol (non-test callers): LIVE - `OPENING_UNAVAILABLE_REASONS` (okx_chain_record:70), `BILLS_ARCHIVE_PAGE_ROWS` / `_CEILING`, `_BILLS_METHOD`, `_digits`, `_page_rows`, `OpeningUnavailable` (walletoffset_probe:612-648, okx_chain_record, okx_bills_chain), `OkxOpeningReading` (okx_chain_record:428 type), `read_okx_balance_row`, `cash_balances`, `_parse_bill`, `walk_okx_bills_archive`, `close_agrees`, `per_ccy_opening`, `CLOSE_RESIDUAL_REL_BOUND` (in `close_agrees`). NO CALLER OUTSIDE TESTS: `read_okx_opening` (434; sole user of `_usd_close_on`, `_cached_close_on`, `_coingecko_close_on`, `_positive_finite`), `opening_agrees` (496), `OPENING_TOLERANCE_USD` (126), `OPENING_TOLERANCE_REL` (127). Tests: `test_okx_opening_balance.py:600-614,622-623`, `test_okx_opening_tolerance.py` (whole file), `test_okx_close_precision.py:148`, `test_okx_chain_record.py`/`test_okx_bills_chain.py` call `read_okx_opening` as fixture builder.
- `okx_bills_chain.py` (`chain`): LIVE via walletoffset/derivegaps: `BudgetedExchange`, `CallCeilingReached`, `CHAIN_CALL_CEILING` (in-file). Every other public function (`analyse_chain`, `read_cash_after`, `close_race`, `opening_ms`, `balance_utimes`, `utime_race`, `repeat_chain_verdict`, `read_below_stop`, `read_recent_bills`, `recent_overlap`, `read_bill_types`, `sweep_hidden`, and the dataclasses) is reached only from `scripts/okx_chain_record.py` (Pitfall 9). No function in it has zero callers including that script.
- Helpers: `perp_quote` (`closed_sets.py:351`) callers: none; tests `test_closed_sets.py:25,79-115`; mirrored in TS comment `src/lib/closed-sets.ts:21`. `sort_events_stable` (`dateday.py:55`): none; `test_dateday.py:18,66-129`; orphans `_MISSING_TS_SENTINEL` (dateday.py:39) with it. `is_price_gap_holding` (`holding_equity.py:70`): none; `tests/test_holding_price_gap.py`; its TS twin `holdingIsPriceGap` STAYS and `src/lib/holding-price-gap.parity.test.ts` reads `analytics-service/tests/fixtures/holding_price_gap_cases.json` - KEEP the JSON, update the "Python twin" comments in `holding-equity.ts:10-17,113`, the parity test header and the fixture `_comment`. `close_on_or_before` (`price_rule.py:104`) and `gap_holds_the_day` (`price_rule.py:146`): none; `tests/test_price_rule.py:24,70-78,481,503-508`. Cascade in `price_rule.py` after deleting them: `PRICE_GAP_MAX_DAYS` (68) and `UNSIZABLE_GAP_HOLDS` (80) lose every caller (test-only), `bisect_right` and `date` imports go unused (mypy strict does not flag unused imports; no ruff/vulture/flake8 configured).
- Other no-prod-caller names found in `closed_sets.py` but NOT in the entry's list: `TRADE_SIDES_SET`, `POSITION_DIRECTIONS`, `STABLECOINS_LONGEST_FIRST` (test-only). They are TS-twin constants (`holding-compare-adapter.test.ts:1123`, `closed-sets*.test.ts` read `closed_sets.py` source). Out of scope; leave.
- Dead-code gates: no `__all__` in any of these modules (grep), no vulture/ruff/flake8 (pyproject has only mypy and coverage tables), `knip.json` entry list does not name them and the CI knip step is non-blocking (`ci.yml:1186-1199`, `--include files,dependencies`).

### 1.4 `fetch_bybit_unified_flows`
Has a live caller since Phase 186 (per TODOS text); not in scope.

### 1.5 TS side of DEAD-04 (larger than the entry lists)
- `src/lib/constants.ts`: lines 201-209 (two column names + comment), 224-231 `HISTORY_RECONSTRUCT_ATTEMPT_CAP`, 233-249 `NON_RETRYABLE_SYNC_STATUSES`, 251-268 `RECONSTRUCT_JOB_KIND` + `RECONSTRUCT_IN_FLIGHT_STATUSES`, 270 literal projection type.
- `src/lib/queries.ts`: imports 48-51; field `historyReconstructFailed` 3128-3136; key-type fields 4639-4640, 4911-4912, 5018-5019; `reconstructCappedKeyIds` 4904; `readReconstructInFlightKeyIds` 4953; `derivePhase07Fields` params `reconstructLinkSource` (5064) and `reconstructInFlightKeyIds` (about 5075), `Pick` member 5089, computation 5160-5170, return 5318; call site 5906-5945 and the two link reads (Pitfall 8). No component reads `historyReconstructFailed`: `grep -rn historyReconstructFailed src/app src/components | grep -v test` is empty.
- `src/lib/types.ts:1391-1392,1448-1449` (type + zod).
- Tests to delete or edit: `src/__tests__/history-reconstruct-cap-twins.test.ts`, `src/__tests__/history-reconstruct-note-predicate-twins.test.ts`, `src/app/(dashboard)/allocations/AllocationDashboardV2.history-reconstruct-failed.test.tsx` (pins that the note never renders; passes the removed prop - delete), `src/lib/queries.test.ts:1853-2090`, `src/lib/queries.my-allocation.test.ts:5953-6170`, `src/lib/sec-005-api-keys-projection.test.ts:166-194`, `src/__tests__/api-key-runtime-guard.test.ts:56-57,224-250`.
- Comments citing the removed helpers elsewhere: `src/lib/constants.ts:226-228,241`, `queries.ts:1328`, `queries.ts:3059`.

### 1.6 Python tests that become wrong
`tests/test_equity_reconstruction.py:512-526` (fake preflight seeds `history_reconstructed_at`/`history_reconstruct_attempts` for kind `reconstruct_allocator_history` - dead branch), `tests/test_legacy_allocator_jobs_retired.py:160-190` (rewrite per Code Examples), the six whole-file deletions above, `tests/test_closed_sets.py`/`test_dateday.py`/`test_price_rule.py`/`test_okx_opening_balance.py` partial edits, `tests/test_holding_price_gap.py` deletion.

## Appendix B - `compute_analytics` as a named kind (re-run: `grep -rnw compute_analytics <dir>`)

### 2.1 TS and Python code
| Where | What | PR |
|---|---|---|
| `src/lib/compute-state.ts:45` (`FACTSHEET_CHAIN_KINDS`), `:38` doc, `:421` (`COMPUTE_JOB_KINDS`) | live kind lists | PR-2 for the exported list (parity gate), either PR for the private const |
| `src/lib/compute-state.test.ts:62,423,438` | list + `jobPhaseOf("compute_analytics")` | with the lists |
| `src/lib/display-labels.ts:47` | `compute_analytics: "Analytics computation"` | PR-2 (exact parity test) |
| `src/app/factsheet-share/[token]/page.test.tsx:813` | asserts the exact `.in("kind", [...])` array equal to `FACTSHEET_CHAIN_KINDS` | PR-2 |
| `src/app/api/admin/compute-jobs/route.test.ts:221-223` | filter example kind | change to a live kind |
| `src/__tests__/compute-jobs-audit-2026-05-07-residual.test.ts:494,502,566`, `-g10b.test.ts:778` | live-DB tests INSERT `kind: "compute_analytics"` rows (done_pending_children children) | move to a registered strategy kind; check the parent's kind to avoid `compute_jobs_one_inflight_per_kind_strategy` |
| comments: `src/components/strategy/key-card-copy.ts:207`, `route.test.ts` (sync-progress 817, csv-finalize 387), `docs/runbooks/compute-queue.md:35-38,350`, `docs/runbooks/deploy-mig-117-claim-token-fence.md:227` | prose | update `compute-queue.md:35-38` ("the kind CHECK still admits them" becomes false) |
| Python `analytics-service/tests/test_resync_draft_dedup.py:602` | `ts_kinds - {"compute_analytics"} == set(_RESYNC_CHAIN_KINDS)` | still passes either way; simplify after PR-2 |
| Python live: `tests/test_compute_job_metadata_merge_live.py:198`, `tests/test_trigger_rls_audit.py:211,229` (claims with `p_kind_include=['compute_analytics']`) | INSERT / claim by kind | `compute_analytics_from_csv` (lane has it) |
| `tests/test_dark_path_deleted.py` | pins the literal absent from `ComputeJobsTable.tsx` and `src/lib/types.ts` | already true; keep |
| `JOB_CHAIN_FOLLOW_ON` (`job_worker.py:1137-1145`), closed_sets (py+ts) | do not name it | nothing to do |
| `database.types.ts` | no `compute_analytics` literal (no kind enum) | nothing to do |

### 2.2 SQL corpus (`supabase/tests/`) - fixtures inserting the kind
| File | Lines | Annotated arms? | Substitute (check setup per Pitfall 3) |
|---|---|---|---|
| `test_claim_compute_jobs_dedupe_partition.sql` | 86,88 (+prose 56,102) | no (unreachable list) | `compute_analytics_from_csv` |
| `test_claim_compute_jobs_failed_retry_pending_pair.sql` | 330-332, 573-575, 1203-1205 | 18 annotated | `compute_analytics_from_csv` (setup lists the csv migration); the P5-ST prose at 772 says the kind was chosen because "the carve-out never covered" it (the carve-out is `OR kind = 'compute_intro_snapshot'`), so any non-intro strategy kind keeps the meaning |
| `test_compute_job_metadata_merge.sql` | 108 (helper) | 12 annotated | `sync_trades` (setup lists only `compute_jobs_queue`) unless the csv migration is added to the setup |
| `test_compute_jobs_rpc_error_clear_and_fanin.sql` | 99 | no | `compute_analytics_from_csv` |
| `test_set_compute_job_progress.sql` | 148-154 | 2 annotated | `sync_trades` (base-only setup) |
| `test_sync_status_analytics_scope.sql` | G1 (742-785), arm count sentinel 1446 | 20 annotated | Pitfall 10 |
| `test_sync_status_preserves_warnings.sql` | 178,244,322,389 (analytics-running job) | no | `compute_analytics_from_csv` (the live analytics kind) |
| `test_sync_status_supersede_failed_per_kind.sql` | 183 (a failed_final of kind X not masked by a later done of kind Y; prose 153-201) | no | `derive_broker_dailies`/`compute_analytics_from_csv` pair |
| `test_okx_archive_rebuild.sql` | 157 (RED-UNDER-M re-lists a CHECK array containing the kind) | 15 annotated | regenerate the mutation text from the new CHECK |
| `test_enqueue_internal_destrict.sql` | 499, 679 (asserts BOTH overloads keep the `p_kind = 'compute_analytics'` guard; message text at 679 says "The registry and both CHECK constraints still ADMIT that") | no | assertion stays true (guard stays); fix the stale message only |
| `test_claim_kind_filter.sql:79`, `test_enqueue_dedup_record_retract.sql:92` | prose only | - | none |
| `test_compute_analytics_kind_retired.sql` | whole file: Part 1 (a)-(c) guard bodies, (d) asserts the CHECK STILL admits the kind | no (lint ALLOWLIST R2 x6) | rewrite: keep (a)-(c) (guard stays), flip (d) and add registry + `pg_get_constraintdef` of BOTH CHECKs |
| Phase 257's `test_compute_job_seed_hold.sql` (open PR) | helper INSERT | annotated | Pitfall 6 |

### 2.3 Current CHECK definitions (the PR-2 re-base source)
Latest declaration of BOTH constraints: `supabase/migrations/20261026120000_okx_archive_rebuild.sql` (`compute_jobs_kind_check` at line 98: 17 kinds; `compute_jobs_kind_target_coherence` at line 129). No later migration redeclares either (`grep -ln "compute_jobs_kind_check\|compute_jobs_kind_target_coherence" supabase/migrations/*.sql` newest = that file). The PROD dump `baseline.sql:2101-2102` carries the same text. The retired-kind guard sits in both `_enqueue_compute_job_internal` overloads (`supabase/schema/functions/_enqueue_compute_job_internal.sql:45-49,193-197`; newest redefinition `20261114130000_enqueue_dedup_record_retract.sql:348-352,495-499`); not touched per CONTEXT.

## Appendix C - SQL objects for PR-2 and the migration conventions

### 3.1 `get_admin_compute_jobs`
- One definition in all migrations: `supabase/migrations/20260412094449_compute_jobs_admin_and_defer.sql:294` `CREATE OR REPLACE FUNCTION get_admin_compute_jobs(p_limit INTEGER DEFAULT 50, p_offset INTEGER DEFAULT 0, p_status TEXT DEFAULT NULL, p_kind TEXT DEFAULT NULL, p_exchange TEXT DEFAULT NULL)`; PROD dump `baseline.sql:7448` `("p_limit" integer DEFAULT 50, "p_offset" integer DEFAULT 0, "p_status" "text" DEFAULT NULL::"text", "p_kind" "text" DEFAULT NULL::"text", "p_exchange" "text" DEFAULT NULL::"text")`, `LANGUAGE "plpgsql" STABLE SECURITY DEFINER`, ACL at 19771-19773. So the identity is `public.get_admin_compute_jobs(integer, integer, text, text, text)`; the PROD/TEST `pg_proc` count is still to be measured (CONTEXT requires every overload).
- Every other name of it: `supabase/schema/functions/get_admin_compute_jobs.sql`, `src/lib/database.types.ts:4196` (entry spans to the `Returns` block ~4196-4230), comments `src/app/api/admin/compute-jobs/route.ts:88-92` (lineage, may stay; route reads view `compute_jobs_admin`), `route.test.ts:7`, `audit-coverage.test.ts:972-979` (example string; the test only drives `findRpcMutations` on a synthetic string), migration comments (`20260416201929_audit_log_hardening.sql:159`, `20260603120000...:15`, `20260412094449...:35,53,59,93,367,480` including the DO verify list `'get_admin_compute_jobs'` - history), `supabase/tests/test_compute_jobs_rpc_error_clear_and_fanin.sql:7` (comment), `compute_jobs_admin` view comment in baseline.sql:14766 (stays). NO SQL gate arm exercises it (the CONTEXT phrase "its test arms" matches only that comment); no cron, no `.rpc('get_admin_compute_jobs')` call; `scripts/` and `docs/` have no mention. The `audit-coverage` example should become a real read-only RPC (pick by grep of `\.rpc\(` read-only callers).

### 3.2 api_keys columns, trade-read tables
- Columns: `baseline.sql:14134-14135` (`"history_reconstructed_at" timestamp with time zone`, `"history_reconstruct_attempts" integer DEFAULT 0 NOT NULL`), CHECK `baseline.sql:14144` `"api_keys_history_reconstruct_attempts_nonneg" CHECK (("history_reconstruct_attempts" >= 0))`, grants `baseline.sql:20383` and `:20387` (`GRANT SELECT("history_reconstructed_at") ON TABLE "public"."api_keys" TO "authenticated";`, same for attempts), comments 14223/14227.
- Dependents: only `public.backfill_api_keys_history_reconstructed_at()` (`baseline.sql:1774-1885`, `supabase/schema/functions/backfill_api_keys_history_reconstructed_at.sql`). No other function body in `baseline.sql` or `supabase/schema/functions/` names a column (grep), no view selects `api_keys.*` or these columns (`ledger_refresh_staleness` reads `ak.exchange` only), no policy or trigger names them. `request_allocator_holdings_sync` (`20261103120000_..._no_reconstruct.sql`) mentions them only in comments. `delete_allocator_api_key` no longer names them.
- Tables: `20261031120000_allocator_trade_reads.sql` creates both; each has the primary key (`allocator_trade_reads_pkey`, `allocator_trade_read_windows_pkey` composite), a FK to `api_keys(id) ON DELETE CASCADE`, 5 CHECKs on windows (`span_chk, count_chk, chunk_chk, array_chk, version_chk`) and 3 on reads (`venue_chk, counts_chk, version_chk`), RLS enabled and FORCED with ZERO policies, grants service_role only (`SELECT, INSERT, UPDATE, DELETE`), no index beyond the PK, no trigger, no function or view reference (`grep -n allocator_trade_read supabase/schema/baseline.sql` shows only table/constraint/grant/comment lines). Rollback precedent `down/20261031120000-rollback.sql` RENAMES rather than drops. Not in the GDPR manifest (keyed by `api_key_id`, no `user_id`); `scripts/check-gdpr-export-coverage.ts` handles `DROP TABLE` (stale-key detection), so no manifest edit.
- Gates naming them (will move): `supabase/tests/test_allocator_trade_reads.sql` (8 annotated arms, sentinel `ALL 8 ARMS EXECUTED`), `supabase/tests/test_api_keys_history_reconstruct_marker.sql` (27 annotated arms, no sentinel), `scripts/pg-lane/fixtures/41-fixture-api-keys-user-id-fk.sql:17` (comment), `docs/sql-gate-lineage.md:312-342` (history), `.github/workflows/ci.yml:3983,4225,4420` (table rows and prose), `scripts/mutation-floors.mjs`, the four pin tests in Pitfall 5.

### 3.3 Function DROP precedent (what PR #1185 did in `supabase/schema/functions` and elsewhere)
Files it touched for a DROP: forward migration with `DROP FUNCTION public.<name>(<exact arg types>)` + `DROP TABLE` + catalogue verify; `down/<ts>-rollback.sql` (775 lines); deleted four `supabase/schema/functions/*.sql` (the snapshot is regenerated by `npm run schema:functions`, `--check` gates it); `scripts/dump-sql-functions.ts` +52 (four `baseline-only` ratchet rows); `scripts/baseline-content-drift-check.mjs` (COMPARED_FLOOR LOWERED 136 to 132 with prose); `scripts/mutation-floors.mjs`; `src/__tests__/{drift-check-scripts,gate-family-meta,lint-sql-gates,mutation-annotation-parser,mutation-runner-floors}.test.ts`; `.github/workflows/ci.yml` sentinel table; `scripts/prod-body-drift-check.sh` pathspec fix (`:(glob)supabase/migrations/*.sql` so `down/` files are not scanned); `src/lib/database.types.ts`; `scripts/check-gdpr-export-coverage.ts` DROP-TABLE awareness; CHANGELOG, TODOS, VERSION, package.json. The baseline stayed carrying the dropped objects until the bot re-dump; the ratchet rows bridged that.

### 3.4 Migration conventions (read this session)
- File name `YYYYMMDDHHMMSS_<snake>.sql` (14 digits); rollback `supabase/migrations/down/<same 14 digits>-rollback.sql`. Newest on main `20261127220100_api_keys_insert_fence.sql`; Phase 257 open at `20261128120000`. Pick PR-2's stamp above both at ship time and above the PROD ledger tip.
- `SET LOCAL lock_timeout = '3s';` first; no explicit transaction statements in the forward file; schema-qualify every object; catalogue-only `DO $verify$` with every variable DECLAREd up front and each RAISE a single literal (reviewer invariant), `lint-migration-data-dependence.mjs` has no opt-out.
- A DROP-only migration needs no `prod-body-ack` header (that is for `CREATE OR REPLACE` over a PROD body; `prod-body-drift-check.sh` has no DROP handling).
- New SQL gates carry per-arm `RED-UNDER:` prose + `RED-UNDER-M:` JSON twin (`sql`/`edit` steps) and a file-level `RED-UNDER-SETUP: {"apply":[fixtures..., migrations...]}`; reference file: `supabase/tests/test_strategy_analytics_unit_segments.sql:49-115`. Declare `ALL N ARMS EXECUTED` only if it should join the ci.yml anti-skip table.

### 3.5 What moves with the schema (checklist for the PR-2 plan)
`supabase/schema/functions/{get_admin_compute_jobs,backfill_api_keys_history_reconstructed_at}.sql` deleted (run `npm run schema:functions`); `NAME_SET_RATCHET` +2 rows, -1 stale row (Pitfall 4); `COMPARED_FLOOR` 151 to 149 (read off the run); mutation floors (-2 files, -35 arms before additions); `ci.yml` anti-skip (-1 file, -8 arms, row removed); the pin tests in Pitfall 5; `database.types.ts` (function entry, six column lines at 522-523, 555-556, 588-589); `src/__tests__/status-bridge-side-kinds-drift.test.ts` floor; display-labels; compute-state lists; down file; runbook line in `docs/runbooks/compute-queue.md`; TODOS deletions and the new dated entry; CHANGELOG naming F-8.

## Appendix D - DEAD-03 detail (section 5)

### 5.1 Inventory
- `managerSideKeyIds` defined `src/app/(dashboard)/allocations/lib/live-holdings-summary.ts:296`; only non-test caller `components/ScenarioComposer.tsx:184 (import), 4784-4792`. The summary arg `managerSideApiKeyIds` (`live-holdings-summary.ts:315`, `new Set(...)` at 332, branch at 401), `LiveHoldingsSummary.excludedManagerSide` (270, init 368, `addTo` 402). `allocatorEligibleApiKeyIds` itself is LIVE (`ScenarioComposer.tsx:2493,3384-3395`, `queries.ts:6148`) - KEEP it, `eligibleApiKeyIds` too.
- Verified fact behind "always empty": `src/lib/queries.ts:6148` reads `const allocatorEligibleApiKeyIds = eligibleKeyIds;`.
- Tests naming them: `live-holdings-summary.test.ts` (import 37, helper 219-225, 398-450, `describe("managerSideKeyIds ...")` 461-489, `describe("... excludedTrusted and excludedManagerSide")` 957-1015, 1049, 1152-1166, 1220-1244, 1374, 1464), `ScenarioComposer.test.tsx:18333-~18378` (one `it`, "D-20 (review round 2 WR-01) ..."), `HoldingsTabPanel.exposure-agreement.test.tsx:799`. Conservation-invariant tests at 1152-1244 mention the part; remove the part from the sum rather than the invariant.
### 5.2 `equityCurveSource`
- Type `src/lib/queries.ts:3068` `equityCurveSource: "derived" | "legacy";` (doc 3048-3066), producer 5206-5211 (`ready` => `"derived"`; else `curveForSource !== null ? "derived" : "legacy"`), `Pick` 5083, return 5312; schema `src/app/(dashboard)/allocations/widgets/lib/widget-data.ts:125` `equityCurveSource: z.enum(["derived", "legacy"]).optional(),`; reader `widgets/performance/EquityChart.tsx:2242` `const equityCurveSource = d.equityCurveSource ?? "legacy";` with uses 2264-2305, `data-source` at 2451, label at 2298-2301 (`"Derived from per-key returns + flows"` vs `"Broker snapshot history"`); `phase-52-frozen-spine-guards.test.ts:229` is a prose mention only.
- Tests: `AllocationsTabs.*.test.tsx` x7 and `AllocationDashboardV2.rebuilding.test.tsx:354,389-402`, `AllocationDashboardV2.warmup.test.tsx:114`, `ScenarioComposer*.test.tsx` (`d11:225`, main 748, 19039-19139), `equity-curve.equitydailypoints.test.tsx:177-290` (label arms), `queries.test.ts:851-1010` (FLIPRETRY-03 pins the `"legacy"` stamp in the rebuilding state), `queries.my-allocation.test.ts:3323-4314`, `lib/__tests__/derive-refusal-rows.test.ts:72,153`.
- Design recommendation (planner's discretion): drop the `"legacy"` value by making the field `"derived"` only (type `equityCurveSource?: "derived"`, producer returns it when a trustworthy curve exists or the book is ready, otherwise omits it), keep `derivedCurveComputedAt`, and have `EquityChart` show no provenance line when the source is absent (Open Question 4). Update the FLIPRETRY-03 pins to assert "no stamp" instead of `"legacy"`.
### 5.3 Can stored data carry `"legacy"`?
No (verified): the value is computed per request inside `getMyAllocationDashboard` and handed to the page as props; `grep -rl "equityCurveSource\|equity_curve_source"` outside `src/` and tests finds only CHANGELOG/TODOS prose (no migration, no SQL, no script, no seed). The only Next caches in the repo are `unstable_cache` in the factsheet page (`src/app/factsheet/[id]/v2/page.tsx:4,246`) and the share page, neither carries this payload; `next.config.*` has no `cacheComponents`/`staleTimes` hit; `localStorage` use in `AllocationsTabs.tsx` is the `allocations.ui_v2` UI-state codec, not the payload. The widget boundary uses `onInvalid: "empty"` for this schema (`EquityChartWidget.payload-contract.test.tsx`; `widget-boundary.tsx:124-158`), so a narrowed enum never throws: an old client-side RSC payload carrying `"legacy"` across a deploy would render the empty state for one view. If that is unacceptable, tolerate it at parse: `.optional().catch(undefined)` [A1] or keep the schema field as `z.string().optional()` and narrow in the reader.

## Appendix E - Write-scope collisions with open branches (item 7)

Measured with `git diff --name-only origin/main...<branch>` and `git diff -U0` hunk positions from `/Users/<user>/claude-projects/quantalyze` on 2026-11-28 (origin/main `a407333d4`).
| Branch (PR) | Files that overlap this phase's targets | Target symbols touched | Semantic collisions |
|---|---|---|---|
| `gsd/phase-252-mtm-pr` (not an open PR now; branch ahead 1) | `analytics-service/services/closed_sets.py` (+8 lines at about 219-220, a comment paragraph), `services/job_worker.py` (hunks at old lines 13592-16482), `src/lib/closed-sets.ts` (+7, comment) | none of `perp_quote` (351), `TIMEOUT_PER_KIND` (1090-1105), the cap hook (20405-20591), `dispatch` arms (20698) | none; `test_stitch_composite_job.py:921` does `monkeypatch.setitem(_jw.TIMEOUT_PER_KIND, "stitch_composite", 1.0)` (unaffected) |
| `gsd/phase-257-seedhold-pr` (#1419) | `services/job_worker.py` (hunks old lines 125-3059), `services/exchange.py`, `services/trade_resume.py`; `supabase/migrations/20261128120000_compute_job_seed_hold.sql` + down + `supabase/schema/functions/set_compute_job_seed_hold.sql`; shared census files in Pitfall 6 | none by symbol; migration does not touch the CHECKs, registry or `_enqueue_compute_job_internal` (its `CREATE`/`ALTER` lines are for `set_compute_job_seed_hold` only) | its new gate seeds `'compute_analytics'`; shared floors/ratchet files |
| `ship/259-okxarchivefills` (#1421) | `services/job_worker.py` (one hunk at old line 3764), `services/exchange.py`, new `okx_archive_fills*.py`; none of `main_worker.py`, `equity_reconstruction.py`, `closed_sets.py` | none | `test_okx_archive_fills_chain.py` pins `len(TIMEOUT_PER_KIND) == 16`; imports `_okx_bills_fetch_with_backoff` from `exchange.py` (not in `okx_bills_chain.py`, so nothing of ours) |
Re-run before each ship: `for b in <branch>; do git diff -U0 origin/main...$b -- analytics-service supabase src scripts .github | grep -nE "^\+\+\+ |^[-+].*(<symbol list>)"; done`.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH - nothing new; tools read from the repo.
- Architecture (PR split, parity gates): HIGH - each gate's source and assertion read; two reproduced by running the tool.
- Pitfalls: HIGH for 1-5, 7-8, 10-11 (read/ran); MEDIUM for 6 (open branches move).
- PROD runtime facts: not re-measured; they are CONTEXT's.

**Research date:** 2026-11-28
**Valid until:** about 2026-12-05 (fast-moving: three open branches and the bot re-dump change floors and the baseline)
