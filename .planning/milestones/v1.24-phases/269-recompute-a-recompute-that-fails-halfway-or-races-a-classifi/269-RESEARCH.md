# Phase 269: RECOMPUTE - Research

**Researched:** 2026-12-09
**Domain:** analytics-service job worker (hop-1 `derive_broker_dailies` / hop-2 `compute_analytics_from_csv`), `compute_jobs` queue, Next.js `csv-finalize` route
**Confidence:** MEDIUM-HIGH (every code claim below was read at HEAD `8ea7d2d8f`; the two design recommendations are reasoned, not yet executed)

> Read-only research. No source file was edited, nothing was written to PROD or TEST, no PROD query was run (CONTEXT's own measurement was reused). Line numbers are readings at HEAD, not anchors; cite by symbol.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**DEBT-10 — scope of the restore**
- The restore widens the EXISTING D-15 guard and nothing else: it runs only when hop 2 holds a protectable snapshot (a recognised `LEDGER_REFRESH_SINGLE_KEY_SOURCE` marker and a terminal-success pre-refresh publish state, i.e. `_publish_snapshot is not None`). Every other hop-2 failure stays on today's LOUD path, byte-unchanged. Fail-safe direction is unchanged: anything unrecognised means no restore. — **Reversibility:** costly — it is the contract every refresh failure path and its tests pin; widening it later to the loud path would un-hide failures the guard is designed to show.
- Both hop-2 exits restore: the five guarded terminal-failure stamps AND the F3 abort path (`_restore_publish_state_on_abort`, budget timeout / cancellation). A protected abort that restores publish state but leaves hop 1's flags/series in place is the same defect.
- The snapshotted set is exactly the one REQUIREMENTS.md DEBT-10 names: `data_quality_flags`, the by-basis scalar columns hop 1's strategy-mode prestamp writes (the planner enumerates them from the `_prestamp_payload` construction, not from this line), and every `strategy_analytics_series` row hop 1 persists or heal-deletes (`persist_basis_series` for the three bases). A row that was ABSENT at hop-1 entry is restored as absent (hop 1's new row deleted).
- **Boundary, stated so it is a decision and not an omission:** hop 1 also writes `csv_daily_returns` (dailies upsert + span delete), `allocator_equity_derived`, an `api_keys` unit stamp and MT5 clock readings. These are NOT snapshotted. They are key-level, verified derive outputs that hop 2 consumes and other readers share; the requirement's "That means …" sentence enumerates the three items above as "everything hop 1 wrote" for this purpose. The phase handback surfaces this boundary to the founder.

**DEBT-10 — where the snapshot lives**
- Snapshot once per refresh chain, at hop-1 entry, before the first hop-1 write. A RETRIED hop-1 attempt must not re-snapshot its own half-written state: the planner chooses the mechanism (e.g. keep the first attempt's snapshot, keyed to the chain), and a test drives a retry. — **Reversibility:** costly — the snapshot's shape becomes a contract between two job kinds that can run on different workers and deploy versions.
- Storage is chosen at plan time against the measured sizes below. Preference order: (1) carry it across the chain edge in the hop-2 job's metadata, as `publish_status` already rides, if the researcher confirms `compute_jobs.metadata` and `_record_enqueue_dedup` handle the size and a deduped enqueue cannot lose it; (2) otherwise a service-role-only side table (a migration under V-3, migration-reviewer + rls-policy-auditor clean before merge). Option (2) is one-way once applied.
- A deduped hop-2 enqueue (REUSE-01, an existing unmarked job absorbs the marked enqueue) must not apply a snapshot it does not own; the existing "protection LOST, not laundered" direction holds.

**DEBT-12 — mechanism (chosen at plan time, constraints fixed here)**
- Measured 2026-12-09: `_enqueue_compute_job_internal` (current body `supabase/schema/functions/_enqueue_compute_job_internal.sql`, source migration `20261114130000`) dedupes on target + kind + in-flight status and IGNORES `p_idempotency_key`; a unique in-flight index backs that. So "a distinct idempotency key" cannot escape the dedupe without a queue migration. Phase 211's `_record_enqueue_dedup` side record of an absorbed caller's metadata exists and may be usable.
- The worker reads `asset_class` once in `run_csv_strategy_analytics`'s strategy probe (`_strategy_row`) and consumes it at `periods_per_year_for_asset_class`.
- Acceptance the mechanism must meet, whatever it is: (a) a case-3 fill is never refused; (b) the final figures use the new class for EVERY interleaving, including the tail sliver after the worker's last read and before its terminal write/mark-done, and including a dropped `after()` enqueue (the route's own comments record that the enqueue is not guaranteed); (c) a test drives a fill landing mid-compute and shows the final figures on the new class. A plain re-read followed by an ordinary upsert only moves the sliver, so it does not meet (b) on its own.
- Recommendation for the planner: prefer the design that leaves the global dedupe invariant untouched (worker-side compare-and-set atomic with the terminal write, plus a guaranteed follow-on when the class moved after it), and change the queue only if measurement shows that cannot close (b). — **Reversibility:** costly if it changes `_enqueue_compute_job_internal` / `mark_compute_job_done` (every job kind depends on them; a migration under V-3), reversible if it stays inside the worker and the route.
- The 409 copy for case 3 is removed with the refusal. The fill's success message must stay true: it may say the classification was applied, and must not promise figures that are not yet recomputed.

**Decided autonomously (CONTEXT)**
- [DEBT-10] Q: "Which test layer proves the restore?" → Selected: "analytics-service pytest driving a hop-2 failure on a protected refresh and asserting each snapshotted column and series row equals its hop-1-entry value, plus an abort-path case and a hop-1 retry case" — tests are local files, cheap to change.
- [DEBT-12] Q: "Which test layer proves the fill?" → Selected: "a route test (vitest) that case 3 now fills, plus a worker/integration test of a fill landing mid-compute; a SQL gate arm only if the mechanism adds SQL" — tests are local files.
- [PROOF-01] Q: "How is each gate shown able to fail?" → Selected: "neuter the restore / the CAS on a byte backup, record the RED line, cp back, cmp, record GREEN, all verbatim in the plan SUMMARY" — process, no persisted state.
- [Plan split] Q: "How are plans split?" → Selected: "by requirement: DEBT-10 and DEBT-12 touch different code and can run in one wave; a closing plan carries V-4 (delete the two TODOS entries) and the phase gate" — plan files are cheap to reshape before execution.

### Claude's Discretion
- Exact names of new helpers, metadata keys and log lines.
- Whether DEBT-10's snapshot read reuses the existing `_read_last_success_row` read at hop-1 entry or adds one, as long as it is taken before the first hop-1 write.

### Deferred Ideas (OUT OF SCOPE)
- Truth-table case 2 (stored KPIs present on a never-classified row) still refuses; not named by DEBT-12.
- 161.1-D6 (mint `publish_status` at SQL enqueue time) stays open.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| DEBT-10 | A hop-2 failure restores everything hop 1 wrote (`data_quality_flags`, by-basis scalars, persisted basis series), snapshotted at hop-1 entry. A test drives a hop-2 failure and shows every hop-1 write restored. | Sections "DEBT-10 enumeration", "Snapshot transport" (metadata is a dead end, side table + SQL capture/restore), "Retry hazard" (restore only on a FINAL hop-2 failure), "Validation Architecture". |
| DEBT-12 | A CSV `asset_class` fill that arrives while a recompute is in flight is applied to the figures instead of refused (409). A test of a fill landing mid-compute shows the final figures on the new class. | Sections "DEBT-12 interleavings", "Candidate mechanisms scored", "Recommended mechanism" (post-mark-done class check + awaited fill enqueue; no queue change), "Validation Architecture". |
</phase_requirements>

---

## BANNER — read before planning (founder-gate candidates)

