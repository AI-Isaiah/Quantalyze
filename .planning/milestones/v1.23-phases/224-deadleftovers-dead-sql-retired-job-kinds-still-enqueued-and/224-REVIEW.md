---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
reviewed: 2026-11-28T17:00:00Z
depth: standard
scope: "PR-1 (code-only deletions), git diff 6f746f2ee0f7122f46e61bdd223423667cff851c HEAD -- . ':!.planning' (79 files)"
files_reviewed: 79
files_reviewed_list:
  - TODOS.md
  - analytics-service/main_worker.py
  - analytics-service/services/closed_sets.py
  - analytics-service/services/dateday.py
  - analytics-service/services/equity_reconstruction.py
  - analytics-service/services/holding_equity.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/okx_opening_balance.py
  - analytics-service/services/price_rule.py
  - analytics-service/services/trade_read_store.py
  - analytics-service/tests/fixtures/holding_price_gap_cases.json
  - analytics-service/tests/test_closed_sets.py
  - analytics-service/tests/test_compute_job_metadata_merge_live.py
  - analytics-service/tests/test_dateday.py
  - analytics-service/tests/test_equity_reconstruction.py
  - analytics-service/tests/test_fanout_owed_predicate_twins.py
  - analytics-service/tests/test_history_reconstruct_cap_event.py
  - analytics-service/tests/test_history_reconstruct_cap_orphan_sweep.py
  - analytics-service/tests/test_history_reconstruct_cap_twins.py
  - analytics-service/tests/test_holding_price_gap.py
  - analytics-service/tests/test_legacy_allocator_jobs_retired.py
  - analytics-service/tests/test_legacy_table_not_named.py
  - analytics-service/tests/test_live_db_reach_roster.py
  - analytics-service/tests/test_main_worker.py
  - analytics-service/tests/test_okx_archive_fills_chain.py
  - analytics-service/tests/test_okx_close_precision.py
  - analytics-service/tests/test_okx_opening_balance.py
  - analytics-service/tests/test_okx_opening_tolerance.py
  - analytics-service/tests/test_price_rule.py
  - analytics-service/tests/test_readmit_ceiling_alert.py
  - analytics-service/tests/test_trade_read_resume.py
  - analytics-service/tests/test_trade_read_store.py
  - analytics-service/tests/test_trade_read_store_live.py
  - analytics-service/tests/test_trigger_rls_audit.py
  - src/__tests__/api-key-runtime-guard.test.ts
  - src/__tests__/compute-jobs-audit-2026-05-07-g10b.test.ts
  - src/__tests__/compute-jobs-audit-2026-05-07-residual.test.ts
  - src/__tests__/critical-regressions.test.ts
  - src/__tests__/database-types-functions-have-schema-files.test.ts
  - src/__tests__/history-reconstruct-cap-twins.test.ts
  - src/__tests__/history-reconstruct-note-predicate-twins.test.ts
  - src/app/(dashboard)/allocations/AllocationDashboardV2.history-reconstruct-failed.test.tsx
  - src/app/(dashboard)/allocations/AllocationDashboardV2.rebuilding.test.tsx
  - src/app/(dashboard)/allocations/AllocationsTabs.add-param.test.tsx
  - src/app/(dashboard)/allocations/AllocationsTabs.addalloc.test.tsx
  - src/app/(dashboard)/allocations/AllocationsTabs.connect-key-predicate.test.tsx
  - src/app/(dashboard)/allocations/AllocationsTabs.onboarding.test.tsx
  - src/app/(dashboard)/allocations/AllocationsTabs.scenario-composer.test.tsx
  - src/app/(dashboard)/allocations/AllocationsTabs.scenario-state-preservation.test.tsx
  - src/app/(dashboard)/allocations/AllocationsTabs.test.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx
  - src/app/(dashboard)/allocations/components/ScenarioComposer.d11.test.tsx
  - src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx
  - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
  - src/app/(dashboard)/allocations/lib/live-holdings-summary.test.ts
  - src/app/(dashboard)/allocations/lib/live-holdings-summary.ts
  - src/app/(dashboard)/allocations/widgets/lib/widget-data.ts
  - src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx
  - src/app/(dashboard)/allocations/widgets/performance/equity-curve.equitydailypoints.test.tsx
  - src/app/api/admin/compute-jobs/route.test.ts
  - src/lib/__tests__/derive-refusal-rows.test.ts
  - src/lib/closed-sets.ts
  - src/lib/constants.ts
  - src/lib/database.types.ts
  - src/lib/holding-equity.ts
  - src/lib/holding-price-gap.parity.test.ts
  - src/lib/queries.my-allocation.test.ts
  - src/lib/queries.test.ts
  - src/lib/queries.ts
  - src/lib/sec-005-api-keys-projection.test.ts
  - src/lib/types.ts
  - supabase/tests/test_claim_compute_jobs_dedupe_partition.sql
  - supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql
  - supabase/tests/test_compute_job_metadata_merge.sql
  - supabase/tests/test_compute_job_seed_hold.sql
  - supabase/tests/test_compute_jobs_rpc_error_clear_and_fanin.sql
  - supabase/tests/test_set_compute_job_progress.sql
  - supabase/tests/test_sync_status_preserves_warnings.sql
  - supabase/tests/test_sync_status_supersede_failed_per_kind.sql
