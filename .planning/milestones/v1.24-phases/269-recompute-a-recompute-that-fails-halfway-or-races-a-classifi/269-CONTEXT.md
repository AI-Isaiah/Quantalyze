# Phase 269: RECOMPUTE — a recompute that fails halfway or races a classification fill leaves the figures whole - Context

**Gathered:** 2026-12-09
**Status:** Ready for planning (founder rulings recorded 2026-12-09)

> ⭐ **FOUNDER RULINGS 2026-12-09 (via AskUserQuestion; these supersede the transport preference and the DEBT-12 recommendation below where they differ).**
> - **DEBT-10: "Side table (Recommended)".** A service-role-only snapshot table keyed to the hop-1 job id, plus SECURITY DEFINER capture and restore functions, in ONE migration under V-3 (migration-reviewer and rls-policy-auditor clean before merge; never `supabase db push` — the migration applies through `supabase-migrate.yml` on merge). The restore runs on a FINAL hop-2 failure or on the F3 abort arm. Two NAMED RESIDUALS, stated in the shipped code comments, the SUMMARY and the CHANGELOG: (1) a hop-2 job that ends `failed_final` through reclaim exhaustion never runs its handler, so nothing restores it; (2) hop 1's key-level writes (`csv_daily_returns`, `allocator_equity_derived`, the `api_keys` unit stamp, MT5 clock readings) are not snapshotted.
> - **DEBT-12: "Record as named residual (Recommended)".** The no-migration fix: remove the case-3 'computing' refusal, await the fill arm's enqueue (a failure is loud), and after a confirmed done-mark compare the persisted annualization basis with the strategy's current `asset_class` and enqueue a follow-on on mismatch. `_enqueue_compute_job_internal` and `mark_compute_job_done` stay untouched. The window in which the worker dies between its done-mark and that check while a fill lands is recorded BY NAME as a residual, not swept.

Earlier status line, kept as lineage: BLOCKED on a founder ruling (corrected 2026-12-09, after research).

> ⛔ **CORRECTED 2026-12-09 (research) — the founder gate in criterion 1 HAS tripped; the "did not trip" sentences below are kept as lineage.** `compute_jobs.metadata` is capped at 8,192 bytes (`compute_jobs_metadata_size_bounded`, `supabase/schema/baseline.sql`), and the measured cash series alone is 18,054 bytes, so transport (1) is impossible: an oversize enqueue would fail AFTER every hop-1 write had landed. What remains is transport (2): a new service-role table plus two SECURITY DEFINER capture/restore functions, a migration that auto-applies to PROD on merge, and restore gated to a FINAL hop-2 failure. That is the failure path growing, so per the roadmap the choice between "widen via a side table" and "revisit atomicity" goes to the founder before planning. Resume: record the ruling here and in the ROADMAP phase entry, then run `/gsd-plan-phase 269` (add `--research` if atomicity is chosen).
>
> Agent calls recorded with the correction (reversible until planned): (i) the restore fires only on a FINAL hop-2 failure (a permanent error, or `attempts >= max_attempts`) and on the F3 abort, because a retried hop 2 that later succeeds writes only the headline, and restoring on attempt 1 would leave a new headline beside old by-basis figures; (ii) the snapshot set also includes `series_completeness` and `unit_segments`, which hop 1's prestamp writes beside `data_quality_flags` and `metrics_json_by_basis`.
**Mode:** smart discuss, run by a phase agent that cannot ask the founder. Every hard-to-reverse answer below is the agent's recommendation under the roadmap's own delegation ("its mechanism is chosen at plan time"), recorded with its rating. The founder gate in criterion 1 was checked against a PROD measurement and did not trip (see "Snapshot size, measured").

<domain>
## Phase Boundary

Two carried defects in the strategy recompute path, nothing else.

- **DEBT-10.** On a marked ledger refresh (the two-hop chain `derive_broker_dailies` → `compute_analytics_from_csv`), a hop-2 failure today restores only the publish state (`computation_status`, `computation_warned`) and skips hop 2's own `data_quality_flags` rebuild. Hop 1 has already overwritten `strategy_analytics.data_quality_flags`, the by-basis scalars (`metrics_json_by_basis` and the other columns of hop 1's prestamp payload) and the persisted basis series rows in `strategy_analytics_series` (kinds for `mark_to_market`, `cash_settlement`, `smoothed_mtm`). The founder chose on 2026-08-25 (161.1-DEC D9, "widen the guard") to snapshot those at hop-1 entry and restore them on the hop-2 failure path.
- **DEBT-12.** `src/app/api/strategies/csv-finalize/route.ts`'s FILL arm refuses with 409 ("its metrics are being computed right now") when a never-classified row is mid-compute (truth-table case 3, `computeInFlight`). After this phase that fill is applied and the final figures use the new `asset_class`.

Not in this phase: truth-table case 2 (stored KPIs present → "Start new strategy" refusal), which DEBT-12 does not name; the loud (unprotected) hop-2 failure path; 161.1-D6 (minting `publish_status` at SQL enqueue time).