1. **CONTEXT's preferred transport (1), snapshot on `compute_jobs.metadata`, is IMPOSSIBLE.** `compute_jobs` carries `CONSTRAINT "compute_jobs_metadata_size_bounded" CHECK ((("metadata" IS NULL) OR ("octet_length"(("metadata")::"text") <= 8192)))` [VERIFIED: supabase/schema/baseline.sql:1989]. CONTEXT's PROD measurement puts the largest `cash_settlement` series payload at 18,054 bytes as text [CITED: 269-CONTEXT.md "Snapshot size, measured"], already 2.2x the cap, growing about 47 bytes per day. An oversize `p_metadata` fails the INSERT in `_enqueue_compute_job_internal`, and that INSERT is the LAST thing hop 1 does after all its writes have landed. So the attempt would raise at the chain edge in exactly the half-written state DEBT-10 exists to prevent. `_record_enqueue_dedup` also truncates a caller payload over 8192 bytes to `{"oversize_bytes": n}` [VERIFIED: supabase/schema/functions/_record_enqueue_dedup.sql, `CASE WHEN v_bytes > 8192 THEN jsonb_build_object('oversize_bytes', v_bytes)`]. **Result: CONTEXT's own fallback (2), a service-role-only side table, is the only route, and it is a V-3 migration (one-way once applied).** CONTEXT pre-authorised (2) "otherwise", so this is a heads-up rather than a stop; the orchestrator decides whether to surface it to the founder before planning. The size gate itself did not trip, the transport axis did.
2. **Restoring on EVERY failed hop-2 attempt would make a successful retry WORSE than today.** Hop-2 failures are retried (`unknown`/`transient` kinds go `failed_retry` until `attempts >= max_attempts`; only `permanent` ends at once). A retry that then succeeds writes only the headline, so if attempt 1 had already restored hop 1's flags/by-basis/series to their pre-refresh values, the published result is a NEW headline beside OLD by-basis scalars, OLD mtm/smoothed series, OLD `unit_segments`, OLD `series_completeness`, and a flags rebuild that carries OLD guard keys. **The restore must run only on a hop-2 failure that is FINAL for the chain** (permanent kind, or `attempts >= max_attempts`). The handler already has the precedent (`job.get("attempts") >= job.get("max_attempts")` is used at several hop-1 sites). This refines "restore on the hop-2 failure path" and should be recorded as a decision.
3. **DEBT-12 recommended mechanism is not crash-safe** (worker process death in the millisecond between mark-done and the post-done class check, coinciding with a fill in that same window). A fully durable alternative exists (a "recompute owed" predicate plus a sweep, a migration, with an unmeasured PROD blast radius). Section "Candidate mechanisms scored" gives the trade; the residual is listed in the Assumptions Log as A3 for confirmation.

---

## Summary

**DEBT-10 is not implemented** (re-confirmed): the chain edge (`_enqueue_csv_analytics` inside `run_derive_broker_dailies_job`) forwards only `source`, `chained_from`, `publish_status`, `publish_warned`, and hop 2's five guarded arms plus `_restore_publish_state_on_abort` restore only `computation_status` and `computation_warned`. Hop 1 writes exactly five `strategy_analytics` columns (`strategy_id`, `data_quality_flags`, `series_completeness`, `unit_segments`, `metrics_json_by_basis`) in one prestamp upsert, plus up to three `strategy_analytics_series` rows (`mtm_daily_returns`, `cash_settlement`, `smoothed_mtm_daily_returns`) persisted or heal-deleted before it. Hop 2 ALSO overwrites `cash_settlement` itself before `_mark_complete`, and its heal-delete is skipped on the protected path, so a failure injected after that point leaves hop 2's own cash row in place; a restore to hop-1-entry state covers both writers. The snapshot belongs in a service-role-only side table whose capture and restore are each ONE SQL function call (one transaction, series `computed_at` preserved exactly, no 20-60 KB round trip through Python, trivially shield-safe on the abort path). Hop 2 learns the chain through a tiny `refresh_snapshot_job_id` on its metadata (the hop-1 job id).

**DEBT-12 needs no queue change and no migration.** The dominant failure is a fill committing while hop 2 is mid-compute; the sliver is a fill committing after hop 2's terminal write but before `mark_compute_job_done` flips the job out of the dedupe set (the route's enqueue then dedupes onto a job that is about to finish). A worker compare-and-set at the terminal write cannot close that sliver (the write would be a Python upsert with provenance fallbacks, and the fill can still land after it). What closes it is a **state-based class check AFTER the job is confirmed `done`**: compare the persisted `cash_settlement` series `conventions.periods_per_year` with `periods_per_year_for_asset_class(strategies.asset_class)` and enqueue a follow-on when they differ, plus an **awaited** (not `after()`) enqueue on the fill arm so a dropped enqueue is loud. Both halves leave `_enqueue_compute_job_internal`, `mark_compute_job_done` and every migration untouched.

**Primary recommendation:** DEBT-10 = side table + SQL `capture`/`restore` functions keyed by the hop-1 job id, capture just before hop 1's first `strategy_analytics`/series write, restore only on a final hop-2 failure; DEBT-12 = remove the `'computing'` refusal, await the fill's enqueue, and add a post-done class check hook (`DispatchResult.after_done`, run by `main_worker` only when `_safe_mark` confirmed the done-mark).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Snapshot capture / restore of hop-1 outputs | Database (SECURITY DEFINER functions, one txn each) | Analytics worker (calls them, decides WHEN) | Atomicity, preserved `computed_at`, no large payload through Python |
| Chain identity across hop 1 → hop 2 | Analytics worker (job id on hop-2 metadata) | Database (`compute_jobs.metadata`, 8 KB cap fits a uuid) | Only a reference rides the edge |
| Final-failure decision (restore or not) | Analytics worker handler (`attempts`/`max_attempts`) | — | Queue state is already in the claimed `job` dict |
| Classification fill (apply `asset_class`) | API / route (`csv-finalize`) | Database (`strategies` CAS UPDATE) | Unchanged owner; only the refusal and the enqueue await change |
| Guaranteeing figures match the class | Analytics worker (post-done class check) | Route (awaited enqueue) | The worker owns the figures; the route owns the clock write |
| Dedupe invariant | Database queue (`_enqueue_compute_job_internal`) | — | Deliberately NOT touched |

## Standard Stack

No new libraries. Everything is in-repo.

### Core
| Component | Version | Purpose | Why Standard |
|-----------|---------|---------|--------------|
| supabase-py `rpc` via `db_execute` | pinned in `analytics-service/requirements.txt` | Call the new capture/restore functions | Every other worker write goes through `db_execute` (WEDGE-01) |
| `persist_basis_series` / `_KIND_BY_BASIS` | in-repo | Source of the three kinds | `_KIND_BY_BASIS: dict[str, str] = {"mark_to_market": KIND_MTM_DAILY_RETURNS, "cash_settlement": KIND_CASH_SETTLEMENT, "smoothed_mtm": KIND_SMOOTHED_MTM,` with `KIND_MTM_DAILY_RETURNS = "mtm_daily_returns"`, `KIND_CASH_SETTLEMENT = "cash_settlement"`, `KIND_SMOOTHED_MTM = "smoothed_mtm_daily_returns"` [VERIFIED: analytics-service/services/basis_series.py:122-143] |
| pytest (analytics-service), vitest (root), SQL gates (`supabase/tests/*.sql`) | in-repo | Proof layers | Established |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Side table + SQL capture/restore | New `kind` row in `strategy_analytics_series` (the column is "unconstrained TEXT by documented design", `basis_series.py:124-129`) | No migration, but: the RPC `upsert_strategy_analytics_series_batch` stamps `computed_at = now()` and is `ON CONFLICT DO UPDATE` (no insert-if-absent, so "once per chain" needs a read-then-write race), every restore would round-trip ~20-60 KB through Python and run as 3-5 separate statements (non-atomic), and a "snapshot" kind lives beside rows readers key by bare `(strategy_id, kind)`. Listed for completeness only. |
| Snapshot on hop-2 metadata | — | Dead (8192-byte CHECK, banner item 1). |
| Python-side restore (payload in place + series RPC) | — | Adds status-writing dict keys the JOB-01 census reads, 3-5 non-atomic statements on the shielded abort path, loses series `computed_at`. |

**Installation:** none. **Package Legitimacy Audit:** no external packages are installed by this phase, so the audit is empty by construction (`Packages removed: none`, `Packages flagged: none`).

## Architecture Patterns

### System Architecture Diagram

