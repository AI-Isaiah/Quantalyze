# Phase 224: DEADLEFTOVERS — dead SQL, retired job kinds still enqueued and inert plumbing are retired - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Remove what looks alive and is not: the dead `get_admin_compute_jobs` function (DEAD-01), the retired `compute_analytics` kind's registry row and CHECK entries (DEAD-02), Phase 176's inert TS leftovers `managerSideKeyIds`, `excludedManagerSide` and the `"legacy"` `equityCurveSource` value (DEAD-03), the reconstruct cap and marker machinery and the crawl's orphans (DEAD-04), and the stale declarations in `src/lib/database.types.ts`, with a gate that keeps them out (DEAD-05).

Out of scope, by ROADMAP: `enqueue_poll_positions_for_all_strategies` and its `daily_enqueue_tick` caller (founder ruling F-8, 2026-11-23). Not touched, not edited, not re-based.

</domain>

<measurements>
## Measurements taken at discuss time (2026-11-28, read-only, marker query first on each database)

- PROD marker: PRODUCTION. TEST marker: TEST.
- PROD `compute_jobs` rows by kind: `compute_analytics` **0 rows** (no row at all, so no row created on any day inside the retention window: done rows go after 30 days, failed after 90). `reconstruct_allocator_history` 12 rows, all `failed_final`, last created 2026-10-23. `refresh_allocator_equity_daily` 52 rows, all `done`, last created 2026-11-01. No non-terminal row of any of these three kinds.
- TEST `compute_jobs`: 0 rows of all three kinds.
- PROD `cron.job` (first 300 characters of each command): no job names `compute_analytics`, `reconstruct_allocator_history`, `refresh_allocator_equity_daily` or `get_admin_compute_jobs`. The planner re-runs this on the FULL command text, plus `pg_proc.prosrc` and view definitions, on PROD and TEST (PROOF-01's census).
- No live enqueue of `compute_analytics` exists at HEAD: `_enqueue_compute_job_internal` (both overloads) raises on the kind (Phase 106), and no Python, TS or cron path names it as a kind to enqueue. The "daily enqueue" the TODOS entry names is the `poll_positions` one, which F-8 keeps. So DEAD-02's `compute_analytics` half is the registry row, the two CHECK lists and the code and tests that still name the kind as live.
- PROD `api_keys`: 3 keys have `history_reconstructed_at` set, 2 have `history_reconstruct_attempts > 0`.
- PROD `allocator_trade_reads` and `allocator_trade_read_windows`: 0 rows each.
- `compute_jobs.kind` has `compute_jobs_kind_fkey` to `compute_job_kinds(name)`, and the CHECK constraints `compute_jobs_kind_check` and `compute_jobs_kind_target_coherence` list kinds too.
- `database.types.ts` declares 84 functions. Against `supabase/schema/functions/*.sql`, exactly one has no file: `create_allocator_connected_strategy`.

</measurements>

<decisions>
## Implementation Decisions

### Shipping order (two PRs)
- PR-1 removes code only: every Python and TS reader or writer of the items below, and their tests. No migration. It ships, merges and is confirmed deployed (Railway and Vercel) before PR-2 merges. — **Reversibility:** costly — a migration auto-applies to PROD on merge with no human gate, while the worker deploys later, so a column or table drop that lands before the code stops reading it breaks live reads.
- PR-2 carries the one migration. Its timestamp sorts after the PROD ledger tip and after every open phase's migration (at discuss time Phase 257's `20261128120000`, PR #1419), and it merges after those. It re-bases any CREATE OR REPLACE on the latest definition across all migrations.

### DEAD-01: get_admin_compute_jobs
- The migration drops `get_admin_compute_jobs` by its exact signature, taken from `pg_proc` on PROD and TEST (every overload). Its `supabase/schema/functions/` file, its `database.types.ts` entry and its test arms go in PR-2. Comments that cite it as lineage (for example `route.ts`) may stay as lineage, and the `audit-coverage.test.ts` example string is changed to a function that exists.

### DEAD-02: the retired compute_analytics kind
- ⭐ **FOUNDER RULING 2026-11-28 (AskUserQuestion via the coordinator), verbatim choice: "Block it, delete later (Recommended)", option (b).** Research found that `scripts/extract-reference-inserts.mjs --audit` (CI) refuses a DELETE on `compute_job_kinds`, a table the TEST-restore replay fills, and a restore would re-insert the row. So: keep the `compute_analytics` registry row, remove the kind from both CHECK constraints, and book the extractor `delete:` class plus the removal of all three registry rows (`compute_analytics`, `reconstruct_allocator_history`, `refresh_allocator_equity_daily`) as one later change, around 2027-01-21.
- **Amended SC-2 (verbatim, supersedes the booked wording):** "No daily enqueue creates or tries to create a job of the retired `compute_analytics` family. The kind is removed from `compute_jobs_kind_check` and `compute_jobs_kind_target_coherence`, so no row of it can be inserted; its `compute_job_kinds` registry row stays, because CI's reference-insert audit refuses a DELETE on a replayed table, and goes with the two Phase 176 kind rows in one later change (extractor `delete:` class, around 2027-01-21). The CHECK removal goes only once a read-only PROD count of jobs created per day for the kind shows none and no queued row of it can still exist. `enqueue_poll_positions_for_all_strategies` and its `daily_enqueue_tick` caller are untouched (F-8)."
- The migration removes the kind from `compute_jobs_kind_check` and `compute_jobs_kind_target_coherence`, re-based on their newest definition (`20261026120000_okx_archive_rebuild.sql`). It does NOT delete the registry row. PROD and TEST both hold zero rows of the kind. The migration contains no data-reading DO-block guard (repo lint), so the zero-row precondition is the measurement above, re-taken immediately before PR-2 merges.
- One new dated TODOS entry owns the later change: the extractor `delete:` class, the three registry rows, and the two 176 kinds' CHECK entries and in-flight indexes.
- Every test fixture that inserts a `compute_analytics` row (SQL corpus, Python live tests, TS mocks) moves to a live strategy-scoped kind that keeps the test's meaning, and TS kind lists (`src/lib/compute-state.ts` and friends) drop it. The SQL gate that asserted the kind is still in the CHECK (`test_compute_analytics_kind_retired.sql`) is rewritten to assert it is gone from both CHECKs (the registry row stays, per the founder ruling above).
- `poll_positions`: untouched (F-8). The CHANGELOG names F-8 as the reason.

### DEAD-03: Phase 176 inert TS leftovers
- `managerSideKeyIds`, `excludedManagerSide` and the `"legacy"` `equityCurveSource` value are deleted with their tests. Before narrowing `equityChartWidgetDataSchema`'s enum, the planner checks whether any persisted or cached JSON (database rows, Next cache) can still carry `"legacy"`; if any can, the parse must still accept it rather than throw.

### DEAD-04: the reconstruct cap and marker machinery and the crawl's orphans
- Every item in `[176-RECONSTRUCT-CAP-MARKER-INERT]` is re-measured at HEAD before planning its deletion, because the entry's list is stale. Rule: an item with no caller is deleted; an item with a live caller stays and is recorded with its caller.
- Delete (PR-1, code): the ten cap and marker helpers, `_capture_history_reconstruct_capped`, `report_orphaned_capped_reconstructs` and its watchdog call, `TIMEOUT_PER_KIND`'s two retired-kind entries and the `main_worker` override, the TS `reconstructCappedKeyIds`, `historyReconstructFailed`, `RECONSTRUCT_JOB_KIND`, the Python and TS twin tests, and `test_the_d04_inert_helpers_stay` (retired or rewritten to pin the removal).
- Drop (PR-2, migration): `api_keys.history_reconstructed_at`, `api_keys.history_reconstruct_attempts`, their CHECK and column grants, and `backfill_api_keys_history_reconstructed_at`. The 3 marker values and 2 attempt counts on PROD belong to a job kind that no longer runs and have no reader once PR-1 is deployed. — **Reversibility:** one-way — a column drop loses those 5 values; the ROADMAP books these columns for removal by name.
- `services/trade_read_store.py`: deleted with `main_worker`'s `purge_expired` call (PR-1); its tables `allocator_trade_reads` and `allocator_trade_read_windows` (0 rows on PROD) are dropped in PR-2. — **Reversibility:** one-way — table drop; both are empty.
- `services/okx_bills_chain.py` and `services/okx_opening_balance.py` STAY: `scripts/walletoffset_probe.py` (the named action of open `[184-BINANCE-SFOX-OFFSET-WAIT]`), `scripts/derivegaps_probe.py` and `scripts/okx_chain_record.py` import them. Individual functions in them with no caller at all are deleted.
- The no-caller helpers (`perp_quote`, `sort_events_stable`, `is_price_gap_holding`, `close_on_or_before`, `gap_holds_the_day`) are deleted if the re-measure at HEAD, and again on the rebased tree before ship, still finds no caller outside their own tests.
- The `compute_job_kinds` rows `reconstruct_allocator_history` and `refresh_allocator_equity_daily` STAY in this phase, with their CHECK entries. PROD holds 64 terminal history rows of those kinds, the FK forbids deleting the kind rows while they exist, and this phase deletes no job history (standing rules: never delete queue history; keep data). Retention removes the `done` rows 30 days and the `failed_final` rows 90 days after creation, so the last row ages out by about 2027-01-21. The one new dated TODOS entry under DEAD-02 owns removing them after that date, with the extractor `delete:` class. — **Reversibility:** costly — the alternative, deleting 64 history rows in a migration, cannot be undone; waiting can be.

### DEAD-05: generated types
- Decision recorded: `src/lib/database.types.ts` is a hand-curated partial declaration (84 functions), not a full regeneration target, so no regeneration step is added. A static vitest gate asserts that every function declared under `Functions` has a file in `supabase/schema/functions/`, which every migration PR already updates. The gate goes RED today on `create_allocator_connected_strategy`, whose declaration is removed. The decision is written in the file's header comment and in the gate. No workflow file grows.

### INT-01: the first-hop sweep's "contact support" sentence (scope addition)
- ⭐ **FOUNDER RULING 2026-11-28 (via the coordinator), verbatim choice: "Debt, fix early v1.23 (Recommended)".** Phase 224 now owns INT-01, TODOS `[222-FIRST-HOP-SWEEP-CONTACT-SUPPORT]`. `first_hop_enqueue_sweep` (migration `20261124120400_first_hop_enqueue_sweep.sql`, lines 181-182) writes "Analytics has not started for this strategy: its first sync was never queued, and the automatic retry did not complete. Retry the sync, or contact support if this persists." into `strategy_analytics.computation_error`, a channel that does not exist.
- In the PR-2 migration: redefine `first_hop_enqueue_sweep` from its latest body (re-based across all migrations), with contact-form wording matching Phase 222's `computation_error_copy` arms; add an exact-match UPDATE of `strategy_analytics` rows still holding the old sentence; add a SQL gate that reads the sweep's body and fails on "contact support", shown RED first. The TODOS entry is deleted in the ship PR and named in the CHANGELOG.

### Decided autonomously
- [DEAD-02] Q: 'Rewrite _enqueue_compute_job_internal to drop its compute_analytics guard?' → Selected: 'No; the FK now rejects the kind, and re-basing two overloads of the hottest enqueue function for a dead-branch removal is risk with no gain. The guard comment is updated only if the planner finds a gate that requires it.' — cheap to undo: a later migration can remove the branch.
- [Census] Q: 'How is PROOF-01's census of cron.job and RPC callers recorded?' → Selected: 'Full-text match on cron.job.command, pg_proc.prosrc and pg_views on PROD and TEST, plus a repo grep, pasted verbatim in the PR-2 plan SUMMARY.' — cheap to undo: a read-only record.
- [Scope] Q: 'How are write scopes listed while Phases 252, 257 and 259 edit job_worker.py and closed_sets.py?' → Selected: 'By symbol, and caller greps re-run on the rebased tree before each ship.' — cheap to undo: planning convention.

### Claude's Discretion
- How many plans, and their waves, inside the two-PR order above.
- Which live kind each moved test fixture uses, provided the test still means what it meant.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `supabase/schema/functions/*.sql`: one file per function, updated in each migration PR (Phase 257's PR adds one), so it is the schema-side reference for the DEAD-05 gate.
- `scripts/lint-migration-data-dependence.mjs` refuses new data-reading DO-block guards.

### Established Patterns
- Migrations: forward file plus `supabase/migrations/down/<ts>-rollback.sql`, a self-verify that reads the catalogue (not data), a SQL gate in `supabase/tests/` with `RED-UNDER` annotations, and census pins that move with a new gate file or arm (`scripts/mutation-floors.mjs`, the floor tests).
- Baseline re-dumps are pushed to main by a bot after the PROD apply (Phase 258), so the next version is picked above it.

### Integration Points
- `analytics-service/services/equity_reconstruction.py`, `services/job_worker.py` (cap hook, dispatch, `TIMEOUT_PER_KIND`), `main_worker.py` (watchdog, `trade_read_store.purge_expired`).
- `src/app/(dashboard)/allocations/lib/live-holdings-summary.ts`, `AllocationDashboardV2.tsx`, the composer's partial-book note, `EquityChart`'s freshness stamp and `equityChartWidgetDataSchema`.
- `src/lib/compute-state.ts` kind lists; `src/app/api/admin/compute-jobs/route.ts`.

</code_context>

<specifics>
## Specific Ideas

- PROOF-01 applies to every gate: RED on pre-fix code or a neutered copy with its named arm, restored from a byte backup (`cp` back, `cmp`), then GREEN, recorded verbatim in the plan SUMMARY.
- The ship PRs delete `[169-DEAD-ADMIN-JOBS-RPC]`, `[176-INERT-LEFTOVERS]`, `[176-RECONSTRUCT-CAP-MARKER-INERT]`, `[164.5-STALE-GENERATED-TYPES]` and the retired-kinds entry (its `compute_analytics` half closes here; its `poll_positions` half is not acted on, per F-8), and name them in the CHANGELOG. Each entry is deleted in the PR that closes it.

</specifics>

<deferred>
## Deferred Ideas

- One later change (about 2027-01-21, one new dated TODOS entry): the extractor `delete:` class, then the `compute_analytics`, `reconstruct_allocator_history` and `refresh_allocator_equity_daily` registry rows, and the two 176 kinds' CHECK entries and in-flight indexes once retention has emptied their history (founder ruling 2026-11-28).
- Removing the `compute_analytics` guard branch from `_enqueue_compute_job_internal` (see Decided autonomously).

</deferred>