**Verify-at-plan-time reading, taken 2026-12-09 at origin/main `556b64c3b`:** DEBT-10 is NOT implemented. The chain edge (`job_worker.py` `_enqueue_csv_analytics` inside `run_derive_broker_dailies_job`) carries only `source`, `chained_from`, `publish_status`, `publish_warned`. Hop 2's `_guard_failure_payload_inplace` and `_restore_publish_state_on_abort` (`analytics_runner.py`, `run_csv_strategy_analytics`) restore only the two publish columns. Cite by symbol; line numbers in this file are a reading, not anchors.

</domain>

<decisions>
## Implementation Decisions

### DEBT-10 — scope of the restore
- The restore widens the EXISTING D15 guard (Phase 161.1) and nothing else: it runs only when hop 2 holds a protectable snapshot (a recognised `LEDGER_REFRESH_SINGLE_KEY_SOURCE` marker and a terminal-success pre-refresh publish state, i.e. `_publish_snapshot is not None`). Every other hop-2 failure stays on today's LOUD path, byte-unchanged. Fail-safe direction is unchanged: anything unrecognised means no restore. — **Reversibility:** costly — it is the contract every refresh failure path and its tests pin; widening it later to the loud path would un-hide failures the guard is designed to show.
- Both hop-2 exits restore: the five guarded terminal-failure stamps AND the F3 abort path (`_restore_publish_state_on_abort`, budget timeout / cancellation). A protected abort that restores publish state but leaves hop 1's flags/series in place is the same defect.
- The snapshotted set is exactly the one REQUIREMENTS.md DEBT-10 names: `data_quality_flags`, the by-basis scalar columns hop 1's strategy-mode prestamp writes (the planner enumerates them from the `_prestamp_payload` construction, not from this line), and every `strategy_analytics_series` row hop 1 persists or heal-deletes (`persist_basis_series` for the three bases). A row that was ABSENT at hop-1 entry is restored as absent (hop 1's new row deleted).
- **Boundary, stated so it is a decision and not an omission:** hop 1 also writes `csv_daily_returns` (dailies upsert + span delete), `allocator_equity_derived`, an `api_keys` unit stamp and MT5 clock readings. These are NOT snapshotted. They are key-level, verified derive outputs that hop 2 consumes and other readers share; the requirement's "That means …" sentence enumerates the three items above as "everything hop 1 wrote" for this purpose. The phase handback surfaces this boundary to the founder.

### DEBT-10 — where the snapshot lives
- Snapshot once per refresh chain, at hop-1 entry, before the first hop-1 write. A RETRIED hop-1 attempt must not re-snapshot its own half-written state: the planner chooses the mechanism (e.g. keep the first attempt's snapshot, keyed to the chain), and a test drives a retry. — **Reversibility:** costly — the snapshot's shape becomes a contract between two job kinds that can run on different workers and deploy versions.
- Storage is chosen at plan time against the measured sizes below. Preference order: (1) carry it across the chain edge in the hop-2 job's metadata, as `publish_status` already rides, if the researcher confirms `compute_jobs.metadata` and `_record_enqueue_dedup` handle the size and a deduped enqueue cannot lose it; (2) otherwise a service-role-only side table (a migration under V-3, migration-reviewer + rls-policy-auditor clean before merge). Option (2) is one-way once applied.
- A deduped hop-2 enqueue (REUSE-01, an existing unmarked job absorbs the marked enqueue) must not apply a snapshot it does not own; the existing "protection LOST, not laundered" direction holds.

### DEBT-12 — mechanism (chosen at plan time, constraints fixed here)
- Measured 2026-12-09: `_enqueue_compute_job_internal` (current body `supabase/schema/functions/_enqueue_compute_job_internal.sql`, source migration `20261114130000`) dedupes on target + kind + in-flight status and IGNORES `p_idempotency_key`; a unique in-flight index backs that. So "a distinct idempotency key" cannot escape the dedupe without a queue migration. Phase 211's `_record_enqueue_dedup` side record of an absorbed caller's metadata exists and may be usable.
- The worker reads `asset_class` once in `run_csv_strategy_analytics`'s strategy probe (`_strategy_row`) and consumes it at `periods_per_year_for_asset_class`.
- Acceptance the mechanism must meet, whatever it is: (a) a case-3 fill is never refused; (b) the final figures use the new class for EVERY interleaving, including the tail sliver after the worker's last read and before its terminal write/mark-done, and including a dropped `after()` enqueue (the route's own comments record that the enqueue is not guaranteed); (c) a test drives a fill landing mid-compute and shows the final figures on the new class. A plain re-read followed by an ordinary upsert only moves the sliver, so it does not meet (b) on its own.
- Recommendation for the planner: prefer the design that leaves the global dedupe invariant untouched (worker-side compare-and-set atomic with the terminal write, plus a guaranteed follow-on when the class moved after it), and change the queue only if measurement shows that cannot close (b). — **Reversibility:** costly if it changes `_enqueue_compute_job_internal` / `mark_compute_job_done` (every job kind depends on them; a migration under V-3), reversible if it stays inside the worker and the route.
- The 409 copy for case 3 is removed with the refusal. The fill's success message must stay true: it may say the classification was applied, and must not promise figures that are not yet recomputed.

