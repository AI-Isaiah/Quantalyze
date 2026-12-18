# Phase 286: WRITERS — the analytics service writes trade metrics and exposure series again - Research

**Researched:** 2026-12-14
**Domain:** Python analytics-service success-path side output (`services/analytics_runner.py`), PostgREST/Supabase series writes, and the Phase 283 TypeScript readers' copy
**Confidence:** HIGH on the insertion point, the allowlist, the gates and the pagination; MEDIUM on the turnover-unit repair (the fix is measured, the per-venue unit of `size_base` is not); LOW only where tagged `[ASSUMED]`

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Inherited founder rulings (quoted from the ROADMAP and the 285.1 / 283 records)
- 283, 2026-12-09, "Ship panels + book writers (Recommended)": the writer restoration is this phase.
- 283, 2026-12-09, "Allocators + own manager (Recommended)": gross volume, mean trade size, dollar turnover, expectancy and the USD exposure chart are an AUM proxy under 194 D-22, stripped by `withViewerAum` for any viewer who may not see AUM.
- 285.1, 2026-12-14: anonymous viewers must not read a strategy's AUM or the dollar-value blobs; `max_capacity` and `avg_daily_turnover` stay public; signed-in non-allocator reads are booked for v1.25 and are not this phase's job.
- Ship gate (coordinator, from the 285.1 dependency): this phase may discuss, plan, execute, review and verify now, but its PR is NOT opened for merge until a migration named like `*anon_dollar_columns_revoke*` (285.1 PR-B) is on origin/main and applied on PROD. Restoring the writers before that revoke would expose live dollar figures to anonymous viewers (the class is named in the Phase 285.1 ROADMAP entry and in 283's KL-283-01; request shapes are deliberately not recorded here).

#### Where the writer lives
- The writer runs inside `run_csv_strategy_analytics` (`analytics-service/services/analytics_runner.py`), the sole live compute entry point, on its success path, as a side-output step that reuses the retained helpers (`reconstruct_positions`, `_compute_volume_metrics`, `_compute_derived_trade_metrics`, `_compute_trade_mix`, `_load_position_time_series`, `compute_exposure_metrics`, `compute_turnover_series_with_flags`). It never feeds the scalar metrics. — **Reversibility:** costly — it changes the success-write contract of the one live compute path and every test that pins `"trade_metrics": None`.
- Scope of records: single-key API strategies (a linked `api_key_id` not shared with another strategy) with stored fills. Measured on PROD 2026-12-14: every strategy holding fills or position snapshots (4) is single-key and unshared, so the filter excludes none of today's live inputs. CSV uploads and multi-key composites (`job_worker.py` composite write) keep writing NULL, and the panels keep their existing CSV / not-computed reason lines. The existing shared-key refusal in `compute_exposure_metrics` stays. — **Reversibility:** costly — widening later is additive, but narrowing after composites start writing would leave stale rows.
- No retired token returns (`run_strategy_analytics`, `"compute_analytics"`, `run_compute_analytics_job`); the dark-path gate is not edited.

#### Ordering, freshness and failure
- One order, stated once: the writer computes its outputs before the scalar flip; the `exposure_series` / `turnover_series` rows go through `upsert_strategy_analytics_series_batch` BEFORE `_mark_complete`, and `trade_metrics` / `volume_metrics` / `exposure_metrics` ride in the `_mark_complete` payload itself, so `strategy_analytics.computed_at` and the series' own `computed_at` move together (283 REVIEW: the 1 h payload cache would otherwise serve a stale series). A writer failure never fails the compute: the scalars still flip to `complete`, and a named data-quality flag plus a logged warning record the cause. A typed pagination truncation stays fail-loud as it already is.
- Founder ruling 2026-12-14 (Q2), verbatim: "Store nothing (Recommended)" — a failed writer stores empty trade metrics and no series for that compute; the panel shows its "not available" line. Applied as: on a writer failure the `_mark_complete` payload carries NULL `trade_metrics` / `volume_metrics` / `exposure_metrics`, and any existing `exposure_series` / `turnover_series` rows for the strategy are removed, so no older figure stands beside the fresh scalars. — **Reversibility:** costly — it decides what every reader sees on the failure arm.

#### What the stored values may contain
- `turnover_series` points are `{date, value}` where `value` is a FRACTION (read through `pct` by the 283 panel), never a dollar figure. The helper's `{date, turnover}` key is mapped to `value` at the writer, and the legacy `{date, turnover}` rows are replaced on the next compute. Whether anon keeps the turnover arm after 285.1 PR-B is conditional on that PR (the `exposure` panel arm of `fetch_strategy_lazy_metrics` returns both kinds, `20260428120919_strategy_analytics_series.sql`); the writer is safe either way because the value carries no dollars. — **Reversibility:** one-way — the 283 UI reads `{date, value}` and treats `{date, turnover}` as legacy.
- Founder ruling 2026-12-14 (Q1), verbatim: "Proxy + fix wording (Recommended)" — always divide turnover by peak gross exposure; reword the 283 turnover subtitle and approximation note to name gross exposure as the denominator. Background: audit ruling C-0221 / H-0636 (`_load_position_time_series` docstring) replaced the account balance with this per-strategy constant proxy so a reader of both series cannot recover the account balance; `account_balance_unavailable` / `no_linked_api_key` stay informational and no longer drive a turnover note that blames a missing balance. — **Reversibility:** costly — changes stored turnover values and user-facing copy.
- Nothing the writer produces goes into `metrics_json` (anon-readable); the legacy runner also wrote these outputs only to their own columns and sibling rows.
- `trade_metrics` holds only the allowlisted keys (`FROZEN_TRADE_METRICS_KEYS`, `src/lib/metrics-parity-helper.ts`); per-trade P&L stays stripped (H-0737). No key is added outside that list unless the parity pin is updated in the same plan.
- P&L unit (283 V-1, open for this phase): the writer states the unit. For a USD-returns record the dollar keys are quote-currency dollars. For a native-unit (coin-margined) record the P&L-derived dollar keys (expectancy and kin) are written null with a named flag, because the formula has no inverse-contract handling; the 283 parser already prints an em-dash there. Uncomputable is null, never an invented unit. — **Reversibility:** costly — published figures.
- `data_quality_flags` and `metrics_json` are anon-readable and stay so: the writer's flags carry booleans, counts and dates only, never a dollar amount.

#### Backfill and measurement
- After the ship deploys (and after 285.1 PR-B is applied), the strategies with fills are recomputed through the product's own recompute path, and PROD is re-measured: rows carrying `trade_metrics`, fresh `exposure_series` / `turnover_series` rows on `{date, value}`. PROD on 2026-12-14 (marker query first): 43 strategies, 13 with an api key, 4 with fills (15,826 trade rows, latest 2026-12-13) and 4 with position snapshots (latest 2026-12-14); 0 rows carry `trade_metrics`; 6 exposure/turnover series rows. This is a post-ship step and is recorded as such in the verification, not run before merge.

#### Decided autonomously
- [Ordering] Q: "Series before or after the scalar flip?" → Selected: "before, with the column outputs in the flip payload" — a code-order choice inside one function.
- [Tests] Q: "How are the writers proven?" → Selected: "pytest arms on the runner success path for each record class (single-key API with fills, shared key, CSV, composite, native unit, writer failure), each RED on a neutered copy first per PROOF-01, plus mypy strict" — test-only, local to analytics-service.
- [Flags] Q: "Flag naming" → Selected: "reuse the existing TypedDict keys in `analytics_runner.py` (`account_balance_unavailable`, `exposure_metrics_*`, `turnover_*`) and add only what is missing" — internal names, cheap to rename before ship.

### Claude's Discretion
- Plan split and wave layout; whether the writer is a helper function in `analytics_runner.py` or a small new module.

### Deferred Ideas (OUT OF SCOPE)
- Writers for multi-key composites (`job_worker.py` composite write) — needs a per-member fill merge; not booked.
- Signed-in non-allocator reads of dollar figures — v1.25 per the founder ruling of 2026-12-14.
</user_constraints>

<phase_requirements>
## Phase Requirements

The ROADMAP entry for Phase 286 reads `**Requirements**: TBD`, and `.planning/REQUIREMENTS.md` carries no 286 row, so no REQ id was provided. The handles below are research-derived (W-n), taken from the ROADMAP goal and CONTEXT, for the planner's traceability and for the Validation Architecture table. They are not REQUIREMENTS.md ids.

| Handle | Description | Research Support |
|--------|-------------|------------------|
| W-1 | On a successful compute of a single-key, unshared, API-sourced strategy with fills, `strategy_analytics.trade_metrics` carries the allowlisted blob and `volume_metrics` / `exposure_metrics` carry their aggregates | Q1, Q2, Q4 |
| W-2 | The `exposure_series` and `turnover_series` rows are written before `_mark_complete`, turnover as `{date, value}` fraction of peak gross exposure | Q1, Q5, Q6, Finding 1 |
| W-3 | Any writer failure stores nothing: NULL columns, series rows deleted, a named flag and a log line, scalars still `complete` | Q6 |
| W-4 | CSV uploads, composites and shared-key strategies write NULL columns and no new series; an empty or skipped result deletes a stale panel series | Q1, Finding 4 |
| W-5 | A native-unit or unit-switched record writes its dollar P&L keys null with a named flag | Q7 |
| W-6 | The 283 turnover subtitle, caption and approximation note name peak gross exposure as the denominator | Q5 |
| W-7 | `tests/test_dark_path_deleted.py` stays green and unedited; mypy strict stays clean; no retired token returns | Q3, Q10 |
| W-8 | Fills up to ~7k rows and snapshots up to ~3k per strategy stay inside the job budget and every read is paged | Q9 |
</phase_requirements>

## Summary

The writer belongs in `run_csv_strategy_analytics`, between the point where the success-path flags are final and the definition of the local `_mark_complete` closure. That function has exactly one success write (`_mark_complete`, one call site) and one series persist before it (`_persist_cash_series`). An API strategy reaches it only through the hop-2 job `compute_analytics_from_csv` (enqueued by `derive_broker_dailies`, dispatched by `run_compute_analytics_from_csv_job`). The broker-versus-CSV distinction is already a local boolean, `_is_broker_sourced` (`api_key_id` present). A composite never reaches the function (`run_stitch_composite_job` writes its own headline, `"trade_metrics": None,     # composite has no fills`).

**FINDING 1 (lead, refutes a CONTEXT premise): the existing helper chain does NOT yield a fraction.** CONTEXT says the proxy denominator is "already what `_load_position_time_series` does". The denominator is, but the numerator is wrong. `_load_position_time_series` puts signed `size_usd` (USD notional) into `positions_by_date`, and `compute_turnover_series_with_flags` then multiplies each delta by `mark_price` again. Measured against HEAD with a $1,000 change on a $2,000 peak book at a 60,000 mark:

```
([{'date': '2026-01-01', 'turnover': 0.0}, {'date': '2026-01-02', 'turnover': 30000.0}], {})
```

and over the real loader on a four-day synthetic book (size 1,000 to 4,000 USD, mark ~60,000) it printed `turnover: 15025.0 / 15050.0 / 15075.0`, against `0.249583 / 0.249168 / 0.248754` when the grid is converted to base quantity first (`size_usd / mark_price`). This is the "price-scaled" defect the 283 panel already names (`panel-series.ts`: "Legacy rows are `{date, turnover}` with price-scaled values"). Mapping `turnover` to `value` without repairing the numerator would publish values like 1,502,500% through `pct`. Q1 (a fraction over peak gross exposure) stands; the repair is the work. See Open Question 1 and Pitfall 1.

**FINDING 2: the restored blob does not match the allowlist as-is.** Run through the real producers, the merged blob carries one off-list key, `capital_weighted_roi`, plus two conditional ones (the nested `data_quality_flags` from `reconstruct_positions`, and `turnover_timestamp_coverage` from the volume aggregator). The golden fixtures cannot catch this: `golden_252d_input.json`'s `trade_metrics_from_positions` predates `capital_weighted_roi`. The writer needs an explicit allowlist projection, pinned to the TS list by a cross-language test. Separately, the TS parser reads two keys no producer emits (`profit_factor`, `payoff_ratio`), so those two cells stay dashes after this phase (Open Question 2).

**FINDING 3: the refresh-snapshot restore does not cover the new kinds.** `capture_refresh_snapshot` / `restore_refresh_snapshot` (migration `20261209150000_refresh_snapshot.sql`) cover four `strategy_analytics` columns and three basis series kinds (`mtm_daily_returns`, `cash_settlement`, `smoothed_mtm_daily_returns`). Neither `exposure_series` / `turnover_series` nor `trade_metrics` / `volume_metrics` / `exposure_metrics` is restored. With series written before `_mark_complete`, a final failure of a protected refresh leaves fresh panel series beside restored scalars. Name it as an accepted residual (Pitfall 6), and make series rows authoritative on every arm.

**FINDING 4: the scope predicate needs its own shared-key check, fail-closed.** `_is_broker_sourced` only means "has `api_key_id`". The shared-key refusal lives only inside `compute_exposure_metrics`, it covers exposure only, and it fails open (the sibling lookup's failure is logged without a flag). `_load_position_time_series` reads the same account-scoped snapshots with no refusal at all, so a shared-key strategy would publish a contaminated turnover series. The writer must decide eligibility itself, before touching `reconstruct_positions` (which rewrites `public.positions`).

**FINDING 5: blast radius on the suite is small but real.** A rough prototype (writer entered for `_is_broker_sourced`, no helper-flag merge) over the 30 test files that call `run_csv_strategy_analytics` gave 908 passed, 8 skipped, 7 failed; all 7 are scratch-copy environment failures (6 clear once `supabase/` is linked; the seventh fails identically with the unmodified runner). The mocks produce empty fills, so the writer never ran with data and no flag was merged. The real exposure is the 15 exact-equality `data_quality_flags` assertions (Pitfall 7).

**Primary recommendation:** add one async helper (`_compute_trade_panels`, returning a frozen result carrying the four column values, the two series payloads, flags and a `failed` marker) next to the retained helpers in `analytics_runner.py`; gate it on `_is_broker_sourced` plus a fail-closed unshared-key check; repair the turnover numerator at the writer by converting the USD grid to a base-quantity grid; project `trade_metrics` through an allowlist pinned to the TS list; upsert the two series kinds, or delete a kind that produced nothing, before `_mark_complete`; on any writer exception store nothing and delete both kinds. Reword the 283 turnover copy to name peak gross exposure.

## Findings by Planning Question

### Q1 — Insertion point, entry paths, scope predicate

- Single `_mark_complete` def and a single call: `def _mark_complete() -> None:` (analytics_runner.py ~2601) and `await db_execute(_mark_complete)` (~2680) [VERIFIED: analytics_runner.py:2601-2680]. The preceding series persist: `def _persist_cash_series() -> None:` / `await db_execute(_persist_cash_series)` (~2674-2678) [VERIFIED: analytics_runner.py:2674-2678]. The post-flip sibling batch (`if metrics_result.sibling_kinds:`, ~2682) runs AFTER the flip and carries only `derive_basis_series` kinds, so the writer's two kinds must not be appended to `metrics_result.sibling_kinds` (that would write them after the flip, against the CONTEXT ordering).
- Today's payload pins the three columns to NULL: `"trade_metrics": None,    # CSV has no fills` / `"volume_metrics": None,` / `"exposure_metrics": None,` [VERIFIED: analytics_runner.py:2639-2641]. This is the only success write; there is no second branch.
- Insertion point: after `csv_status = ...` / the `insufficient_window` / `headline_since` lifts (flags final, `_warned` decided) and before `def _mark_complete()` (the `_stamp_user_supplied` line, ~2599, is the last statement before it). The writer's flags must be merged into the local `data_quality_flags` BEFORE `_mark_complete` builds its payload (the dict is referenced by the payload and mutated later by the sibling-failure arm). The writer must never touch `_warned` / `csv_status`: its flags are informational (the eight exact-string `complete` consumers).
- How an API strategy arrives: `derive_broker_dailies` enqueues kind `compute_analytics_from_csv` through `_enqueue_csv_analytics` (job_worker.py ~15041-15081); `run_compute_analytics_from_csv_job` (~4136) is the one caller of `run_csv_strategy_analytics` with a job id and passes `refresh_source`, `refresh_publish_status`, `refresh_publish_warned`, `job_id` [VERIFIED: job_worker.py:4136-4210]. The CSV-first wizard enqueues the same kind for keyless uploads.
- Classification variables already in scope: `_strategy_row` (select includes `api_key_id, ..., asset_class, source`), `_is_broker_sourced = bool(isinstance(_strategy_row, dict) and _strategy_row.get("api_key_id"))` [VERIFIED: analytics_runner.py:1625-1648], `_is_csv_upload` (source `csv` and keyless), `_native_unit` (a non-empty string from `existing_flags["native_unit"]`), `_unit_switch` (validated dict or None), `_was_composite`.
- **Predicate to prescribe (exact):** writer eligible = `_is_broker_sourced` AND an unshared-key probe that fails CLOSED. Probe: `strategies.select("id").eq("api_key_id", <key>).limit(2)`, more than one row means shared, any exception means writer failure (Q2 store-nothing), not "assume unshared". Classes and what each writes:

| Class | `_is_broker_sourced` | Writer | Columns | Panel series rows |
|-------|---------------------|--------|---------|-------------------|
| Single-key API, unshared, fills and/or snapshots | yes | runs | allowlisted blob + aggregates (or NULL where a part is empty) | upserted; a kind with no points is deleted |
| Single-key API, key shared with another strategy | yes | refused | NULL | both kinds deleted; stamp `exposure_metrics_skipped_shared_api_key` and `exposure_series_skipped_shared_api_key` (declared keys) |
| CSV upload (keyless, `source='csv'`) | no | none | NULL (unchanged) | untouched |
| Deleted-key broker strategy (`api_key_id` NULL) | no | none | NULL | untouched |
| Composite | no (never reaches the function) | none | NULL (`job_worker.py` write, unchanged) | untouched |

  "Untouched" for the three keyless classes keeps those paths byte-identical to today (no extra DB call), which keeps the CSV tests as they are (`tests/test_csv_analytics_runner.py` pins `payload["trade_metrics"] is None` for `api_key_id: None`).

### Q2 — The deleted writer, reconstructed

Source: `git show b196de6c8~1:analytics-service/services/analytics_runner.py`, function `run_strategy_analytics`, approx lines 1208-2000 [VERIFIED: git show of that blob]. Sequence and what each produced:

1. `account_balance` lookup from `api_keys.account_balance_usdt` into `account_balance_unavailable` / `account_balance_corrupt` / `no_linked_api_key` (informational only since C-0221; `nav_by_date` never read it). **Do not restore this read** (Q5): nothing consumes it once the note is reworded, and it touches a secret-adjacent column.
2. `reconstruct_positions(strategy_id, supabase) or {}` then `compute_exposure_metrics(strategy_id, supabase) or {}` inside one try; failure code `"RECONSTRUCTION_FAILED"` into `position_reconstruction_failed` + `position_reconstruction_error`.
3. `_load_position_time_series` in a separate try; `PaginatedSelectTruncated` re-raised, any other failure code `"SNAPSHOTS_LOAD_FAILED"` into `position_snapshots_unavailable` + `position_snapshots_error`. The legacy aggregate `position_metrics_failed` + `position_metrics_error` ("reconstruction: ...; snapshots: ...") rode beside both.
4. Fills: `paginated_select(trades .select("side, cost, is_maker, timestamp") .eq("strategy_id") .eq("is_fill", True), order_by=(("timestamp", False), ("id", False)))`, each row projected to `{**row, "notional_usd": abs(float(row.get("cost") or 0.0)), "filled_at": row.get("timestamp")}`; failure code `"FILLS_FETCH_FAILED"` into `fills_fetch_failed` + `fills_fetch_error`. `trades` has `cost` and `is_maker`, no `notional_usd` / `filled_at` [VERIFIED: supabase/schema/baseline.sql, `CREATE TABLE IF NOT EXISTS "public"."trades"`: `"is_maker" boolean,` `"cost" numeric,`].
5. `volume_metrics = _compute_volume_metrics(fills_data)`, `volume_aggregator = _compute_volume_aggregator(fills_data)`, `derived = _compute_derived_trade_metrics(volume_metrics, trade_metrics_from_positions)`.
6. Position-side volume: `positions` read `.select("side, opened_at, closed_at").eq("strategy_id", ...)` through a bare `.execute()` (unpaginated, capped at PostgREST's 1000 rows: Phase 277 forbids this shape, so the restore must page it), then `_compute_position_side_volume_pcts(fills_data, positions_list)` and `_is_trade_mix_approximate(positions_list)` into `trade_mix_approximation`; failure code `"POSITION_SIDE_VOLUME_FAILED"`.
7. Trade mix: `env_flag = os.getenv("TRADE_MIX_HAS_MAKER_TAKER", "false").lower() == "true"`; `has_maker_taker = env_flag and _has_maker_taker_coverage(fills_data)`; `_compute_trade_mix(fills_data, has_maker_taker=...)`; `fills_missing_is_maker_pct` flag when any fill lacks `is_maker`.
8. Merge: `{**trade_metrics_from_positions, **volume_metrics, **position_side_pcts, **volume_aggregator, **derived, "trade_mix": trade_mix}` then `.pop("realized_pnl_per_trade", None)`.
9. Turnover: `compute_turnover_series_with_flags(positions_by_date, prices_by_date, nav_by_date)`; exposure series popped from `exposure_metrics` (`exposure_metrics.pop("exposure_series", None)`); both put into the sibling kinds under `"exposure_series"` / `"turnover_series"`.
10. Upsert payload columns: `"trade_metrics": merged_trade_metrics, "volume_metrics": volume_aggregator, "exposure_metrics": exposure_metrics` (the aggregator, not `_compute_volume_metrics`' output, went to the `volume_metrics` column; `tests/fixtures/regen_golden.py` and `test_metrics_parity.py` mirror that: `metrics_json["volume_metrics"] = volume_aggregator`). Flags: inner `reconstruct_positions` flags and turnover flags lifted with `_merge_into_top_level_flags`; status promotion only for NAV/heuristic guard keys.
11. Series batch AFTER the flip via `upsert_strategy_analytics_series_batch` with `p_kinds`; on failure `sibling_kinds_failed` + `sibling_kinds_error = "SIBLING_BATCH_UPSERT_FAILED"`.

Helpers at HEAD: every one of `reconstruct_positions`, `compute_exposure_metrics`, `compute_turnover_series_with_flags`, `_load_position_time_series`, `_compute_volume_metrics`, `_compute_position_side_volume_pcts`, `_compute_derived_trade_metrics`, `_compute_volume_aggregator`, `_compute_trade_mix`, `_has_maker_taker_coverage`, `_is_trade_mix_approximate`, `_merge_into_top_level_flags` exists with the same name and signature [VERIFIED: grep of `def` / `async def` in analytics_runner.py and position_reconstruction.py]. What was removed: the orchestration itself, `SiblingKind`, the `os` import (`analytics_runner.py` imports `asyncio, logging, math, re` and no `os`), and the account-balance reads.

What `reconstruct_positions` brings back that is not in the output: it REWRITES `public.positions` for the strategy on every compute (`reconstruct_positions_atomic`, service-role only; `positions_read` is owner-only) and reads `funding_fees` (paged; failure degrades to `funding_attribution_failed`). `realized_pnl` and `funding_pnl` are separate halves (`position_dict` carries both), so funding does not move `expectancy` or `avg_*_trade`. `tests/test_job_worker_sync_funding.py` rests on "no published number reads `funding_fees`": that stays true because no allowlisted key carries funding, but its docstring names `reconstruct_positions` as having "no non-test caller", which this phase makes stale, so edit that sentence in the same PR.

### Q3 — The dark-path gate

- Forbidden tokens (comment-stripped, whole `services/` + `routers/` + `scripts/` + `main.py` + `main_worker.py` walk): `run_strategy_analytics`, `run_compute_analytics_job`, the quoted literal `"compute_analytics"`, `BROKER_DAILIES_VIA_FUNDING` [VERIFIED: tests/test_dark_path_deleted.py:47-86, `for token in ('run_compute_analytics_job', '"compute_analytics"'):`]. Also the deleted files `routers/analytics.py` and `scripts/phase12_backfill_enqueue.py` must stay absent.
- Positive asserts: `run_csv_strategy_analytics` in `analytics_runner.py`, `"compute_analytics_from_csv"` in `job_worker.py`, `trades_to_daily_returns_with_status` in `transforms.py` [VERIFIED: test_dark_path_deleted.py `keep = [...]`].
- The comment filter is `_is_pure_comment`: a line whose stripped text starts with `#` only [VERIFIED: tests/_scan_helpers.py `return stripped.startswith("#")`]. A docstring or an inline trailing comment mentioning a token DOES count. So: write the new code and its docstrings without those four strings (say "the retired trades-based runner"), including any new module (it is scanned by the `rglob`) and including test files only if they live under the scanned dirs (tests are not scanned). Do not copy docstrings from `git show b196de6c8~1`: the old header text names `run_strategy_analytics`.
- Not edited, not weakened: the gate file stays byte-identical.
- Adjacent censuses that read `run_csv_strategy_analytics` payloads by AST: `tests/test_computing_started_at_stamp.py` and `tests/test_computation_error_provenance_census.py` read a payload only when it is a dict literal (or a name bound to one). Keep the new columns as literal values in the existing `payload` dict; do not build the payload through a helper call. Both passed with the prototype in place (run on the scratch copy).

### Q4 — Tests pinning NULL, golden suites, the allowlist

- NULL pins at HEAD: `tests/test_csv_analytics_runner.py:156-158` (`assert payload["trade_metrics"] is None` / `volume_metrics` / `exposure_metrics`), `api_key_id: None` row, so it stays valid and becomes the CSV-class arm. The composite twin is `job_worker.py` (`"trade_metrics": None,     # composite has no fills`), unchanged. No other test file asserts these three keys on a runner success payload (grep of `tests/` for `"trade_metrics"` outside the parity suites found only that file and `tests/fixtures/regen_golden.py`).
- `tests/test_metrics_parity.py` / `tests/fixtures/regen_golden.py` drive the helpers directly and assert `turnover_series` / `exposure_series` are runner-level sibling kinds; they use `_compute_turnover_series` on `golden_252d_input.json`, whose `positions_by_date` are base quantities (a day-one value like `0.1222...` against a `100.0` price) [VERIFIED: golden_252d_input.json read]. They do not change if the repair lives in the writer (Open Question 1, option A).
- `golden_252d_expected.json` `trade_metrics` keys: 31 (`trade_mix` among them), all inside the allowlist; `volume_metrics` = the four aggregator keys; sibling kinds include `exposure_series` and `turnover_series` [VERIFIED: key dump of the file]. This proves the legacy shape; it does NOT prove the live producers' shape (Finding 2).
- Allowlist `FROZEN_TRADE_METRICS_KEYS` (src/lib/metrics-parity-helper.ts:97-143), verbatim members: `total_positions, open_positions, closed_positions, win_rate, avg_roi, avg_duration_days, long_count, short_count, best_trade_roi, worst_trade_roi, expectancy, risk_reward_ratio, weighted_risk_reward_ratio, sqn, profit_factor_long, profit_factor_short, avg_winning_trade, avg_losing_trade, winners_count, losers_count, trade_mix, buy_volume_pct, sell_volume_pct, long_volume_pct, short_volume_pct, total_fills, total_volume_usd, gross_volume_usd, mean_trade_size_usd, mean_daily_turnover_usd, mean_monthly_turnover_usd` [VERIFIED: metrics-parity-helper.ts:97-143].
- Measured against the real producers (FakeDb run, scratch script, four fills and four snapshots): emitted-and-not-allowlisted = `capital_weighted_roi` (`position_reconstruction.py` `out` dict); `data_quality_flags` appears inside the blob whenever `reconstruct_positions` has any flag; `turnover_timestamp_coverage` appears when a fill lacks a timestamp. Emitted keys the parser reads: all of `COUNT_KEYS`, `win_rate`, `avg_duration_days`, `risk_reward_ratio`, `weighted_risk_reward_ratio`, `profit_factor_long`, `profit_factor_short`, `sqn`, the four dollar keys, `expectancy`, `trade_mix`. Parser keys with NO producer: `profit_factor`, `payoff_ratio` [VERIFIED: trade-stats.ts:39-60 `RATIO_KEYS`, probe output `parser-read-not-emitted: ['payoff_ratio', 'profit_factor']`].
- TS parser reads (`src/lib/factsheet/trade-stats.ts`): counts non-negative; `win_rate` only in [0, 1]; `DOLLAR_KEYS = gross_volume_usd, mean_trade_size_usd, mean_daily_turnover_usd, mean_monthly_turnover_usd, expectancy`; `trade_mix` bucket `count` only; `trade_mix_approximation` from the flags; and `if (returnsUnit !== null) dollarValues.expectancy = null;` [VERIFIED: trade-stats.ts:60-95]. `total_positions === 0` renders the sentence "No trades are recorded for this strategy." (TradesAndPositionsPanel.tsx), so a strategy with no fills must store NULL, not a zero-count blob.
- Prescription: a pure `_project_trade_metrics(merged)` that keeps only an allowlisted key set held in Python, and a pytest that reads `FROZEN_TRADE_METRICS_KEYS` out of `src/lib/metrics-parity-helper.ts` (the repo idiom: `tests/_scan_helpers._repo_root()`) and asserts the Python set is equal to it, and that the real producer union minus the declared drop set (`capital_weighted_roi`, `data_quality_flags`, `turnover_timestamp_coverage`, `realized_pnl_per_trade`) is a subset of it. Lift the dropped `data_quality_flags` / `turnover_timestamp_coverage` into the top-level flags through `_merge_into_top_level_flags` instead of nesting them (they are anon-readable either way; counts and dates only).

### Q5 — Turnover: units, the 283 copy, `{date, value}`

- Helper output: `series.append({"date": date, "turnover": round(total_change_usd / nav, 6)})` (position_reconstruction.py:2118), first day `{"date": date, "turnover": 0.0}` (2050), NAV-missing day `{"date": date, "turnover": None}` (2078), NAV invalid `0.0` (2091) [VERIFIED: grep of `series.append({"date": date, "turnover"`]. The writer must drop `None` entries (`keepTurnoverPoints` keeps only a finite `value`) and map the key to `value`.
- Units (Finding 1): `size_usd` is USD notional for every normalizer read (`services/positions.py`): Bybit inverse `"size_usd": size_base * mark,`; Bybit linear `"size_usd": float(raw_value),` (the venue's `positionValue`); Deribit futures `size_usd = abs(size)` (quote notional), options `size_usd = abs(size) * mark_price_usd`; generic ccxt `"size_usd": float(pos.get("notional") or 0),` [VERIFIED: positions.py:100-122, 195-210, 316-340, 410-420 (snapshot reads)]. `size_base` is `contracts * contractSize` on the generic branch, which for a venue whose `contractSize` is a USD face value (a coin-margined swap) is not a coin quantity [ASSUMED]. So derive the quantity as `size_usd / mark_price` (both already selected by the loader), not from `size_base`.
- Repair options compared: (A, recommended) at the writer, convert `positions_by_date` (signed USD) to a signed base-quantity grid `qty = usd / mark` for each symbol-day that has a positive finite mark, leaving `_load_position_time_series` and `compute_turnover_series_with_flags` untouched (so the ten loader tests that assert a `size_usd` grid, `tests/test_analytics_runner.py` ~1821-2300, and the golden fixture that uses base quantities, keep their meaning); `nav_by_date` stays the USD peak gross exposure the loader builds. A symbol-day without a mark drops its quantity, which the helper reports through `turnover_missing_price_dates` when the symbol moved. (B) feed USD deltas with price 1.0: rejected, it counts mark-to-market drift on an unchanged holding as turnover. (C) feed `size_base`: rejected, venue-dependent unit (above).
  Measured: a constant 1-coin holding whose mark doubles (USD 60,000 to 120,000, peak 120,000) gives `turnover: 60000.0` on the loader grid and `turnover: 0.0` on the quantity grid. This is the property the arm must pin. On the four-day growing book, the quantity grid gave `0.249583 / 0.249168 / 0.248754` (the small drift is the mark moving).
- First day is always 0.0 by the helper's P1995 fix; a daily series therefore has `value` = 0 on its first point, and the chart draws `yFromZero`. Fine.
- 283 copy to change (Q1 ruling), all in `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx` unless noted: subtitle `subtitle="Daily turnover as a percent of NAV."` (~353); caption template ``Latest ${formatCloseDay(last.date)}: ${pct(last.value, 1)} of NAV.`` (~349); `TURNOVER_APPROXIMATION` map (lines 212-217, verbatim: `account_balance_unavailable: "Approximate: turnover is measured against gross exposure because the account balance was unavailable."`, `no_linked_api_key: "Approximate: turnover is measured against gross exposure because no exchange key is linked to this strategy."`); `TURNOVER_WHY.legacy_rows` in `src/lib/factsheet/panel-series.ts:151-153`, verbatim: "Turnover isn’t available for this strategy: the stored turnover figures are not on a percent-of-NAV scale, so they are not shown." (apostrophe U+2019); type comments in `src/lib/factsheet/types.ts` (`/** ... one day of the turnover series, a percent of NAV as a decimal. */`) and `panel-series.ts` header; `viewer-aum.ts:51` comment. Copy table: `.planning/phases/283-*/283-UI-SPEC.md` lines 252, 319, 326, 327, 335.
- Pins that move with the copy: `ExposureAndGreeksPanel.test.tsx` (lines ~466 caption, ~469 and ~479 approximation sentences, the `turnoverApproximation: "no_linked_api_key"` fixtures at ~377/458/475/487/542/558/573/617), `panel-series.test.ts:26` (the legacy_rows sentence) and 192-201 (`turnoverApproximation` ladder), `viewer-aum.test.ts` (~62, ~118-122), `fetch-and-build-payload.panels.test.ts:234`, `page.aum-gate.test.tsx` (~87, ~230). `FactsheetBody.census.test.tsx` has no turnover string.
- The writer will NOT emit `account_balance_unavailable` / `no_linked_api_key` (it reads no balance and keyless strategies are out of scope) and `_mark_complete` rebuilds `data_quality_flags` wholesale, so after the first recompute no row carries them. The flag-keyed note then can never fire. Recommendation (needs confirmation, Open Question 3): reword the subtitle and caption unconditionally ("Daily turnover as a percent of peak gross exposure." / "...% of peak gross exposure."), and delete `TURNOVER_APPROXIMATION`, `turnoverApproximationOf`, `PanelSeries.turnoverApproximation` and their tests rather than reword two dead sentences. The founder's Q1 words say "reword the ... approximation note"; the literal alternative is to keep the plumbing and reword both sentences to a neutral, non-blaming line.
- `{date, value}`, `keepTurnoverPoints` and legacy detection: a point is kept when `date` is a string and `value` is a finite number [VERIFIED: panel-series.ts:68-77 `isRecord(entry) && typeof entry.date === "string" && isFiniteNumber(entry.value)`]; `hasLegacyTurnoverRow` fires on an own `turnover` key with no finite `value` (lines 79-88). A series needs at least 2 kept points to draw (`kept.length >= 2`). Values are fractions: the chart formats `pct(v, 1)` and the type comment says "a percent of NAV as a decimal".
- Cache key: no bump is needed (Q8).

### Q6 — Failure arm, deleting rows, the batch RPC

- Deleting series rows today: `persist_basis_series(..., result=None)` issues `supabase.table("strategy_analytics_series").delete().eq("strategy_id", strategy_id).eq("kind", kind).execute()` [VERIFIED: basis_series.py:418-426], called by `_heal_delete_cash_series` (analytics_runner.py ~3013). It maps only basis kinds (`_KIND_BY_BASIS` raises `ValueError` for anything else), so it cannot delete `exposure_series` / `turnover_series`. Use a direct service-role delete: `.table("strategy_analytics_series").delete().eq("strategy_id", id).in_("kind", ["exposure_series", "turnover_series"]).execute()`. The service role can delete: the table is `ENABLE ROW LEVEL SECURITY` with a `FOR ALL USING (false) WITH CHECK (false)` policy, which service-role clients bypass, and `persist_basis_series` already deletes this way. No migration is needed.
- Success-path write: `upsert_strategy_analytics_series_batch(p_strategy_id, p_kinds)` is `INSERT ... SELECT p_strategy_id, key, value, now() FROM jsonb_each(p_kinds) ON CONFLICT (strategy_id, kind) DO UPDATE SET payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at;` and is granted to `service_role` only [VERIFIED: supabase/schema/baseline.sql:14343-14358, 20854-20855]. It accepts any kind, takes an array payload, and deletes nothing. So a kind that produced no points must be deleted explicitly.
- Prescribed authority: on every eligible arm the two kinds are authoritative. Produced points: upsert (one RPC call carrying only the kinds with points). A kind with no points (no snapshots, shared key, empty after dropping `None`), or any writer failure: delete. This also clears the six legacy `{date, turnover}` rows on a strategy with no snapshots (otherwise they survive, and the panel keeps saying `legacy_rows`).
- Failure arm = "store nothing" (Q2): compute everything in memory first inside one try; the first exception (other than `PaginatedSelectTruncated`) discards every partial value, sets `trade_metrics = volume_metrics = exposure_metrics = None`, deletes both kinds, stamps the flags, and the scalar flip proceeds. Flags (reuse declared keys, stable enum codes never raw exception text, per the G12.G.10 convention): `position_reconstruction_failed` + `position_reconstruction_error = "RECONSTRUCTION_FAILED"`, `position_snapshots_unavailable` + `position_snapshots_error = "SNAPSHOTS_LOAD_FAILED"`, `fills_fetch_failed` + `fills_fetch_error = "FILLS_FETCH_FAILED"`, `position_side_volume_failed` + `position_side_volume_error = "POSITION_SIDE_VOLUME_FAILED"`, `sibling_kinds_failed` + `sibling_kinds_error = "SIBLING_BATCH_UPSERT_FAILED"` for the series RPC, and the legacy aggregate `position_metrics_failed` + `position_metrics_error` [VERIFIED: DataQualityFlags keys at analytics_runner.py:143-154, 345-346; codes from the b196de6c8~1 writer]. Plus one logged warning naming the strategy and the exception class.
- The only new `DataQualityFlags` key the research found necessary: `trade_pnl_unit_unverified: bool` (Q7). Any other new key must be added to the TypedDict (mypy strict rejects an undeclared literal key; the file already uses `# type: ignore[literal-required]` only for loop-variable keys).
- Delete failure (Open Question 5): if the delete itself raises, "no older figure stands" cannot be guaranteed. Recommended default: let it propagate to the existing catch-all (`_mark_unrecoverable`, `CsvComputationFailed`, unknown-kind retry), so the retry re-attempts the delete. This deviates from "a writer failure never fails the compute" in exactly one case and needs a confirmation.
- A failure of `_mark_complete` after the series upsert leaves fresh series with an older `computed_at`; the catch-all heal only deletes the cash series. Accept and name it (Pitfall 6).
- `PaginatedSelectTruncated` from any of the new reads stays fail-loud: the existing `except PaginatedSelectTruncated` arm stamps `failed` ("CSV analytics aborted: the dataset exceeds 1,000,000 rows ..."; the sentence is hard-wired to the cap). Compute all reads BEFORE any write so a truncation aborts with nothing new written.

### Q7 — P&L unit

- The runner learns a record's unit from the broker derive's pre-stamp: `_native_unit_raw = existing_flags.get("native_unit")`, `_native_unit = _raw if isinstance(str) and strip() else None`, and `_unit_switch = _validated_unit_switch(existing_flags.get("unit_switch"))` [VERIFIED: analytics_runner.py ~2249-2254, ~2448]. The TS side reads the same two facts: `parseReturnsUnit(dqf?.native_unit)` and `parseTradeStats(a?.trade_metrics, dqf, unit ?? unitSwitch?.toUnit ?? null)` [VERIFIED: fetch-and-build-payload.ts:914-939, 1135].
- Dollar P&L-derived keys (realized-P&L units): `expectancy` (`win_rate * avg_win - (1 - win_rate) * abs(avg_loss)`), `avg_winning_trade`, `avg_losing_trade` ("avg_winning_trade and avg_losing_trade must be DOLLAR sums (realized_pnl)", position_reconstruction.py). Unit-free ratios that stay: `win_rate`, `risk_reward_ratio`, `weighted_risk_reward_ratio`, `sqn`, `profit_factor_long/short`, `avg_roi`, `best/worst_trade_roi`, counts, `trade_mix`.
- Prescription: when `_native_unit is not None or _unit_switch is not None`, write `expectancy`, `avg_winning_trade`, `avg_losing_trade` as null and stamp `trade_pnl_unit_unverified = True` (bool only). Today's parser already nulls `expectancy` for such a record; nulling the two averages closes the anon-readable column too (the parser never reads them, but the column is readable by whatever 285.1 leaves open). The volume dollar keys come from `trades.cost`, whose unit for a native-unit account is not established [ASSUMED] (Open Question 6); they are not P&L-derived, so they stay unless the founder says otherwise.

### Q8 — Payload cache key

- The key is `["factsheet-v2-payload-v35", id, computedAt, tradesFetchedAt ?? "none", provenanceKey, computationStatus]` [VERIFIED: src/app/factsheet/[id]/v2/page.tsx:372]. It carries `computed_at`, which `_mark_complete` moves (`"computed_at": "now"`), and the series are written before it, so a recompute always produces a key whose build reads the new series. No bump is needed for stored-data changes.
- A bump is needed only if `FactsheetPayload` gains a non-optional field. Removing `PanelSeries.turnoverApproximation` or rewording client copy does not. If the plan bumps anyway, the literal `factsheet-v2-payload-v35` is pinned in `src/app/factsheet-share/[token]/page.cache-isolation.test.tsx:156`, `src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx` (lines 348, 418, 439, 542) and a comment in `fetch-and-build-payload.ts:764`, and 283's ship note says the number is re-picked from `origin/main` at ship time.
- 283 REVIEW IN-05 ("the panel series are not in the cache key") is satisfied by the CONTEXT ordering; the pin that proves it is a runner-order test (series RPC call index < `_mark_complete` upsert index).

### Q9 — Performance and pagination

- Every read the writer needs is paged and ordered totally: `reconstruct_positions` fills (`order_by=(("timestamp", False), ("id", False))`), `_load_position_time_series` snapshots (`("snapshot_date", "symbol", "side")`), `compute_exposure_metrics` snapshots (same triple), funding fees (`.order("timestamp").order("id").range(...)`) [VERIFIED: position_reconstruction.py `_fetch_fills`, `_fetch_snapshots`, `_attribute_funding`; analytics_runner.py `_load_position_time_series`]. Pinned by `tests/test_paginate_277_07.py` against `tests/fake_postgrest.FakeDb` at `max_rows = 1000`.
- The one unpaged read is the one the old writer made and the restore must not repeat: `positions` for the side percentages (use `paginated_select` ordered by `("opened_at", False), ("id", False)`; `positions` has an `id` primary key). The shared-key probe uses `.limit(2)`, which is bounded by design.
- Measured (in-memory FakeDb, scratch script, 7,000 fills over 5 symbols, 3,000 snapshots, 3,500 reconstructed positions): `reconstruct=0.23s exposure=0.04s loader=0.03s turnover=0.005s fill-helpers=0.022s`. CPU is negligible; network time is unmeasured (about 7 fill pages + 3 + 3 snapshot pages + funding + one RPC with the positions payload). Handler timeout for `compute_analytics_from_csv` is 10 minutes (watchdog `"compute_analytics_from_csv": "15 minutes"` in main_worker.py).
- `reconstruct_positions` does its FIFO on the event loop inside an `async def` (the reads go through `db_execute`; the matching does not). At this size it is sub-second; the WEDGE-01 class (heavy sync work on the shared loop) matters only well beyond PROD's 7k fills. A perf arm with a generous ceiling is enough; do not add `to_thread` unless the arm demands it.
- `reconstruct_positions` takes a per-strategy `asyncio.Lock`, so two same-worker computes of one strategy serialise; no new risk.

### Q10 — Gates and invocations

- mypy: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` from `analytics-service/` (the CI step "Type gate - mypy strict over the running-service surface", ci.yml:4822-4823). `pyproject.toml` `[tool.mypy]`: `python_version = "3.12"`, `strict = true`, `follow_imports = "silent"`. Local run at HEAD: `Success: no issues found in 152 source files` (mypy 2.0.0).
- pytest: from `analytics-service/` only; CI runs `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` (ci.yml:4959). `pytest.ini`: `asyncio_mode = auto`, `pythonpath = .`. Never `importlib.reload` in tests.
- Frontend: `vitest run` (package.json `"test": "vitest run"`); `npm run typecheck` is `tsc --noEmit`; `npm run lint` includes `scripts/check-planning-hygiene.ts`.
- TODOS/CHANGELOG/VERSION rules apply at ship (see Project Constraints). No `TODOS.md` entry names Phase 286 (grep of `286|WRITERS|exposure_series|turnover_series|trade_metrics` found none that this phase closes); 283's hand-off asked its own ship to delete `196-V2-PANELS-REVIVAL-01` and `[169.2-BTC-GAP-RETURN-STAMP]`, so re-grep at ship time before claiming a closure.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Compute trade, volume, exposure, turnover values | API / Backend (analytics worker) | — | Needs service-role reads of `trades`, `position_snapshots`, `strategies`; the only tier with the FIFO helpers |
| Persist columns and series rows | Database / Storage | API / Backend | `strategy_analytics` upsert and `upsert_strategy_analytics_series_batch` (service-role RPC); RLS deny-all on the series table |
| Strip dollar figures per viewer (AUM proxy) | Frontend Server (SSR) | — | `withViewerAum` at the page; the DB-level anon revoke is 285.1 and gates this phase's PR |
| Allowlist parse of `trade_metrics` | Frontend Server (SSR) | — | `parseTradeStats` at the payload build; the writer's projection is the producer-side twin |
| Denominator wording (turnover subtitle, caption) | Browser / Client | — | `ExposureAndGreeksPanel.tsx` is a client component reading the payload |
| Eligibility (single-key, unshared) | API / Backend | Database | Decided from the `strategies` row and a sibling probe in the worker, not by the reader |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| supabase-py / postgrest | 2.x (2.28.3 local; CI lock in `requirements.txt`) | service-role table reads, `.rpc`, `.delete().in_()` | The runner already uses it for every write |
| pytest + pytest-asyncio | CI pins pytest 9.2 + xdist; local 9.0.2 + 1.3.0, no xdist | arms for each record class | Existing suite |
| mypy | `--strict`, python_version 3.12 | type gate | CI blocking step |
| vitest | repo pin (no `node_modules` in this worktree) | TS copy and parser tests | Existing suite |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `tests/fake_postgrest.FakeDb` | in repo | max_rows=1000 in-memory PostgREST | Every arm that drives the real helpers; `tests/test_paginate_277_07.py` shows the `_Db` subclass that records `rpc` calls |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Helper in `analytics_runner.py` | New module `services/trade_panels_writer.py` | A new module is cleaner to read but must import the helpers from `analytics_runner` (the runner imports it back: a cycle, solved by the file's function-local import idiom) and is scanned by the dark-path walk. Recommend the helper stay in `analytics_runner.py`, where the TypedDict and the retained helpers live. |

**Installation:** none. No package is installed or upgraded by this phase.
**Version verification:** not applicable (no new dependency). Local tool versions recorded under Environment Availability.

## Package Legitimacy Audit

No external package is installed or upgraded by this phase, so the legitimacy gate was not run and the table is empty.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| (none) | — | — | — | — | — | — |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
derive_broker_dailies (hop 1, key-level writes)
        |  enqueue_compute_job('compute_analytics_from_csv', metadata: refresh marker + publish state)
        v
run_compute_analytics_from_csv_job -> run_csv_strategy_analytics(strategy_id, job_id, refresh_*)
   |  strategies row read (api_key_id, source, asset_class)        _mark_computing
   |  csv_daily_returns keyset read -> derive_basis_series -> flags (status, carried pre-stamps)
   |
   |  NEW  eligible = _is_broker_sourced AND unshared-key probe (fail closed)
   |        |-- no (CSV / deleted-key / composite) ------------------------------> columns NULL, series untouched
   |        |-- shared key ------------------------------> columns NULL, delete both kinds, skip-flags
   |        `-- yes: ALL READS FIRST (nothing written yet)
   |              fills(paged) -> reconstruct_positions (rewrites public.positions)
   |              positions(paged) -> side pcts ; snapshots(paged) -> exposure + USD grid
   |              USD grid -> base-quantity grid -> compute_turnover_series_with_flags
   |              merge -> allowlist projection -> unit rule (native/switched -> P&L keys null)
   |              any exception (not PaginatedSelectTruncated) => EMPTY result + both kinds deleted + flags
   |
   |  _persist_cash_series (existing)
   |  NEW  upsert_strategy_analytics_series_batch {exposure_series, turnover_series}   (or delete kinds with no points)
   |  _mark_complete  (payload: scalars + trade_metrics + volume_metrics + exposure_metrics + merged flags, computed_at = now)
   |  existing post-flip sibling batch (basis kinds only)
   v
strategy_analytics + strategy_analytics_series
   |  fetch-and-build-payload: parseTradeStats (allowlist) ; readPanelSeries -> buildPanelSeries (keep* guards)
   v
withViewerAum (strip dollars per viewer) -> factsheet v2 panels (Trades & positions, Exposure & greeks)
```

### Recommended Project Structure
```
analytics-service/
├── services/analytics_runner.py     # + _compute_trade_panels(), _project_trade_metrics(), _usd_grid_to_quantity_grid(),
│                                    #   _delete_panel_series(), TradePanelsResult; DataQualityFlags + trade_pnl_unit_unverified
└── tests/
    ├── test_trade_panels_writer.py  # real helpers on FakeDb: each record class, failure, ordering, units, projection
    └── (existing runner suites: updated only where the census says)
src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx   # subtitle, caption, approximation note
src/lib/factsheet/{panel-series,types,viewer-aum}.ts   # legacy_rows wording; PanelSeries.turnoverApproximation (if removed)
```

### Pattern 1: Compute everything, then write (store nothing on failure)
**What:** one try around all reads and pure transforms; a frozen result object; writes happen outside it.
**When:** the whole writer. A partial result must be unrepresentable (Q2).
```python
# Sketch, not verified code. Source: CONTEXT "Ordering, freshness and failure" + Q2 ruling.
@dataclass(frozen=True)
class TradePanelsResult:
    trade_metrics: dict[str, Any] | None
    volume_metrics: dict[str, Any] | None
    exposure_metrics: dict[str, Any] | None
    series: dict[str, list[dict[str, Any]]]      # only kinds that have points
    flags: dict[str, Any]
    failed: bool

async def _compute_trade_panels(strategy_id, supabase, *, p_l_unit_unverified: bool) -> TradePanelsResult:
    try:
        ...  # reads, pure transforms, projection
    except PaginatedSelectTruncated:
        raise                                     # stays fail-loud
    except Exception:                             # noqa: BLE001
        logger.warning("trade panels: writer failed for %s", strategy_id, exc_info=True)
        return _EMPTY_FAILED
```

### Pattern 2: Quantity grid for turnover
```python
# Sketch. Property to pin: constant quantity + doubling mark => turnover 0.
def _usd_grid_to_quantity_grid(positions_usd, prices):
    out: dict[str, dict[str, float]] = {}
    for day, book in positions_usd.items():
        px = prices.get(day, {})
        out[day] = {s: usd / px[s] for s, usd in book.items() if px.get(s, 0.0) > 0.0}
    return out
# turnover_series = [{"date": r["date"], "value": r["turnover"]}
#                    for r in series if isinstance(r["turnover"], float)]   # drop None
```

### Pattern 3: Series authority
One RPC call with the kinds that have points, one `.delete().eq("strategy_id", id).in_("kind", [...])` for the rest, both before `_mark_complete`, both inside the same failure handling as the writer's reads (a failed upsert is a writer failure, so it triggers the delete).

### Pattern 4: Allowlist projection pinned across languages
`_project_trade_metrics` keeps only the Python copy of the allowlist; a pytest parses `FROZEN_TRADE_METRICS_KEYS` out of `src/lib/metrics-parity-helper.ts` and asserts equality (use `tests._scan_helpers._repo_root()`), so a TS-side edit and a Python-side edit cannot drift.

### Anti-Patterns to Avoid
- **Feeding `turnover` straight to `value`:** price-scaled (Finding 1).
- **Appending the two kinds to `metrics_result.sibling_kinds`:** written after the flip, breaks the cache-freshness ordering.
- **Letting `compute_exposure_metrics` be the shared-key gate:** it covers exposure only and fails open.
- **Nested `data_quality_flags` inside `trade_metrics`:** off-list and anon-readable; lift to the top-level flags.
- **Raw exception text in a flag:** anon-readable column; stable enum codes only (G12.G.10).
- **Building the `_mark_complete` payload through a helper call:** blinds the two AST censuses.
- **A zero-count blob for a no-fills strategy:** the panel then says "No trades are recorded"; store NULL.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| FIFO matching, funding attribution, positions rewrite | a new matcher | `reconstruct_positions` | Decimal arithmetic, dust snap, per-strategy lock, atomic RPC, 277 paging already inside |
| Exposure aggregates and series | a new aggregation | `compute_exposure_metrics` | 10,000-point cap and truncation flags included |
| Turnover maths | a new formula | `compute_turnover_series_with_flags` (feed it a quantity grid) | NaN/Inf coercion, gap/NAV flags, golden-parity covered |
| Flag merge | hand OR/sum | `_merge_into_top_level_flags` -> `merge_dq_flags` | One reducer for bool-OR / int-sum / replace |
| Paged reads | `.limit(N)` or a bare `.execute()` | `paginated_select` with a total `order_by` | Phase 277: PostgREST caps at 1000 silently |
| Series write | a per-kind loop | `upsert_strategy_analytics_series_batch` | Atomic, service-role only |
| `__tests__` DB fake | a new MagicMock tower | `tests/fake_postgrest.FakeDb` | Truncates at `max_rows` exactly as the server does |

**Key insight:** every computation unit already exists and is golden-covered. The phase's risk is in the seams: units, eligibility, ordering, the allowlist and the failure arm. Do not re-derive any metric.

## Runtime State Inventory

Not a rename or migration phase; the section is omitted by rule. One state fact the planner needs: `public.positions` is rewritten per strategy on every eligible compute (a delete-then-insert RPC under an advisory lock), and PROD's `positions` rows for the four strategies are replaced on the first recompute. Owner-only read (`positions_read`), so no new disclosure.

## Common Pitfalls

### Pitfall 1: Price-scaled turnover published as a fraction
**What goes wrong:** `{date, turnover}` mapped to `{date, value}` verbatim gives values like 15,025.
**Why:** USD notional times mark price (Finding 1).
**How to avoid:** the quantity grid at the writer; arms: constant quantity with a doubling mark gives 0; a known USD change over a known peak gives the exact fraction (Pattern 2).
**Warning signs:** any `value` above a few units on a normal book; the chart's y axis in the thousands of percent.

### Pitfall 2: Off-list keys and a malformed blob
**What goes wrong:** `capital_weighted_roi`, nested `data_quality_flags`, `turnover_timestamp_coverage` ride into an anon-readable column; the TS parity pin never sees them (fixtures predate them).
**How to avoid:** projection plus the cross-language pin (Q4).

### Pitfall 3: Dead cells that look like failures
**What goes wrong:** "Trade profit factor" and "Payoff ratio" print dashes forever because no producer writes `profit_factor` / `payoff_ratio`.
**How to avoid:** say so in the verification so the PROD re-measure is not read as a partial failure; Open Question 2.

### Pitfall 4: Shared-key contamination through the loader
**What goes wrong:** exposure is refused but turnover is built from the same account-scoped snapshots.
**How to avoid:** the writer's own fail-closed probe (Q1), tested with a shared key where the snapshots hold both strategies' rows.

### Pitfall 5: Stale legacy rows survive
**What goes wrong:** a strategy with no snapshots keeps its legacy `{date, turnover}` rows (the panel keeps saying `legacy_rows`), or a failed writer leaves the last compute's figures beside fresh scalars.
**How to avoid:** both kinds are authoritative on every eligible arm; delete when empty or failed (Q6).

### Pitfall 6: Protected-refresh residual
**What goes wrong:** the refresh snapshot restores only four columns and three basis kinds. A final hop-2 failure after the series upsert but before a landed `_mark_complete` leaves new panel series beside the restored scalars, with `computed_at` unmoved; the cached payload (old key) stays consistent for up to an hour, then the new series show beside old trade metrics.
**How to avoid / accept:** name it in the plan as an accepted residual (not a new inconsistency class: 269's own residuals are the same shape). Do not extend the restore (a migration, out of scope).

### Pitfall 7: Exact-equality flag asserts
**What goes wrong:** 15 sites assert `data_quality_flags == {...}` across five files (`test_csv_analytics_runner.py` 7, `test_derive_broker_dailies_dualmode.py` 5, `test_computation_error_provenance_fallback.py` 1, `test_nav_marks_runner.py` 1, `test_pgrst204_recovery_fallback.py` 1). Any broker-sourced test whose mock now drives real helper calls, or any producer flag merged on an empty result (`exposure_metrics_no_snapshots` on a keyed strategy without snapshots), changes that dict.
**How to avoid:** flag policy: merge a producer flag only when it describes something the writer found on real data or a failure; do not stamp the informational `exposure_metrics_no_snapshots` / `exposure_metrics_apikey_lookup_failed` onto the row (log them). Run the 30-file census early (first task after the seam exists), and give the tests whose subject is not the writer one shared stub of the seam rather than editing each.

### Pitfall 8: Dark-path tokens in new text
**What goes wrong:** a docstring that names the retired runner trips `test_dark_path_deleted` (docstring lines are counted).
**How to avoid:** Q3.

### Pitfall 9: Typed flag keys
**What goes wrong:** an undeclared key fails `mypy --strict` on the TypedDict.
**How to avoid:** declare `trade_pnl_unit_unverified` (and any other new key) in `DataQualityFlags` in the same plan.

## Code Examples

Eligibility probe (fail closed), sketch following the file's `db_read_with_retry` idiom:
```python
# Source: analytics_runner.py strategy_keys read (~1667-1694) for the retry/raise shape;
#         position_reconstruction.py compute_exposure_metrics for the sibling query.
def _read_key_siblings() -> Any:
    return (supabase.table("strategies").select("id").eq("api_key_id", api_key_id).limit(2).execute())
res = await db_read_with_retry(_read_key_siblings)      # any exception => writer failure (store nothing)
shared = len(res.data or []) > 1
```
Panel series write/delete before the flip:
```python
def _write_panel_series() -> None:
    if result.series:
        supabase.rpc("upsert_strategy_analytics_series_batch",
                     {"p_strategy_id": strategy_id, "p_kinds": result.series}).execute()
    empty = [k for k in ("exposure_series", "turnover_series") if k not in result.series]
    if empty:
        supabase.table("strategy_analytics_series").delete().eq("strategy_id", strategy_id).in_("kind", empty).execute()
await db_execute(_write_panel_series)    # order: after _persist_cash_series, before _mark_complete
```
Native-unit rule:
```python
if _native_unit is not None or _unit_switch is not None:
    for k in ("expectancy", "avg_winning_trade", "avg_losing_trade"):
        projected[k] = None
    flags["trade_pnl_unit_unverified"] = True
```
TS subtitle (ExposureAndGreeksPanel.tsx, Phase 283 copy):
```tsx
<FigureHeader title={title} subtitle="Daily turnover as a percent of peak gross exposure." selected={selected}>
// caption: `Latest ${formatCloseDay(last.date)}: ${pct(last.value, 1)} of peak gross exposure.`
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Trades-based runner computed everything incl. scalars | Scalars from the dailies-canonical derive; trade/exposure panels have no writer | Phase 106 Stage B (`b196de6c8`, 2026-07-15) | The panels 283 revived read nothing |
| NAV = tenant balance | NAV = per-strategy peak gross exposure | audit C-0221 / H-0636 | Q1 keeps it |
| Series written after the flip | Series before the flip, columns in the flip | this phase (CONTEXT) | Cache key and series move together |

**Deprecated/outdated:** the `account_balance_*` / `no_linked_api_key` turnover note; `{date, turnover}` rows (`legacy_rows`).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The generic-ccxt `size_usd = notional` is USD for every venue the four PROD strategies use | Q5 | Quantity grid inherits a wrong unit on that venue; turnover off by a constant factor |
| A2 | `size_base` is not a coin quantity for coin-margined swaps whose `contractSize` is a USD face value | Q5 | None for option A (it does not use `size_base`); only the rejection of option C rests on it |
| A3 | `trades.cost` for a native-unit account is quote notional, not the account's coin | Q7 | `gross_volume_usd` etc. mislabelled for a coin-margined record |
| A4 | Fills are strategy-scoped even when an API key is shared, so excluding shared keys is conservative, not required | Q1 | If wrong, excluding is still safe; including would not be |
| A5 | The Railway `TRADE_MIX_HAS_MAKER_TAKER` value today is unknown (CHANGELOG records it set true historically); both 2- and 4-bucket parse | Q2 | Mix shape differs from expectation; parser accepts both |
| A6 | A delete failure should propagate (retry) rather than be swallowed | Q6 | Needs founder confirmation (OQ5) |
| A7 | No cache-key bump is needed unless the payload type gains a non-optional field | Q8 | A stale shape served for the TTL |
| A8 | `reconstruct_positions` FIFO at PROD scale stays well under a second on the event loop | Q9 | WEDGE-01-class stall on a far larger strategy |

## Open Questions (RESOLVED)

All eight are decided in 286-CONTEXT.md, sections "Plan-time decisions" and "Planner rulings" (Q6 was resolved opposite to the recommendation: native-unit dollar volume keys are nulled).

1. **Turnover numerator (Finding 1).**
   - Known: the helper chain is price-scaled by measurement; option A (quantity grid at the writer) is cheapest and keeps the loader and golden pins.
   - Unclear: the venue unit of `notional` for the four PROD strategies (not queried; this research does not touch PROD).
   - Recommendation: option A, with the two property arms in Pitfall 1; record the Q1 ruling's premise correction in the plan and the CHANGELOG ("the proxy denominator was right; the numerator was not").
2. **`profit_factor` and `payoff_ratio` have no producer.** Recommendation: leave unwritten (no key outside the allowlist without the parity amendment), state "two dashes by design" in the verification, and route a producer as a follow-up if wanted. Alternative: add both to `_compute_derived_trade_metrics`, `FROZEN_TRADE_METRICS_KEYS` and a parity regen in this plan.
3. **Approximation note: delete the flag-keyed plumbing, or reword both sentences?** Recommendation: delete (the writer can never set those flags again); needs a confirmation because the Q1 wording says "reword".
4. **`volume_metrics` column content.** Recommendation: the legacy shape (`_compute_volume_aggregator` output, matching `regen_golden.py` and `test_metrics_parity.py`), not the TS `VolumeMetrics` interface (`buy_volume_pct ... total_volume_usd`), which has no reader (`src/lib/types.ts:621-628`).
5. **Series delete failure.** See Q6; recommendation: propagate to the catch-all.
6. **Native-unit volume dollars.** Recommendation: leave them (not P&L-derived); confirm.
7. **Shared key.** Recommendation: write nothing for the strategy (columns NULL, series deleted), matching CONTEXT's scope sentence; the alternative (fills are strategy-scoped, so trade metrics could be written) rests on A4.
8. **`TRADE_MIX_HAS_MAKER_TAKER`.** Recommendation: restore the env gate exactly as before (`os.getenv(..., "false").lower() == "true"` and per-strategy ≥99% coverage), because `test_metrics_parity.py` models that contract; add `import os`.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python | pytest, mypy | yes | 3.14.3 local (CI and `pyproject.toml` target 3.12) | `make rebuild-venv` for a 3.12 venv |
| pytest | all arms | yes | 9.0.2 local (CI 9.2) | — |
| pytest-xdist | CI `-n auto --dist loadgroup` | no (local `-n` rejected) | — | run serially locally; the full suite is slow, run the touched files |
| pytest-asyncio / pytest-cov | arms / coverage gate | yes | 1.3.0 / 7.1.0 | — |
| mypy | type gate | yes | 2.0.0 (clean at HEAD, 152 files) | — |
| Node and `node_modules` | vitest, tsc | no `node_modules` in this worktree | — | run `npm ci` in the worktree before any TS verification |
| Supabase local stack | live-DB test modules | not needed for this phase's arms | — | the arms run on `FakeDb` |
| PROD / TEST DB | post-ship backfill reading | out of scope here | — | post-ship step, marker query first |

**Missing dependencies with no fallback:** none for planning.
**Missing dependencies with fallback:** xdist (serial runs), `node_modules` (`npm ci`).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest 9.x + pytest-asyncio (`asyncio_mode = auto`); vitest for TS |
| Config file | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml`, `vitest.config.ts` |
| Quick run command | `cd analytics-service && python3 -m pytest tests/test_trade_panels_writer.py tests/test_csv_analytics_runner.py tests/test_dark_path_deleted.py -q -p no:cacheprovider` |
| Full suite command | `cd analytics-service && pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` (CI) |
| Type gate | `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |
| TS | `npx vitest run src/lib/factsheet/panel-series.test.ts "src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx"` after `npm ci` |

### Phase Requirements -> Test Map
| Handle | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| W-1 | eligible record writes projected blob + `volume_metrics` + `exposure_metrics`; no-fills writes NULL | unit (real helpers on FakeDb) | `pytest tests/test_trade_panels_writer.py -k eligible` | Wave 0 |
| W-1 | stored keys equal the allowlist; off-list keys absent | unit + cross-language | `pytest tests/test_trade_panels_writer.py -k allowlist` | Wave 0 |
| W-2 | turnover is a fraction: constant quantity + doubling mark = 0; known delta over peak = exact value | unit | `-k turnover_units` | Wave 0 |
| W-2 | series RPC call precedes the `_mark_complete` upsert; both carry the run | unit (call order) | `-k order` | Wave 0 |
| W-3 | any writer exception: NULL columns, both kinds deleted, flags, status still `complete` | unit | `-k failure` | Wave 0 |
| W-3 | `PaginatedSelectTruncated` still fails the run | unit | `-k truncation` | Wave 0 |
| W-4 | CSV / composite / deleted-key: NULL, no series call (existing assert) | unit | `pytest tests/test_csv_analytics_runner.py -k happy_path` | yes |
| W-4 | shared key: NULL, series deleted, skip flags; lookup failure is a writer failure | unit | `-k shared` | Wave 0 |
| W-4 | no snapshots: legacy rows deleted | unit | `-k stale_series` | Wave 0 |
| W-5 | native unit / unit switch: expectancy and averages null, flag set | unit | `-k native_unit` | Wave 0 |
| W-6 | subtitle, caption, approximation copy | component | `vitest run ...ExposureAndGreeksPanel.test.tsx panel-series.test.ts` | yes (edit) |
| W-7 | dark-path gate unchanged and green; mypy clean | static | `pytest tests/test_dark_path_deleted.py`; mypy command above | yes |
| W-8 | 7k fills + 3k snapshots paged and fast (generous ceiling) | perf arm | `-k scale` | Wave 0 |

### Sampling Rate
- **Per task commit:** the quick run command plus mypy on the touched module.
- **Per wave merge:** all 30 files that import `run_csv_strategy_analytics` (`grep -l run_csv_strategy_analytics tests/*.py`) and `tests/test_computing_started_at_stamp.py`, `tests/test_computation_error_provenance_census.py`, `tests/test_metrics_parity.py`, `tests/test_paginate_277_07.py`.
- **Phase gate:** full CI-shaped suite, mypy, `npm run typecheck`, vitest on the touched TS files, before `/gsd-verify-work`.

### PROOF-01 neuters (each RED first, restored from a byte backup, never `git checkout`)
Replace the quantity-grid call with the raw loader grid (turnover arm RED); drop the projection (allowlist arm RED); move the series call after `_mark_complete` (order arm RED); remove the delete on failure (failure arm RED); drop the shared-key probe (shared arm RED); skip the native-unit nulling (W-5 RED). Record the neuter edit, command, RED line and GREEN line in each SUMMARY.

### Wave 0 Gaps
- [ ] `analytics-service/tests/test_trade_panels_writer.py` — W-1 to W-5, W-8
- [ ] a shared seam stub for the 30 files whose subject is not the writer, decided by the census
- [ ] a cross-language allowlist pin (inside the new file)
- [ ] `npm ci` in the worktree before any TS arm

## Security Domain

`security_enforcement` is absent in `.planning/config.json`, so it is enabled.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | — |
| V4 Access Control | yes | service-role-only writes (RPC granted to `service_role`); RLS deny-all on the series table; per-viewer dollar strip `withViewerAum`; the anon column revoke is 285.1 PR-B and gates this PR |
| V5 Input Validation | yes | writer-side allowlist projection; reader-side `parseTradeStats` / `keep*Points`; finite-number guards already in the helpers |
| V6 Cryptography | no | — |
| V7 Error Handling and Logging | yes | stable enum codes in anon-readable flags, never raw exception text; one logged warning per failure |
| V8 Data Protection | yes | flags carry booleans, counts and dates only; no `account_balance_usdt` read; dollars only in columns that 285.1 revokes for anon |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Anonymous read of dollar blobs before the revoke | Information disclosure | Ship gate: PR not opened until the 285.1 PR-B migration is applied on PROD |
| Per-trade P&L leak (H-0737) | Information disclosure | `realized_pnl_per_trade` popped; projection allowlist |
| Account balance recoverable from exposure x turnover (C-0221 / H-0636) | Information disclosure | Peak-gross proxy kept (Q1); the audit's accepted trade-off (dollar position change from the two series) is unchanged and the exposure arm is restricted by 285.1 |
| Cross-strategy contamination on a shared key | Tampering / disclosure | fail-closed eligibility probe; turnover refused with exposure |
| Raw exception text in anon-readable flags | Information disclosure | enum codes (G12.G.10) |
| Stale figure beside fresh scalars | Repudiation / integrity | store-nothing failure arm; authoritative series |

## Project Constraints (from CLAUDE.md)

- Next.js here has breaking changes: read the relevant guide in `node_modules/next/dist/docs/` before writing TS (`AGENTS.md`); the TS edits are copy and a type, but `npm ci` first.
- DESIGN.md governs all visual copy and spacing; the turnover copy edit stays inside the 283 UI-SPEC voice.
- Plans touching the pytest suite run it from `analytics-service/` only; mypy strict is part of every analytics-touching pre-push check; never `importlib.reload` in tests.
- Data-integrity and user-facing gates must be able to fail (neuter, see RED, restore from a byte backup; never `git checkout` / `restore` / `stash` on uncommitted work).
- Never write a skip-trailer token in any commit message or PR body, even to deny it; count checks bound to the head SHA, not "no red".
- CHANGELOG discipline: every ship writes a `## [X.Y.Z.B] - YYYY-MM-DD` entry in the same commit as the VERSION bump (VERSION and `package.json` byte-equal 4-digit strings), grouped by theme with a commit-to-bullet cross-check; name closed `TODOS.md` ids and delete them in the same PR.
- `TODOS.md` holds open work only; LOW and Info survivors go to REVIEW.md, never TODOS.
- A ship branch must change nothing under `.planning` (check before push); this phase's PR is held until 285.1 PR-B is on origin/main and applied on PROD.
- Never invent data: uncomputable metrics are null. Annualization conventions are not touched here.
- Public repo: no secrets, PROD ids, home paths or account numbers in tracked text; request shapes at class level only.
- Dark-path gate (`tests/test_dark_path_deleted.py`) stays unedited and green; verification frontmatter uses `verified_at_sha` + `drift_subjects`, never `covered_digest`.
- PROD reads and writes are authorized by the founder but are a post-ship step here (marker query first).

## Sources

### Primary (HIGH confidence — read this session)
- `analytics-service/services/analytics_runner.py` (module docstring, `DataQualityFlags`, `_load_position_time_series`, all `_compute_*` helpers, `run_csv_strategy_analytics` in full)
- `analytics-service/services/position_reconstruction.py` (`reconstruct_positions`, `_attribute_funding`, `compute_exposure_metrics`, `compute_turnover_series_with_flags`)
- `git show b196de6c8~1:analytics-service/services/analytics_runner.py` (the deleted writer)
- `analytics-service/services/job_worker.py` (`run_compute_analytics_from_csv_job`, `_enqueue_csv_analytics`, composite write, `_restore_hop1_writes`), `services/basis_series.py` (`persist_basis_series`), `services/positions.py` (snapshot normalizers)
- `analytics-service/tests/test_dark_path_deleted.py`, `tests/_scan_helpers.py`, `tests/test_csv_analytics_runner.py`, `tests/test_paginate_277_07.py`, `tests/fake_postgrest.py`, `tests/fixtures/golden_252d_{input,expected}.json`
- `src/lib/factsheet/{trade-stats,panel-series,fetch-and-build-payload,types}.ts`, `src/lib/metrics-parity-helper.ts`, `src/app/factsheet/[id]/v2/{ExposureAndGreeksPanel,TradesAndPositionsPanel,page}.tsx`
- `supabase/schema/baseline.sql` (`trades`, `upsert_strategy_analytics_series_batch`, `positions` policies), `supabase/migrations/20260428120919_strategy_analytics_series.sql`, `20260412094450_position_snapshots.sql`, `20261209150000_refresh_snapshot.sql`
- `.planning/phases/286-*/286-CONTEXT.md`, `283-{RESEARCH,UI-SPEC,REVIEW,SECURITY,VERIFICATION}.md` and the 02/03/09 SUMMARYs, `.planning/ROADMAP.md` (Phase 285.1 and 286), `.planning/config.json`, `.planning/STATE.md`
- Measurements run this session against the worktree: the turnover probe, a key-set probe through the real producers on `FakeDb`, a 7k-fill scale probe, a prototype wiring over 30 test files (scratch copy), and `mypy` on HEAD

### Secondary (MEDIUM confidence)
- `CHANGELOG.md` history for `TRADE_MIX_HAS_MAKER_TAKER` (historical, not the current Railway value)

### Tertiary (LOW confidence)
- none beyond the `[ASSUMED]` rows above

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — no new dependency; every helper exists at HEAD.
- Architecture: HIGH — one success write, one insertion point; ordering is CONTEXT-locked.
- Turnover repair: MEDIUM — measured fix; venue unit of `notional` unverified (A1).
- Pitfalls: HIGH — each is measured or read from source.
- Test blast radius: MEDIUM — prototype ran with empty fills and no flag merge; the plan's first task re-measures.

**Research date:** 2026-12-14
**Valid until:** 2026-12-28 for line citations (symbols are stable; `analytics_runner.py` is edited by several phases, so cite by symbol)