```
 marked refresh fan-out (SQL)                                 csv-finalize route (fill)
          |                                                          |
          v                                                          | U: UPDATE strategies SET asset_class (CAS category_id IS NULL, awaited)
 HOP 1  derive_broker_dailies  (job J1, retried keeps id)            | E: enqueue compute_analytics_from_csv   <-- dedupes onto a running job
   entry: read publish state (terminal-success?)                     v
   crawl ...                                              strategies.asset_class  (moves at U)
   [NEW] capture_refresh_snapshot(strategy, J1)  -- idempotent per J1, one txn
   _read_last_success_row -> series persists (mtm, cash, smoothed) -> prestamp upsert
   chain edge: enqueue hop 2 with {source, publish_status, publish_warned, [NEW] refresh_snapshot_job_id=J1}
          |
          v
 HOP 2  compute_analytics_from_csv (job J2)       probe asset_class (P) -> _mark_computing -> compute -> cash series persist -> _mark_complete (W)
   failure arms x5 + abort arm                                                                         |
     protected AND chain id present AND FINAL attempt  --> [NEW] restore_refresh_snapshot(strategy, J1) |
     else: today's behaviour byte-unchanged                                                              v
                                                   handler returns DONE -> main_worker: mark_compute_job_done (D)
                                                                           [NEW] if confirmed: after_done(): read stored ppy vs current class
                                                                           mismatch -> enqueue_compute_job follow-on (job is done, so it is NOT absorbed)
```

### Recommended Project Structure
```
supabase/migrations/<ts>_refresh_snapshot.sql        # table + capture + restore (V-3)
supabase/migrations/down/<ts>-rollback.sql           # house convention
supabase/tests/test_refresh_snapshot_capture_restore.sql   # new SQL gate, RED-UNDER twins
analytics-service/services/job_worker.py             # capture call, chain-edge key, handler passes chain id + final flag, after_done check
analytics-service/services/analytics_runner.py       # restore helper called from the 4 try-arms, the re-issue, and the abort arm
analytics-service/main_worker.py                     # run DispatchResult.after_done when _safe_mark returned False
src/app/api/strategies/csv-finalize/route.ts         # remove computeInFlight refusal, await fill enqueue
```

### DEBT-10 enumeration (Q1) — hop 1, in order, strategy mode, success path

All in `run_derive_broker_dailies_job` [VERIFIED by reading the whole region 13930-14470 and grepping every `.table("strategy_analytics*")`, `.upsert(`, `.delete()`, `persist_basis_series`, `.rpc(` in the function; the only `.rpc(` writers are `MARK_KEPT_FIGURES_RPC` (compute_jobs metadata, failure path) and `enqueue_compute_job`]:

| # | Step (symbol) | Table / column(s) | Notes |
|---|---------------|-------------------|-------|
| 0 | `_read_entry_publish_state` (gated on `LEDGER_REFRESH_SINGLE_KEY_SOURCE`) | read `computation_status, computation_warned` | publish state; runs EVERY attempt (retry reads a possibly-moved row) |
| 1 | venue crawl; key-level writes | `csv_daily_returns`, `allocator_equity_derived`, `api_keys` unit stamp | NOT in scope (CONTEXT boundary) |
| 2 | `_prestamp_payload` dict constructed | — | keys: `strategy_id`, `data_quality_flags` (is `_prestamp_flags`), `series_completeness`, `unit_segments`; `metrics_json_by_basis` is assigned LATER |
| 3 | `_read_last_success_row` via `db_read_with_retry` | read `data_quality_flags, computed_at` | runs EVERY attempt; the existing read, **before any snapshotted write** |
| 4 | `_persist_mtm_series` | series kind `mtm_daily_returns`: upsert, or heal-DELETE (`result=None`) | ALWAYS runs |
| 5 | `_persist_cash_series` | series kind `cash_settlement`: upsert, or DELETE on the `ValueError` arm | ALWAYS runs |
| 6 | `_persist_smoothed_series` | series kind `smoothed_mtm_daily_returns` | ONLY `if smoothed_attempted` (options books) |
| 7 | `_prestamp_payload["metrics_json_by_basis"] = _by_basis_obj or None`; `_prestamp_flags[LAST_SUCCESS_SNAPSHOT_KEY] = _last_success`; binance flags carried; `_prestamp_dq_flags` upsert | `strategy_analytics`: **`data_quality_flags`, `series_completeness`, `unit_segments`, `metrics_json_by_basis`** (+ `strategy_id` key) | one upsert; status columns untouched |
| 8 | marker live re-read, then `_enqueue_csv_analytics` | `compute_jobs` insert | metadata `{source, chained_from, publish_status, publish_warned}` |

The four `strategy_analytics` columns are all real columns: `data_quality_flags`, `metrics_json_by_basis`, `series_completeness`, `unit_segments` [VERIFIED: supabase/schema/baseline.sql:15453, :15457, :15459, :15464, e.g. `"unit_segments" "jsonb",`]. `series_completeness` and `unit_segments` are NOT named in CONTEXT's sentence but ARE hop-1 prestamp columns, so they belong in the snapshot (otherwise the "by-basis scalars" restore is incomplete: a restored `metrics_json_by_basis` beside a new `unit_segments` is the same mixed-generation defect). **A row absent at entry cannot be on the protected path** (`_refresh_publish_status` terminal-success implies the row existed), so only the "series row absent at entry, delete on restore" arm needs handling, per kind.

Hop 1 failure arms (`_stamp_strategy_analytics_failed` D-15 error-only branch, `_heal_delete_basis_series`) are hop-1 failures, out of DEBT-10's scope.

**Hop 2, what each exit writes on the PROTECTED path today** (`run_csv_strategy_analytics`):

| Exit | Payload / write on protected path | Heal-delete? |
|------|-----------------------------------|--------------|
| `_mark_failed` (insufficient history) | status/warned restored, `data_quality_flags` POPPED, `computation_error*`, `computing_started_at: None` via `_guard_failure_payload_inplace` | no |
| `_mark_truncated` (`PaginatedSelectTruncated`) | same | no |
| `_mark_config_failed` (`ReturnsDenominatorConfigError`) | same | no |
| `_mark_unrecoverable` primary payload | same | `_heal_delete_cash_series` runs `if _publish_snapshot is None:` ONLY, so NOT on the protected path [VERIFIED: analytics_runner.py:2943-2947, quoted above] |
| `_mark_unrecoverable` PGRST204 re-issue payload (`_unrecoverable_reissue_payload`) | same, no `computing_started_at` key (JOB-01 exempt-by-shape, `EXPECTED_STAMP_OMISSION_EXEMPT`) | no |
| `_restore_publish_state_on_abort` | `computation_status`, `computation_warned`, `computing_started_at: None`, curated `computation_error` + provenance; no flags rebuild; shielded `db_execute` | no |

**Does hop 2 persist basis series itself?** Yes on the success path: `_persist_cash_series` (kind `cash_settlement`) runs BEFORE `await db_execute(_mark_complete)`, then sibling kinds via `upsert_strategy_analytics_series_batch` AFTER `_mark_complete` (failure of that is swallowed, run still returns complete). So a failure at `_mark_complete` or earlier-than-it-but-after-the-cash-persist leaves hop 2's cash row (not hop 1's) on a protected row, because the heal-delete is skipped. Hop 2 never writes `mtm_daily_returns` or `smoothed_mtm_daily_returns`. A restore to the hop-1-ENTRY state fixes both writers; the test MUST inject its failure after the cash persist (at `_mark_complete`), not only at an early arm.

### Snapshot transport (Q2) — measurements and recommendation

| Question | Finding |
|----------|---------|
| Size limit on `compute_jobs.metadata`? | YES, 8192 bytes, hard CHECK (banner item 1). |
| Validation in `enqueue_compute_job`? | None of its own; it forwards `p_metadata` to `_enqueue_compute_job_internal`, which INSERTs it, so the CHECK is the only gate and it fires AFTER hop 1's writes. |
| `_record_enqueue_dedup` on a deduped enqueue (REUSE-01)? | Does NOT merge the caller's metadata into the existing job (records it in `compute_job_dedup_events`, oversize replaced by `{"oversize_bytes": n}`); the existing job keeps its own metadata, so a deduped marked enqueue LOSES anything it carried. That is the existing "protection LOST, not laundered" direction and it holds for a small reference key too. |
| How `compute_analytics_from_csv` reads/validates it | `run_compute_analytics_from_csv_job`: `_source == LEDGER_REFRESH_SINGLE_KEY_SOURCE` gates `publish_status`/`publish_warned` and hands them to `run_csv_strategy_analytics(refresh_source=, refresh_publish_status=, refresh_publish_warned=, job_id=)`. The runner re-validates `refresh_publish_status in STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES` (`frozenset({"complete", "complete_with_warnings"})` [VERIFIED: job_worker.py:1214-1216]). A new `refresh_snapshot_job_id` follows the same shape (read only when marked, validate as uuid string, pass keyword-only, default `None`). |
| Does a hop-1 retry re-run the entry snapshot read after hop 1's writes landed? | YES. `_read_entry_publish_state` and `_read_last_success_row` both execute on every attempt, and the claim re-uses the same `compute_jobs` row (`failed_retry` is claimable; `attempts = attempts + 1`). A retry after the chain-edge `RefreshMarkerRereadUnavailable` (raised AFTER the prestamp landed) is the live case. So the snapshot must be keyed to the chain and be insert-if-absent. |
| How to snapshot once per chain | Key = the hop-1 job id (`job["id"]`, stable across retries). Capture is one SQL function that does `INSERT ... ON CONFLICT (strategy_id) DO UPDATE ... WHERE existing.chain_job_id IS DISTINCT FROM EXCLUDED.chain_job_id`, so a retry (same chain id) is a no-op and a new chain replaces the old row, in one statement. |