findings:
  critical: 0
  warning: 0
  info: 6
  total: 6
status: issues_found
---

# Phase 224: Code Review Report (PR-1, code-only deletions)

**Reviewed:** 2026-11-28
**Depth:** standard, with targeted cross-file caller tracing
**Files Reviewed:** 79
**Status:** issues_found (Info only; **no MEDIUM-or-above finding**)

## Summary

I reviewed the PR-1 diff against `6f746f2ee`, on the merged tree (HEAD `d0d5b64ff`, which includes the latest `origin/main` merge). Every focus area the brief named was traced to its callers. Nothing deleted still has a live caller, and PROD keeps working on the current schema. The six findings are all Info-level stale comments or wording.

Necessity (category 4) was not assessed in this pass. `necessity-review.md` was not loaded, so the `necessity:` count is omitted.

### Verified, no defect

- **Deleted symbols have no live caller.** I grepped the merged tree (Python, TS, `scripts/`, `supabase/functions`, `.github`, `supabase/schema/functions`; migrations excluded) for every top-level symbol the diff deletes. That covers the ten cap/marker helpers, `_capture_history_reconstruct_capped`, `report_orphaned_capped_reconstructs`, `sweep_expired_trade_reads`, all of `trade_read_store`, `perp_quote`, `sort_events_stable`, `is_price_gap_holding`, `close_on_or_before`, `gap_holds_the_day`, `PRICE_GAP_MAX_DAYS`, `UNSIZABLE_GAP_HOLDS`, `opening_agrees`, `OPENING_TOLERANCE_*`, `reconstructCappedKeyIds`, `readReconstructInFlightKeyIds`, `HISTORY_RECONSTRUCT_ATTEMPT_CAP`, `NON_RETRYABLE_SYNC_STATUSES`, `RECONSTRUCT_JOB_KIND`/`RECONSTRUCT_IN_FLIGHT_STATUSES`, `managerSideKeyIds` and `excludedManagerSide`. The only hits left are tests that pin the removal, and prose.
- **SQL bodies are unaffected.** The only function body in `supabase/schema/functions/` that names `history_reconstruct*` is `backfill_api_keys_history_reconstructed_at`, and PR-2 drops it. No cron body names the trade-read tables. No production writer of `allocator_trade_reads*` remained: `save_window`/`begin_claim` had no caller, so deleting the hourly purge strands no data. PROD holds 0 rows per CONTEXT.
- **`getMyAllocationDashboard` link reads.** At base, `phase151OwnStrategiesRes` and `phase151StrategyKeyLinksRes` were read in exactly three places: `reconstructLinkSource`, the capped-key computation and the `role_discriminator_read_failed` Sentry warning. All three only served the removed note. Book membership is `allocatorEligibleApiKeyIds = eligibleKeyIds`, computed from `apiKeys` alone. Strategyless-key detection (`deriveStrategylessKeys`) has its own reads in its own query. Role discrimination was already gone since Phase 176 D-01. The `Promise.all` tuple was trimmed at its tail on both sides, and `tsc --noEmit` on the merged tree exits 0.
- **`equityCurveSource` narrowing.** The old expression `ready ? derived : curve ? derived : legacy` and the new `ready || curve ? derived : undefined` give the same answer in every case except the old "legacy", which now reads as absent. The payload is computed per request (React `cache`, no persistent cache), so nothing stored can carry `"legacy"` into `z.literal("derived").optional()`. `AllocationDashboardV2` mounts `EquityChartWidget` only when `equityHistoryState === "ready"` (`isRebuilding = state !== "ready"`, line 142). In that branch the source is always `"derived"`, so in production the provenance line still renders exactly as before. The hidden-line case only arises for fixtures. `scenario-share` mounts the inner `EquityChart`, not the widget, so it shows no provenance either way.
- **`api_keys` select list and strict zod.** `API_KEY_USER_COLUMNS` now selects a subset of what PROD grants, so it is safe both before and after PR-2. `ApiKeyRowSchema.strict()` is reached only through `parseApiKeyRows*`, which has no production caller (tests only). `getUserApiKeys` validates `exchange` inline. Dropping the two fields from the strict schema therefore cannot drop live rows.
- **`main_worker` watchdog loop.** Reclaim tick, then the readmit-ceiling reader (each with its own guard). The loop body is intact, and ruff reports no orphaned imports in `main_worker.py`. `WATCHDOG_PER_KIND_OVERRIDES` lost the 35-minute reconstruct row, which is correct now that the kind is the instant DONE stub.
- **`TIMEOUT_PER_KIND`.** Both retired kinds still route to `run_retired_allocator_equity_job` in `dispatch`, under the 5-minute default (`TIMEOUT_PER_KIND.get(kind, 5*60)`). The stub returns at once, and PROD holds no non-terminal row of either kind. The two count pins moved from 16 to 14 together.
- **Moved SQL/Python/TS fixtures.** The fixtures now use `compute_analytics_from_csv` or `sync_trades`, both strategy-scoped kinds already in the CHECKs. The only function body naming `'compute_analytics'` is `_enqueue_compute_job_internal`, and its guard is not in any moved test's path. The cross-kind arm (`supersede_failed_per_kind` Part 3) keeps two different kinds (`compute_analytics_from_csv` vs `poll_positions`), so it still means what it meant.
- **Tests re-run on the merged tree.** Targeted pytest: 150 passed (`test_legacy_allocator_jobs_retired`, `test_legacy_table_not_named`, `test_readmit_ceiling_alert`, `test_live_db_reach_roster`, `test_okx_close_precision`, `test_price_rule`, `test_dateday`, `test_closed_sets`, `TestReaperThresholdInvariant`). Targeted vitest: 8 files, 556 passed (`queries*.test.ts`, `live-holdings-summary`, `equity-curve.equitydailypoints`, `sec-005`, DEAD-05 gate, `api-key-runtime-guard`, `derive-refusal-rows`). ESLint on the six changed source files: clean.
- **User-facing copy.** The only visible change is that "Broker snapshot history" can no longer render. As shown above, that string was unreachable in production since the widget mounts only when ready. No new copy was added.