### Decided autonomously
- [DEBT-10] Q: "Which test layer proves the restore?" → Selected: "analytics-service pytest driving a hop-2 failure on a protected refresh and asserting each snapshotted column and series row equals its hop-1-entry value, plus an abort-path case and a hop-1 retry case" — tests are local files, cheap to change.
- [DEBT-12] Q: "Which test layer proves the fill?" → Selected: "a route test (vitest) that case 3 now fills, plus a worker/integration test of a fill landing mid-compute; a SQL gate arm only if the mechanism adds SQL" — tests are local files.
- [PROOF-01] Q: "How is each gate shown able to fail?" → Selected: "neuter the restore / the CAS on a byte backup, record the RED line, cp back, cmp, record GREEN, all verbatim in the plan SUMMARY" — process, no persisted state.
- [Plan split] Q: "How are plans split?" → Selected: "by requirement: DEBT-10 and DEBT-12 touch different code and can run in one wave; a closing plan carries V-4 (delete the two TODOS entries) and the phase gate" — plan files are cheap to reshape before execution.

### Claude's Discretion
- Exact names of new helpers, metadata keys and log lines.
- Whether DEBT-10's snapshot read reuses the existing `_read_last_success_row` read at hop-1 entry or adds one, as long as it is taken before the first hop-1 write.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `analytics-service/services/job_worker.py` `run_derive_broker_dailies_job`: entry publish-state read gated on `LEDGER_REFRESH_SINGLE_KEY_SOURCE`; `_read_last_success_row` (reads `data_quality_flags, computed_at` before the series persists); `_prestamp_payload` / `_prestamp_dq_flags` (the by-basis scalar + flags write); `_enqueue_csv_analytics` (the chain edge that already forwards `publish_status`).
- `analytics-service/services/analytics_runner.py` `run_csv_strategy_analytics`: `_publish_snapshot`, `_guard_failure_payload_inplace` (in-place by design: the JOB-01 census in `tests/test_computing_started_at_stamp.py` reads only dict literals), `_restore_publish_state_on_abort` (shielded `db_execute`).
- `analytics-service/services/basis_series.py` `persist_basis_series` (upsert via `upsert_strategy_analytics_series_batch` RPC, or DELETE on `result=None`), `_KIND_BY_BASIS`.
- `src/app/api/strategies/csv-finalize/route.ts`: the clock-safety truth table and the `computeInFlight` refusal; `enqueueCsvAnalyticsAfter`.
- `supabase/schema/functions/_record_enqueue_dedup.sql` (Phase 211 D11 side record).

### Established Patterns
- Fail-safe direction: an unrecognised state takes the LOUD path, never a suppressed one.
- Writes go through `db_execute` (never raw on the loop, WEDGE-01).
- Read failures before a write fail the job rather than writing a null they did not earn.
- `provenance_source(job_id)` decides both error markers together.

### Integration Points
- Chain edge metadata → `compute_analytics_from_csv` handler in `job_worker.py` that validates and hands `refresh_*` arguments into the runner.
- SQL status bridge `sync_strategy_analytics_status` (runs inside `mark_compute_job_done`).

### Snapshot size, measured (PROD, read-only, marker query first, 2026-12-09)
- 13 key-backed strategies. `strategy_analytics_series` `cash_settlement`: max 387 rows, max 18,054 bytes as text (5,031 stored). Mark-to-market / smoothed rows: 2 in total.
- `data_quality_flags`: max 697 bytes as text. `metrics_json_by_basis`: NULL on all 13.
- Verdict: the snapshot is small (tens of KB at worst per strategy, growing about 47 bytes per day of history). The "large or awkward" founder gate did not trip on size. If the researcher finds it awkward on another axis (for example a contract change across worker versions), that is a stop-and-report, not a plan-time call.

</code_context>

<specifics>
## Specific Ideas

- The founder decision being implemented: 161.1-DEC DEC-2 / D9, "widen the guard", 2026-08-25 (`TODOS.md`, "161.1-DEC (founder decisions, 2026-08-25)").
- TODOS entries this phase closes and deletes at ship (V-4): DEC-2 inside "161.1-DEC (founder decisions, 2026-08-25)" (DEC-1 stays), and "FOLLOW-UP PHASE CANDIDATE — make the FILL arm's recompute actually guaranteed instead of refusing when it cannot be".

</specifics>

<deferred>
## Deferred Ideas

- Truth-table case 2 (stored KPIs present on a never-classified row) still refuses; not named by DEBT-12.
- 161.1-D6 (mint `publish_status` at SQL enqueue time) stays open.

</deferred>