**Recommended storage (decision for the plan): side table** `public.strategy_refresh_snapshots` (name is planner discretion), one row per strategy, `chain_job_id uuid NOT NULL` with NO FK to `compute_jobs` (job retention deletes would otherwise interact; the strategy FK `ON DELETE CASCADE` is enough), `analytics jsonb`, `series jsonb` (per kind `{payload, computed_at}` or `null` = absent), `captured_at`. House style for a service-role-only table is `compute_job_dedup_events` in migration `20261114130000`: `ENABLE ROW LEVEL SECURITY` (deliberately WITHOUT FORCE when the only writer is a SECURITY DEFINER owner function, with the reasoning in that migration), a deny-all policy, `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role`, then at most `GRANT SELECT ... TO service_role`.

Two SECURITY DEFINER functions (`SET search_path = public, pg_catalog`, EXECUTE for `service_role` only, plain `CREATE FUNCTION`):
- `capture_refresh_snapshot(p_strategy_id uuid, p_chain_job_id uuid) returns boolean` — copies the four `strategy_analytics` columns and the three series rows server-side; returns true when it captured, false when this chain already holds the row.
- `restore_refresh_snapshot(p_strategy_id uuid, p_chain_job_id uuid) returns text` — locks the snapshot row, returns `'no_snapshot'` on absent or chain mismatch (hop 2 then keeps TODAY's protected behaviour and logs ERROR), else UPDATEs the four columns, then for each of the three kinds DELETEs the live row and re-INSERTs the snapshot's `(payload, computed_at)` verbatim (absent kinds stay deleted). One transaction.

Why this beats Python-side: single statement atomicity (the user-visible "restores everything hop 1 wrote" claim becomes true as a transaction, which also answers the roadmap's "revisit atomicity" clause for the restore itself); series `computed_at` preserved (the RPC `upsert_strategy_analytics_series_batch` cannot do this: it writes `computed_at = now()` [VERIFIED: supabase/schema/functions/upsert_strategy_analytics_series_batch.sql, `SELECT p_strategy_id, key, value, now()` ... `computed_at = EXCLUDED.computed_at`]; among the readers inspected (`composite-read-path.ts` selects `payload` only; `ledger_refresh_staleness` reads the `daily_returns_grid` kind's `computed_at`) none reads the three kinds' `computed_at`, but that was not an exhaustive grep, and exact preservation costs nothing); no new `.table("strategy_analytics")` write site (the JOB-01 census counts stay `EXPECTED_STATUS_DICTS = 12` etc.); on the shielded abort arm it is one extra statement inside the existing `asyncio.shield(db_execute(...))` closure.

**Where to capture:** immediately BEFORE the existing `_read_last_success_row` read (after the crawl, before step 4), not at the entry publish-state read. Both are "before the first hop-1 write to the snapshotted set" (CONTEXT Claude's-discretion clause), but a capture at the entry read sits a whole venue crawl (minutes) before the first write, and the restore would erase any `data_quality_flags`/series change a sibling job made to the row during the crawl. The later site narrows that window to the gap between two reads. Gate it on the same two conditions as the publish snapshot (marked source from the claimed job metadata AND `_refresh_publish_status in STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES`), so an ordinary derive pays nothing and is byte-unchanged. Failure policy: follow the file's rule "a read before a write fails the job": a failed capture raises a TRANSIENT (a new exception beside `RefreshMarkerRereadUnavailable`) with nothing written, so the retry costs one queue round trip. The alternative (continue unprotected) is a silent downgrade and is rejected.

**Chain edge:** add `_metadata_out["refresh_snapshot_job_id"] = job.get("id")` only inside the existing `if _refresh_publish_status in STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES:` block AND only when the capture ran. A deduped enqueue discards it exactly like `publish_status`, so hop 2 then restores nothing.

### Retry hazard (new finding) — restore only on a FINAL failure

`mark_compute_job_failed`: `permanent` → `failed_final`; else `v_attempts >= v_max_attempts` → `failed_final`, else `failed_retry` [VERIFIED: supabase/schema/functions/mark_compute_job_failed.sql:82-89]; `attempts` is incremented at claim (`attempts = attempts + 1` in `claim_compute_jobs_with_priority`). Dispositions: `CsvInsufficientHistory` and `CsvMalformedDenominatorConfig` are `permanent`; `CsvComputationFailed` (catch-all) is `unknown` (retried); `PaginatedSelectTruncated` is classified permanent by `classify_exception`; the budget-timeout abort is dispatched transient. So:

- permanent arms: final at once, restore.
- catch-all and abort: restore only when `job["attempts"] >= job["max_attempts"]`.
- anything else: byte-unchanged protected behaviour (publish state restored, flags popped, hop-1 outputs left for the retry to build on).

Plumbing: the handler computes `final = isinstance(attempts, int) and isinstance(max_attempts, int) and attempts >= max_attempts` and passes `refresh_final_attempt: bool = False` (keyword-only) beside the chain id. Fail-safe: absent counts reads as NOT final (no restore), the same direction as the existing code at `_refusal_attempts`/`_clock_attempts`. Residual: a hop-2 job that ends `failed_final` through the watchdog/reclaim cap never runs the handler's arm, so nothing restores; state it in the SUMMARY as a known limit, not as covered.

### DEBT-12 interleavings (Q3)

Events: **R** route guard read (status/KPIs); **U** route `UPDATE strategies` (awaited, committed); **E** route enqueue (`after()`, may drop; passes only `p_strategy_id`, `p_kind`, `p_metadata`, so it dedupes onto any `pending`/`running`/`done_pending_children` job); **P** worker probe read of `asset_class` (the `strategies` select at the top of `run_csv_strategy_analytics`, before `_mark_computing`); **M** `_mark_computing`; **W** terminal write (`_persist_cash_series` then `_mark_complete`); **D** `mark_compute_job_done` flip `running → done` (`UPDATE compute_jobs SET status = 'done' WHERE id = p_job_id AND status = 'running' AND claim_token = p_claim_token` [VERIFIED: supabase/schema/functions/mark_compute_job_done.sql]). Always U < E (both in one request, U awaited first).

| # | Order | What happens today (case 3 refused) / with a plain re-read | Needs |
|---|-------|-----------------------------------------------------------|-------|
| 1 | U < P | worker reads the new class | nothing |
| 2 | P < U < W | stale-class figures written at W; E absorbed (job running) or dropped | follow-on AFTER W, not absorbable |
| 3 | W < U < D | **tail sliver**: figures written, status `complete`, job still `running`, so E absorbed; a worker re-read BEFORE W cannot see U | follow-on AFTER D |
| 4 | D < U | job done; E (if issued) inserts a FRESH job whose probe is after U | E must not be silently dropped |
| 5 | any, with E dropped | no recompute for 2 and 3 unless something else notices; Phase 143's sweep excludes `complete` | state-based detection, independent of E |
| 6 | any, **empty-series arm** (`args.rows.length === 0`): E is never issued | the fill lands, no enqueue exists on this arm | in-flight job (status `computing`) must self-correct; if no job is in flight there are no stored KPIs to be stale (case 3 requires all KPIs NULL) |
| 7 | `failed_retry` job in the middle | `failed_retry` is NOT in the dedupe set, so E inserts a fresh `pending` job; both probe after U | nothing new |

### Candidate mechanisms scored

Scored against the three failure modes: **absorbed** (rows 2-3), **dropped** (row 5), **never issued** (row 6). "Internal fns untouched" = leaves `_enqueue_compute_job_internal` and `mark_compute_job_done` byte-unchanged.

| Candidate | Absorbed | Dropped | Never issued | Internal fns untouched | Migration | Verdict |
|-----------|----------|---------|--------------|------------------------|-----------|---------|
| A. Worker re-read before W, then upsert | partial (row 2 only) | no | partial | yes | no | CONTEXT already says this only moves the sliver. Rejected alone. |
| B. Worker CAS atomic with W via a new SQL RPC | row 2 yes; row 3 NO (fill commits after W) | no | partial | yes | yes | Requires moving the terminal write (a Python upsert with the `upsert_or_drop_provenance` PGRST204/23514 fallbacks and many computed columns) into SQL, and STILL leaves row 3. Rejected. |
| C. `mark_compute_job_done` re-enqueues when `compute_job_dedup_events` shows an absorbed fill | racy: E's SELECT sees `running`, its event row can commit after D's check | yes | yes | NO (alters a global function every kind uses) | yes | Rejected: global blast radius and not airtight. |
| D. Queue supersede / distinct idempotency key | yes | n/a | n/a | NO | yes | The key is ignored by the dedupe (CONTEXT measured); supersede changes the dedupe invariant. Rejected. |
| E. Durable "recompute owed" predicate + sweep (state-based: stored `periods_per_year` vs current class) | yes | yes | yes | yes | yes (sweep fn + cron) | The only crash-safe option. Costs a migration, a cron registration, cooldown/burst design (`first_hop_enqueue_sweep` is the precedent, and it is large), and a mismatch population that is UNMEASURED on PROD (historical rows from before #597 backfills, finalize-wizard class changes). Must be scoped to rows with a stored cash series and a finalized, discovery-relevant status. Hold in reserve; not recommended for this phase. |
| **F. Post-done class check + awaited fill enqueue (RECOMMENDED)** | **yes** (check runs after D, so a follow-on is a FRESH job) | yes for in-flight (state-based, E not needed) and loud for post-D (awaited E) | yes (check does not depend on E) | **yes** | **no** | Python + TS only. Residual: worker death between D and the check (A3). |

**Why F is airtight over the enumerated events** (E awaited on the fill arm; check state-based, run after D is confirmed): let H be the check's read, H after D commits.
- U committed before H: H sees the moved class (stored `periods_per_year` from W vs `periods_per_year_for_asset_class(new)`), so it enqueues a follow-on. The job is already `done`, so the enqueue inserts a fresh job (or dedupes onto a job J2 that is still in flight, whose own post-done check closes the same induction).
- U committed after H: then U is after D, so E (after U) finds the job not in flight and inserts a fresh job whose probe is after U. If E fails, it was awaited, so the route answers loud (503) instead of dropping silently.
- Rows 2, 3, 5, 6 all fall in the first case; row 4 in the second. No row depends on E surviving.

**What F does not prove, and the plan must say so:** a mocked client cannot prove real concurrency. The proof is a deterministic event-sequence model (a scripted fake DB that applies U at each of the positions P<U<W, W<U<D, D<U), not a lock-order claim. The only SQL in this phase is DEBT-10's capture/restore, which are single-statement functions with no concurrency claim beyond one job per claim token.

**Mechanics for F.**
1. Route: delete the `if (computeInFlight) return refuse(...)` arm for the MEASURED `'computing'` status (acceptance (a)). **Planner decision (advisor flag):** today `computeInFlight` is `typeof storedKpis.computation_status !== "string" || storedKpis.computation_status === "computing"`, so it also fires on an ABSENT/non-string status (an unmeasured reading, "absence of a measurement never licenses moving the clock"). Recommend keeping a refusal for that corner only, with its own reason string and copy that does not say "being computed right now" (that sentence would be false there). Case 2 (stored KPIs present) and case 4 (other statuses) are unchanged.
2. Route: on `outcome.fillClassification`, run the enqueue awaited (`await` the body of `enqueueCsvAnalyticsAfter` extracted into a plain async function; keep the existing 40001 retry-once, the Sentry capture and the failed-placeholder behaviour for `after()` callers). On failure answer `CSV_PERSIST_FAIL` 503 with copy that says the classification WAS applied but analytics could not be queued and a resubmit will retry (the resubmit takes the already-classified arm, which no-ops the UPDATE and re-issues the enqueue). The fresh-create path keeps `after()`.
3. Route copy: leave `fillHumanMessage` as is (it already says the classification was applied and promises no figures); the removed 409 copy is deleted with the arm.
4. Worker: `DispatchResult` (frozen, slots dataclass in `job_worker.py`) gains an optional `after_done: Callable[[], Awaitable[None]] | None = None`; `main_worker` awaits it ONLY when `_safe_mark(...)` returned `False` (confirmed done-mark; it returns `True` on a 55006 preemption, in which case another worker owns the job and must not be second-guessed). The hook never raises into the loop (ERROR log + Sentry capture on failure, like other telemetry paths). Keep the JOB-07 rule in mind: no reaper identifier on the dispatch surface, string literals included.
5. The hook for `compute_analytics_from_csv`: read `strategies.asset_class`, read the persisted `cash_settlement` series row's `payload.conventions.periods_per_year` (the stored echo is the same oracle `src/lib/finalize-rerun.ts` `decideFinalizeRerun` uses: `stored !== annualizationPeriods(opts.assetClass)` → `asset_class_changed`; the conventions dict carries `"periods_per_year": periods_per_year` [VERIFIED: analytics-service/services/basis_series.py:338]), compare with `periods_per_year_for_asset_class(asset_class)` (`PERIODS_PER_YEAR_CRYPTO if asset_class == "crypto" else DEFAULT_PERIODS_PER_YEAR` [VERIFIED: services/metrics.py:63-65]). Mismatch → `enqueue_compute_job` with metadata like `{"source": "asset-class-followon", "chained_from_job": <id>}` (no `correlation_id`, not a refresh marker, so `_record_enqueue_dedup` retracts nothing). A missing or non-numeric stored value is "no observation": log a WARNING and do not enqueue (never claim a mismatch from silence). Selecting the whole payload (<= about 20 KB today) and reading the key in Python avoids relying on PostgREST JSON-path syntax; the planner may use an arrow select if a test proves it.
6. The run's return contract is NOT changed (four tests assert `result == {"status": "complete", "strategy_id": ...}`: `test_csv_analytics_runner.py:145`, `test_tradesync_legacy_merge.py:284`, `test_job_worker_csv_kind.py:81/124`, `test_analytics_runner.py:2843`), which is why the check reads state instead of a returned value.

**Other callers (Q3 last part).** `run_csv_strategy_analytics` has exactly ONE production call site: `run_compute_analytics_from_csv_job` at `job_worker.py:4069` [VERIFIED: `grep -rn "run_csv_strategy_analytics(" services routers main.py main_worker.py` returned only the definition and that call, plus a historical comment at `job_worker.py:17302`]. The composite path is `run_stitch_composite_job` and does not call it. `asset_class` consumers elsewhere (`process_key.py:794`, `job_worker.py` MTM/smoothed/cash/composite blocks, `strategies` reads) are unaffected: the hook is registered for kind `compute_analytics_from_csv` only, and applies equally to the broker chain's hop 2 (its stored cash series is written by hop 2 itself, so a class change during the chain is correctly caught). `src/lib/finalize-rerun.ts` is a separate route (finalize-wizard) that already compares stored vs current clock; the hook is additive there.

### Anti-Patterns to Avoid
- **Restoring on every failed attempt** (banner item 2).
- **A Python `strategy_analytics` write for the restore** (adds a JOB-01 census site; and the series part cannot preserve `computed_at`).
- **Editing `_enqueue_compute_job_internal`, `mark_compute_job_done` or `supabase-migrate.yml`** for DEBT-12 (CONTEXT recommendation; V-3 says revert the merge, never edit the workflow).
- **Running the capture RPC at the entry publish-state read** (sibling-write erasure window of a whole crawl).
- **Gating the hook on the job's `source`**: an absorbed fill rides a job whose metadata is the REFRESH's, not csv-finalize's. Gate on kind only.
- **Rebuilding the snapshot on a retry** (once-per-chain is the contract; the SQL `WHERE chain_job_id IS DISTINCT FROM` is the whole mechanism).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Restoring 4 columns + up to 3 series rows atomically | Python loop of upserts/deletes | One SECURITY DEFINER SQL function | One txn, preserved `computed_at`, no 60 KB Python round trip |
| Idempotent once-per-chain capture | read-then-write in Python | `INSERT ... ON CONFLICT (strategy_id) DO UPDATE ... WHERE chain_job_id IS DISTINCT FROM` | A stalled attempt and its reclaimer can both reach it |
| "Is the figure on the current clock?" | a new column | the stored `cash_settlement` series `conventions.periods_per_year` | Already persisted by every hop 2; already the oracle in `finalize-rerun.ts` |
| Final-attempt detection | new queue column | `job.get("attempts") >= job.get("max_attempts")` | Existing pattern in the same handler |

## Runtime State Inventory

Not a rename/refactor/migration phase. Omitted. (State the new migration adds: one table, two functions; no existing data is moved. A restore re-INSERTs series rows, it renames nothing.)

## Common Pitfalls

### Pitfall 1: Retry after a restore publishes a mixed generation
**What goes wrong:** attempt N fails (non-final), restores hop-1 outputs, attempt N+1 succeeds: new headline over old by-basis/series/flags. **How to avoid:** restore on a FINAL failure only. **Warning signs:** a test that passes with `attempts < max_attempts` and still sees the restore RPC called.

### Pitfall 2: Capture taken from half-written state on a hop-1 retry
**What goes wrong:** attempt 2 captures after attempt 1's prestamp. **How to avoid:** chain-keyed insert-if-absent in SQL, plus a test that calls capture twice for one chain with a mutation between and asserts the first values survive (SQL gate arm) and that Python passes the same `job["id"]` both times (pytest).

### Pitfall 3: A `RefreshMarkerRereadUnavailable`-style raise AFTER the prestamp is the common retry
The comment block at the chain edge documents it (SFH-R3-04, "MIXED-GENERATION row"). It is also an unprotected case of the same defect on HOP 1 exhaustion (every retry fails at the chain edge, row left with hop 1's flags beside the previous hop 2's headline). Not in DEBT-10's scope (hop-2 path only) but the new snapshot could serve it; surface to the founder as a routing question, do not widen silently.

### Pitfall 4: Absent snapshot at restore
`restore_refresh_snapshot` returns `'no_snapshot'` (row missing, or chain mismatch because a LATER chain overwrote it). Hop 2 must then keep today's protected behaviour (never fall to the loud un-publishing path) and log ERROR + capture. Test it.

### Pitfall 5: Shield on the abort arm
`_restore_publish_state_on_abort` runs `await asyncio.shield(db_execute(_upsert_restore))`. Put the restore RPC INSIDE the same shielded closure after the status upsert (sync calls in one thread job), not as a second `await`, so a re-cancellation cannot skip it. A restore failure logs and never raises (a raise would mask the cancellation).

### Pitfall 6: Static censuses
`tests/test_computing_started_at_stamp.py` counts status-writing dict literals (`EXPECTED_STATUS_DICTS = 12`, `EXPECTED_RUNNER_DICTS = 8`, `EXPECTED_WORKER_DICTS = 4`, `EXPECTED_KEPT_VIA_N1 = 11`, `EXPECTED_SKIPPED_UNRESOLVED = 0`). `_dict_bindings` ignores subscript assignment and `.update()`, so in-place additions inside `_guard_failure_payload_inplace` stay invisible, and a restore done through `.rpc(...)` adds no site at all. Do not add a `.table("strategy_analytics")` write. Other censuses/gates to expect to move: the SQL mutation floors (`FILES_FLOOR`, `ARMS_FLOOR`, `WAIVED_CEILING` in `scripts/mutation-floors.mjs`; read by SYMBOL with `grep -nE '^export const (FILES_FLOOR|ARMS_FLOOR|WAIVED_CEILING)' scripts/mutation-floors.mjs`, `WAIVED_CEILING` stays 0), `src/__tests__/mutation-runner-floors.test.ts` (`RATCHET STALE`), `sql-gate-lint` (seven rules, `node scripts/lint-sql-gates.mjs --self-test`), `lint-app-guc`, and `npm run schema:functions` (regenerates `supabase/schema/functions/*.sql`; the two new functions appear there). `JOB_CHAIN_FOLLOW_ON` and `TestReaperThresholdInvariant` stay unchanged (the follow-on is not a chain edge; add the new re-entry to the "not chain edges" comment beside the key-mode linked-strategy re-entry).

### Pitfall 7: The post-done hook and `_safe_mark`
`_safe_mark` returns `False` when the mark succeeded and `True` when it was swallowed as a 55006 preemption. Run the hook on `False` only.

## Code Examples

Illustrative skeletons only. Identifiers marked `(new)` are planner discretion; every existing identifier below was read this session.

```python
# job_worker.run_derive_broker_dailies_job — just BEFORE `_read_last_success_row` runs (step 3)
if _is_marked_refresh_job and _refresh_publish_status in STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES:
    def _capture() -> object:
        return ctx.supabase.rpc(
            "capture_refresh_snapshot",                    # (new)
            {"p_strategy_id": strategy_id, "p_chain_job_id": job.get("id")},
        ).execute().data
    _captured = await db_execute(_capture)                 # raises -> TRANSIENT (new exception), nothing written
    _snapshot_chain_id = job.get("id")                     # forwarded at the chain edge
```

```python
# analytics_runner.run_csv_strategy_analytics — after each of the 4 try-arm stamps, in the re-issue, and inside the abort closure
async def _restore_hop1_writes(reason: str) -> None:       # (new)
    if _publish_snapshot is None or refresh_snapshot_job_id is None or not refresh_final_attempt:
        return                                             # today's behaviour, byte-unchanged
    try:
        answer = await db_execute(lambda: supabase.rpc(
            "restore_refresh_snapshot",                    # (new)
            {"p_strategy_id": strategy_id, "p_chain_job_id": refresh_snapshot_job_id},
        ).execute().data)
    except Exception:  # noqa: BLE001 — never mask the failure being reported
        logger.error(...); return
    if answer != "restored":
        logger.error(...)                                  # 'no_snapshot': protected behaviour stands
```

```sql
-- shape of the restore, per kind (kinds are the three read at basis_series.py:122-143)
-- DELETE FROM strategy_analytics_series WHERE strategy_id = p_strategy_id AND kind = k;
-- INSERT INTO strategy_analytics_series (strategy_id, kind, payload, computed_at)
--   SELECT p_strategy_id, k, snap.payload, snap.computed_at;   -- only when the kind was present at capture
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| D-15 hop-2 guard restores publish columns only | restore hop-1 outputs on a final failure | this phase | closes the mixed-generation end state for a final hop-2 failure |
| Case-3 refusal ("being computed right now") | fill always applied, figures converge by a guaranteed follow-on | this phase | removes the TOCTOU refusal |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The founder accepts a V-3 migration for DEBT-10 (CONTEXT's fallback (2)), given the 8192-byte metadata cap makes (1) impossible. | Banner 1 | If the founder wants no migration, the only option is the weaker non-atomic `strategy_analytics_series` "snapshot kind" alternative; plan scope and risk change. |
| A2 | "Restore on the hop-2 failure path" means a FINAL failure (retry-aware). | Banner 2, Retry hazard | If the founder meant every attempt, the restore is a regression for any retry that later succeeds; do not implement the literal reading without surfacing this. |
| A3 | A worker process death inside the millisecond between the done-mark and the post-done class check, coinciding with a fill in that window, is an accepted residual (the figures then stay on the old class with a loud-less gap). | Candidate F | If not accepted, the sweep (candidate E) is needed: a migration, a cron, and a PROD blast-radius measurement that was not taken. |
| A4 | Keeping a refusal only for an ABSENT (non-string) `computation_status`, while removing the measured `'computing'` refusal, satisfies "a case-3 fill is never refused". | DEBT-12 mechanics 1 | If the founder reads "never refused" literally for every unmeasured status too, the conservative corner has to go as well. |
| A5 | `job["attempts"]`/`job["max_attempts"]` in the handler reflect the claim's increment (the claim `UPDATE ... RETURNING *` returns the incremented row). | Retry hazard | If the claimed dict carried the pre-increment value the final-attempt test would be off by one; verify with a test that mirrors `_refusal_attempts` usage. |
| A6 | Table and function names, the `refresh_snapshot_job_id` key and the `asset-class-followon` source string are placeholders. | Code Examples | None (discretion). |
| A7 | The PostgREST JSON-path select form for `payload->conventions->>periods_per_year` was not exercised; reading the whole payload is the safe default. | Mechanics 5 | Cosmetic. |
| A8 | The pg-lane/local-stack cannot be run from this worktree (no `node_modules`, no `.venv`; `docker info` printed only the client block). | Environment | Executors run the lane in the main checkout or CI. |

## Open Questions

1. **Hop-1 exhaustion (SFH-R3-04)** leaves the same mixed generation and the new snapshot could cover it. Out of scope per CONTEXT; recommend booking to a phase if the founder wants it (user-facing data-integrity per the review rule). Not decided here.
2. **Snapshot cleanup.** The recommendation overwrites per strategy on the next chain and never deletes on success (no extra write on the hop-2 success path). One row per strategy at most (about 20 KB each today), cascades with the strategy. Confirm that is acceptable versus a delete-on-success.
3. **Hop-2 final failure by reclaim exhaustion** cannot restore (no handler runs). Accept and record.
4. **Whether the hook should also run for `failed_retry`-then-success jobs** is automatic (it runs on every confirmed done-mark); no decision needed.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| mypy | type gate | ✓ (global) | 2.0.0 on Python 3.14.3 | CI pins `mypy==2.4.0` (`analytics-service/requirements-dev.txt:53`) on Python 3.12: **local mypy is NOT CI-equivalent**; record that in any SUMMARY that claims a local type pass |
| node | vitest, mutation runner | ✓ | v25.8.1 | — |
| `node_modules` / `analytics-service/.venv` in THIS worktree | tests | ✗ | — | the main checkout has both (`<main checkout>/{node_modules,analytics-service/.venv}`); run there or in CI |
| psql | ad-hoc SQL | ✓ | 18.6 | — |
| docker daemon | local-stack / pg-lane SQL gates | unconfirmed (`docker info` printed only the client block) | CLI 29.9.2 | CI `sql-tests` / `sql-mutation` jobs; per the user rule, stop the stack and clean up after any Docker use |
| python3.12 | CI parity | ✗ | — | `analytics-service/Makefile` `install` builds the 3.12 venv |

## Validation Architecture

(`workflow.nyquist_validation` was not read as false; section included.)

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest (analytics-service, CI `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80`), vitest (root), SQL gate files run by the pg-lane under `sql-mutation` and the local-stack under `sql-tests` |
| Config file | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` (mypy strict, coverage `core = "sysmon"`), `vitest.config.ts` |
| Quick run command | `cd analytics-service && pytest tests/<file>.py -x` (pytest only from `analytics-service/`); `npx vitest run src/__tests__/csv-finalize-cross-submission-merge.test.ts` |
| Full suite command | CI jobs `python`, `frontend` aggregator, `sql-tests`, `sql-mutation`, `sql-gate-lint`; mypy: `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` [VERIFIED: .github/workflows/ci.yml:4802] |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| DEBT-10 | capture then simulated hop-1 writes (4 columns, 3 kinds incl. an absent-at-entry kind and a deleted kind) then restore: every column and row equals entry, absent kinds gone, `computed_at` preserved | SQL gate arm | pg-lane via `node scripts/mutation-runner/run.mjs` / sql-tests lane | ❌ Wave 0 `supabase/tests/test_refresh_snapshot_capture_restore.sql` |
| DEBT-10 | second capture for the SAME chain after a mutation keeps the first values (retry); a NEW chain replaces; chain mismatch → `'no_snapshot'` | SQL gate arms | same | ❌ Wave 0 |
| DEBT-10 | ACL: SECURITY DEFINER, pinned `search_path`, EXECUTE service_role only; table RLS, grants | SQL gate arms | same | ❌ Wave 0 |
| DEBT-10 | hop 1: marked + terminal-success calls capture with `job["id"]` BEFORE the first series persist and prestamp; unmarked / unprotected calls nothing; capture failure raises TRANSIENT with nothing written; chain edge carries `refresh_snapshot_job_id` only when captured | pytest | `cd analytics-service && pytest tests/test_ledger_refresh_publish_guard.py tests/test_derive_broker_dailies_dualmode.py -x` (extend or new file beside `test_ledger_refresh_hop2_oracle.py`, reuse `_build_ctx`, `_patches_with_combine`) | extend ✅ / new ❌ |
| DEBT-10 | hop 2: each of the 4 try-arms, the re-issue arm and the abort arm calls restore after the stamp on a FINAL attempt; does NOT on a non-final attempt; not when `_publish_snapshot is None`; not without a chain id; restore failure and `'no_snapshot'` never mask the original exception; a failure injected at `_mark_complete` (after hop 2's own cash persist) is covered | pytest | `pytest tests/test_csv_analytics_runner.py tests/test_ledger_refresh_nondestructive.py -x` | extend ✅ |
| DEBT-10 | static: JOB-01 census counts unchanged | pytest | `pytest tests/test_computing_started_at_stamp.py -x` | ✅ |
| DEBT-12 | route: case 3 (`'computing'`) now FILLS (200, UPDATE issued with `asset_class`/`category_id`, enqueue awaited), both arms (series-bearing and empty-series, the latter with no enqueue); awaited enqueue failure → loud 503; case 2 still 409; case 4 unchanged; absent status keeps its (re-worded) refusal | vitest | `npx vitest run src/__tests__/csv-finalize-cross-submission-merge.test.ts src/__tests__/csv-finalize-concurrent-never-classified.test.ts src/__tests__/csv-finalize-after-failloud.test.ts src/app/api/strategies/csv-finalize/route.test.ts` | extend ✅ (the two tests at `csv-finalize-cross-submission-merge.test.ts` "CASE 3" and "CASE 3 on the EMPTY-SERIES arm too" pin today's 409 and must be rewritten) |
| DEBT-12 | worker: scripted event model drives U at P<U<W, W<U<D, D<U, each with E absorbed / dropped / awaited; asserts the FINAL persisted `periods_per_year` is 365 after the follow-on runs and that no row stays on 252 | pytest | `pytest tests/test_job_worker_csv_kind.py tests/test_main_worker.py -x` plus a new interleaving file | ❌ Wave 0 |
| DEBT-12 | hook: runs only on a confirmed done-mark (not on 55006 preemption), never raises into the loop, "no observation" does not enqueue | pytest | `pytest tests/test_main_worker.py -x` | extend ✅ |
| Both | mypy strict clean | type gate | command above | ✅ |

### Sampling Rate
- **Per task commit:** the single touched test file (`pytest <file> -x` or `vitest run <file>`).
- **Per wave merge:** the two analytics-service ledger/csv files above plus the JOB-01 census, and the vitest csv-finalize set.
- **Phase gate:** CI green bound to the head SHA with the expected check count (including `sql-tests`, `sql-mutation`, `sql-gate-lint`, `frontend-coverage`).

### Wave 0 Gaps
- [ ] `supabase/tests/test_refresh_snapshot_capture_restore.sql` — every arm carries `RED-UNDER:` and `RED-UNDER-M:` twins, and a `RED-UNDER-SETUP` list loading the migration plus the fixtures that give `strategies`, `strategy_analytics` (with its three BEFORE UPDATE triggers) and `strategy_analytics_series`; precedent files: `supabase/tests/test_enqueue_dedup_record_retract.sql`, `test_strategy_analytics_series_completeness.sql`, `test_upsert_strategy_analytics_series_batch_privilege.sql`. Then raise `FILES_FLOOR`/`ARMS_FLOOR` to the measured values (a floor set below the corpus is caught by `mutation-runner-floors.test.ts`, one above the measured value fails the runner).
- [ ] the migration plus `down/` rollback, `npm run schema:functions` regeneration, and (after the PROD apply) the pre-authorised baseline re-dump PR (memory: re-dumps pre-authorised); `migration-reviewer` and `rls-policy-auditor` clean BEFORE merge (V-3: PROD auto-applies once `apply-test` succeeds; an applied migration is never edited).
- [ ] a new pytest interleaving harness for DEBT-12.
- [ ] no framework install needed.

### PROOF-01 — how each gate is neutered (record verbatim in the plan SUMMARY: edit, command, RED line, `cp` back, `cmp`, GREEN line)
| Gate | Neuter (on a byte backup) | Expected first RED |
|------|---------------------------|--------------------|
| SQL restore arm | in the migration copy: delete the per-kind `DELETE` (absent kinds survive) and, separately, drop the `INSERT` of present kinds | the restore arm, named by its `TEST FAILED (N)` identity |
| SQL retry arm | change the capture's `WHERE chain_job_id IS DISTINCT FROM` to `WHERE true` (a retry overwrites) | the retry arm |
| pytest hop-1 capture | remove the capture call | the "capture before first write" test |
| pytest hop-2 restore | delete the restore call in ONE arm at a time (4 try-arms, re-issue, abort) | that arm's test first |
| pytest final-attempt gate | remove the `refresh_final_attempt` conjunct | the non-final-attempt test |
| vitest case 3 | reinstate the `computeInFlight` `refuse(...)` | the case-3 fill test |
| vitest awaited enqueue | change the fill arm back to `after()` | the loud-503 test |
| pytest hook | remove the `after_done` call in `main_worker` | the D<U / W<U<D interleaving rows |

Never use `git checkout`, `restore` or `stash` on the neutered file; `cp` the backup back and `cmp`. A loosened tolerance, re-pinned value, new skip, waiver (`WAIVED_CEILING` stays 0) or edit to an applied migration is not a close.

## Security Domain

`security_enforcement` was not read as false; included.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | — |
| V4 Access Control | yes | New table: RLS enabled, deny-all policy, `REVOKE ALL` from PUBLIC/anon/authenticated/service_role; new functions SECURITY DEFINER with pinned `search_path` and EXECUTE for `service_role` only (mirror `compute_job_dedup_events`/`_record_enqueue_dedup`). The fill route stays owner-scoped (`.eq("user_id", userId)` on the CAS UPDATE); `enqueue_compute_job` stays `_assert_owner` guarded for the route's user client path and the follow-on uses the worker's service role as hop 1 already does. |
| V5 Input Validation | yes | `refresh_snapshot_job_id` read from job metadata is validated as a uuid string before use, and used only as a bound RPC parameter; the hook's metadata literals are fixed strings. |
| V6 Cryptography | no | — |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Snapshot applied to a chain it does not own (stale row, dedup collision) | Tampering | restore requires `chain_job_id` equality; an unmarked/deduped hop 2 carries no key → no restore |
| Snapshot table readable by clients (contains derived figures) | Information disclosure | deny-all RLS + revoked grants; no `user_id` column, so the GDPR export does not cover it (state it in the table comment as `compute_job_dedup_events` does); `ON DELETE CASCADE` on the strategy |
| Restore masking the real failure | Repudiation | restore never raises; ERROR log + Sentry capture; the failure stays on `compute_jobs`, `computation_error`, the log and the staleness view |
| Fill refused-then-silently-dropped enqueue | Denial of service of correctness | awaited enqueue on the fill arm, loud 503 |

## Project Constraints (from CLAUDE.md)

- **Which database am I on:** the CLI is linked to PRODUCTION. This research ran no DB statement. Executors must never `db push`, `db reset --linked`, `--project-ref`, `--db-url` from this checkout; marker query before any write; the PROD/TEST read rule (MCP only, one query per call) applies to any measurement.
- **Migrations (V-3):** apply to shared TEST first, PROD auto-applies; migration-reviewer + rls-policy-auditor clean before merge; an applied migration is never edited; revert the merge on `apply-test` refusal, never edit `supabase-migrate.yml`; no new data-reading `DO`-block guard (`scripts/lint-migration-data-dependence.mjs`). The new functions must not hold such a guard.
- **TODOS closure (V-4):** the closing plan deletes the two entries (DEC-2 inside "161.1-DEC (founder decisions, 2026-08-25)", leaving DEC-1; and "FOLLOW-UP PHASE CANDIDATE — make the FILL arm's recompute actually guaranteed ..."), names them in the CHANGELOG, fixes any pointer; never book LOW/INFO review survivors in `TODOS.md`.
- **CHANGELOG discipline:** every ship writes an entry before the push in the same commit as the VERSION bump; `VERSION` and `package.json` byte-equal 4-digit strings; never `npm version`; never write a CI skip trailer token in a commit message or PR body, even to deny it; never quote a credential-shaped literal in CHANGELOG prose.
- **Completion is historical:** verification files use `verified_at_sha` + `drift_subjects`, never `covered_digest`/`covered_files`; convert after any verifier run.
- **Test integrity:** neuter a gate, see RED, restore from a byte backup (no `git checkout/restore/stash` on uncommitted work); `grep -a`; pytest only from `analytics-service/`; never `importlib.reload` in tests; a new `supabase/tests` file or arm moves several censuses, grep them all.
- **Design System:** no UI is touched; the only user-visible text is the route's 503 copy (match the surrounding register, `NO_STORE_HEADERS`).
- **AGENTS.md:** "This is NOT the Next.js you know ... Read the relevant guide in `node_modules/next/dist/docs/` before writing any code." The route change uses `after()` already imported; before touching it, the executor reads the relevant Next guide in the main checkout's `node_modules` (this worktree has none).
- **GSD rules:** never dispatch `gsd-*` agents by hand; run the workflow's dispatch step; `git diff` after any handler touching `STATE.md`/`ROADMAP.md`.
- **Agent gates:** mypy strict belongs in every analytics-touching brief and pre-push check.
- **No AI authorship attribution** in commits (user memory), despite the harness reminder; follow the user rule.

## Sources

### Primary (HIGH confidence — read this session at HEAD)
- `analytics-service/services/job_worker.py` (`run_derive_broker_dailies_job` 6784-14560 incl. the prestamp/series/chain-edge region; `run_compute_analytics_from_csv_job`; `JOB_CHAIN_FOLLOW_ON`; `STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES`; `_last_success_snapshot`; `DispatchResult`)
- `analytics-service/services/analytics_runner.py` (`run_csv_strategy_analytics`, `_guard_failure_payload_inplace`, `_restore_publish_state_on_abort`, `_mark_*` arms, `_persist_cash_series`)
- `analytics-service/services/basis_series.py` (`persist_basis_series`, `_KIND_BY_BASIS`, conventions echo), `services/job_failure.py`, `services/metrics.py:63`, `main_worker.py` (`_safe_mark`, DONE branch)
- `supabase/schema/baseline.sql` (`compute_jobs` CHECKs, in-flight partial unique index `compute_jobs_one_inflight_per_kind_strategy`, `strategy_analytics` columns/triggers, `strategy_analytics_series`, `ledger_refresh_staleness`), `supabase/schema/functions/{_enqueue_compute_job_internal,enqueue_compute_job,_record_enqueue_dedup,mark_compute_job_done,mark_compute_job_failed,claim_compute_jobs_with_priority,upsert_strategy_analytics_series_batch,first_hop_enqueue_sweep}.sql`, migration `20261114130000_enqueue_dedup_record_retract.sql` (table house style)
- `src/app/api/strategies/csv-finalize/route.ts` (truth table, `applyCsvMetadataUpdate`, `enqueueCsvAnalyticsAfter`, the fill/enqueue tail), `src/lib/finalize-rerun.ts`
- Tests: `analytics-service/tests/test_computing_started_at_stamp.py`, `test_ledger_refresh_hop2_oracle.py`; `src/__tests__/csv-finalize-cross-submission-merge.test.ts`; `supabase/tests/test_enqueue_dedup_record_retract.sql`
- `269-CONTEXT.md`, `REQUIREMENTS.md` (V-1..V-4, DEBT-10/12, PROOF-01), `TODOS.md` DEC-2 text

### Secondary / Tertiary
- None. No web or Context7 source was used; nothing here rests on library documentation.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, nothing new.
- DEBT-10 enumeration and transport findings: HIGH (every cited value read; the 18,054-byte figure is CITED from CONTEXT, not re-measured).
- Retry hazard: HIGH on the mechanism (queue and handler read), MEDIUM on A5 (post-claim `attempts` value in the dict).
- DEBT-12 mechanism: MEDIUM-HIGH. The interleaving argument is exhaustive over the listed events but is a design proof, not an executed test; the crash residual (A3) is explicit.

**Research date:** 2026-12-09
**Valid until:** 7 days (fast-moving repo; re-measure the cited symbols at plan time, a record-only handler change moves line numbers daily)