## Info

### IN-01: The schema comment still says the widget falls back to the legacy label

**File:** `src/app/(dashboard)/allocations/widgets/lib/widget-data.ts:121-124`
**Issue:** The comment above `equityCurveSource: z.literal("derived").optional()` still reads "derived vs legacy snapshot history … the widget defaults to the legacy label when absent". After DEAD-03, an absent value renders no provenance line at all (`EquityChart.tsx:2447`).
**Fix:** Reword it to "derived, or absent (no provenance line is rendered)".

### IN-02: `Mapping` import is now unused in `equity_reconstruction.py`

**File:** `analytics-service/services/equity_reconstruction.py:23`
**Issue:** `from collections.abc import Mapping, Sequence`: `Mapping` was used only by the deleted `_account_marker_key_ids`/`_key_venue`/`_fanout_would_still_retry`. `ruff --select F401` flags it, and it is not flagged at base. The other F401/F841 hits in this file and in `job_worker.py` already exist at base.
**Fix:** `from collections.abc import Sequence`.

### IN-03: The `[176-RECONSTRUCT-CAP-MARKER-INERT]` TODOS entry now contradicts the code

**File:** `TODOS.md:4567-4569`
**Issue:** The entry still says the helpers, the dispatch hook, `report_orphaned_capped_reconstructs`, the timeouts and the TS symbols "stay inert … pinned by `test_the_d04_inert_helpers_stay`". After PR-1, every one of them is deleted, and that test is now `test_the_d04_helpers_are_gone`, which asserts the opposite. The orphan list also still names `trade_read_store` as kept. The entry stays open on purpose until PR-2 drops the columns and the function, but between the two PRs the text is false.
**Fix:** In PR-1, add a dated one-line note to the entry: "code half deleted by Phase 224 PR-1; the columns, CHECK, grants and backfill function remain for PR-2". Alternatively, confirm that PR-2's plan deletes the whole entry.

### IN-04: The sec-005 test comment says the columns are already dropped

**File:** `src/lib/sec-005-api-keys-projection.test.ts:162-166`
**Issue:** "were dropped by the Phase 224 migration" uses the past tense, but PR-1 ships before the drop. The next sentence ("This ships ahead of the drop") corrects it, so this only affects wording.
**Fix:** Change it to "are dropped by Phase 224's PR-2 migration".

### IN-05: The price-gap oracle's wording claims a Python parity it no longer has

**File:** `src/lib/holding-price-gap.parity.test.ts:6-11`; `analytics-service/tests/fixtures/holding_price_gap_cases.json` (`_comment`)
**Issue:** The docstring still says the fixture keeps "the refresh (which holds a gap row's last price) and the UI … reading 'gap' one way". The fixture comment still says NaN/Infinity are "decoded identically by both runners". With the Python twin deleted, only TS replays the fixture, so nothing pins the Python side. The twin had no caller, so the cross-runtime guarantee was already empty, but the sentence now claims something that does not exist.
**Fix:** Say that the fixture is the TS rule's oracle only, and drop "both runners" and the refresh-agreement claim.

### IN-06: Two Sentry tags are no longer emitted

**File:** `src/lib/queries.ts` (removed blocks near the former `phase151LinkReadError` and `readReconstructInFlightKeyIds`)
**Issue:** `reason: role_discriminator_read_failed` and `reason: reconstruct_in_flight_read_failed` are gone together with their reads. The removed comment noted that "dashboards may filter on it". Any Sentry alert or saved search on those tags now goes quiet without saying why. This is expected because the reads no longer exist, but it is invisible on the Sentry side.
**Fix:** No code change. Note both tags as retired in the CHANGELOG entry, so an operator who sees an empty saved search knows why.

---

_Reviewed: 2026-11-28_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
