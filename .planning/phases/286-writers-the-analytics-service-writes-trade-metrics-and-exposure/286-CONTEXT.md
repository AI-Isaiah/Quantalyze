# Phase 286: WRITERS — the analytics service writes trade metrics and exposure series again - Context

**Gathered:** 2026-12-14
**Status:** Ready for planning (founder rulings Q1 and Q2 recorded 2026-12-14)

<domain>
## Phase Boundary

On every successful compute of a single-key, API-sourced strategy, the analytics service writes `strategy_analytics.trade_metrics` (and the `volume_metrics` / `exposure_metrics` aggregates that feed it) and the `exposure_series` and `turnover_series` kinds of `strategy_analytics_series`, so the factsheet's Trades & positions and Exposure & benchmark greeks panels (shipped by Phase 283, v0.133.153.0) carry live figures instead of their reason lines.

Out of scope: the panels themselves (283 shipped them and their say-why lines), the anon column revoke (285.1 ANONGRANTS), and signed-in non-allocator reads of dollar figures (booked for v1.25 by the founder, 2026-12-14). No trades-based recompute of the SCALAR metrics comes back: the backbone keeps computing them (106 Stage B, `tests/test_dark_path_deleted.py` stays green and unweakened).

</domain>

<decisions>
## Implementation Decisions

### Inherited founder rulings (quoted from the ROADMAP and the 285.1 / 283 records)
- 283, 2026-12-09, "Ship panels + book writers (Recommended)": the writer restoration is this phase.
- 283, 2026-12-09, "Allocators + own manager (Recommended)": gross volume, mean trade size, dollar turnover, expectancy and the USD exposure chart are an AUM proxy under 194 D-22, stripped by `withViewerAum` for any viewer who may not see AUM.
- 285.1, 2026-12-14: anonymous viewers must not read a strategy's AUM or the dollar-value blobs; `max_capacity` and `avg_daily_turnover` stay public; signed-in non-allocator reads are booked for v1.25 and are not this phase's job.
- Ship gate (coordinator, from the 285.1 dependency): this phase may discuss, plan, execute, review and verify now, but its PR is NOT opened for merge until a migration named like `*anon_dollar_columns_revoke*` (285.1 PR-B) is on origin/main and applied on PROD. Restoring the writers before that revoke would expose live dollar figures to anonymous viewers (the class is named in the Phase 285.1 ROADMAP entry and in 283's KL-283-01; request shapes are deliberately not recorded here).

### Where the writer lives
- The writer runs inside `run_csv_strategy_analytics` (`analytics-service/services/analytics_runner.py`), the sole live compute entry point, on its success path, as a side-output step that reuses the retained helpers (`reconstruct_positions`, `_compute_volume_metrics`, `_compute_derived_trade_metrics`, `_compute_trade_mix`, `_load_position_time_series`, `compute_exposure_metrics`, `compute_turnover_series_with_flags`). It never feeds the scalar metrics. — **Reversibility:** costly — it changes the success-write contract of the one live compute path and every test that pins `"trade_metrics": None`.
- Scope of records: single-key API strategies (a linked `api_key_id` not shared with another strategy) with stored fills. Measured on PROD 2026-12-14: every strategy holding fills or position snapshots (4) is single-key and unshared, so the filter excludes none of today's live inputs. CSV uploads and multi-key composites (`job_worker.py` composite write) keep writing NULL, and the panels keep their existing CSV / not-computed reason lines. The existing shared-key refusal in `compute_exposure_metrics` stays. — **Reversibility:** costly — widening later is additive, but narrowing after composites start writing would leave stale rows.
- No retired token returns (`run_strategy_analytics`, `"compute_analytics"`, `run_compute_analytics_job`); the dark-path gate is not edited.

### Ordering, freshness and failure
- One order, stated once: the writer computes its outputs before the scalar flip; the `exposure_series` / `turnover_series` rows go through `upsert_strategy_analytics_series_batch` BEFORE `_mark_complete`, and `trade_metrics` / `volume_metrics` / `exposure_metrics` ride in the `_mark_complete` payload itself, so `strategy_analytics.computed_at` and the series' own `computed_at` move together (283 REVIEW: the 1 h payload cache would otherwise serve a stale series). A writer failure never fails the compute: the scalars still flip to `complete`, and a named data-quality flag plus a logged warning record the cause. A typed pagination truncation stays fail-loud as it already is.
- Founder ruling 2026-12-14 (Q2), verbatim: "Store nothing (Recommended)" — a failed writer stores empty trade metrics and no series for that compute; the panel shows its "not available" line. Applied as: on a writer failure the `_mark_complete` payload carries NULL `trade_metrics` / `volume_metrics` / `exposure_metrics`, and any existing `exposure_series` / `turnover_series` rows for the strategy are removed, so no older figure stands beside the fresh scalars. — **Reversibility:** costly — it decides what every reader sees on the failure arm.

### What the stored values may contain
- `turnover_series` points are `{date, value}` where `value` is a FRACTION (read through `pct` by the 283 panel), never a dollar figure. The helper's `{date, turnover}` key is mapped to `value` at the writer, and the legacy `{date, turnover}` rows are replaced on the next compute. Whether anon keeps the turnover arm after 285.1 PR-B is conditional on that PR (the `exposure` panel arm of `fetch_strategy_lazy_metrics` returns both kinds, `20260428120919_strategy_analytics_series.sql`); the writer is safe either way because the value carries no dollars. — **Reversibility:** one-way — the 283 UI reads `{date, value}` and treats `{date, turnover}` as legacy.
- Founder ruling 2026-12-14 (Q1), verbatim: "Proxy + fix wording (Recommended)" — always divide turnover by peak gross exposure; reword the 283 turnover subtitle and approximation note to name gross exposure as the denominator. Background: audit ruling C-0221 / H-0636 (`_load_position_time_series` docstring) replaced the account balance with this per-strategy constant proxy so a reader of both series cannot recover the account balance; `account_balance_unavailable` / `no_linked_api_key` stay informational and no longer drive a turnover note that blames a missing balance. — **Reversibility:** costly — changes stored turnover values and user-facing copy.
- Nothing the writer produces goes into `metrics_json` (anon-readable); the legacy runner also wrote these outputs only to their own columns and sibling rows.
- `trade_metrics` holds only the allowlisted keys (`FROZEN_TRADE_METRICS_KEYS`, `src/lib/metrics-parity-helper.ts`); per-trade P&L stays stripped (H-0737). No key is added outside that list unless the parity pin is updated in the same plan.
- P&L unit (283 V-1, open for this phase): the writer states the unit. For a USD-returns record the dollar keys are quote-currency dollars. For a native-unit (coin-margined) record the P&L-derived dollar keys (expectancy and kin) are written null with a named flag, because the formula has no inverse-contract handling; the 283 parser already prints an em-dash there. Uncomputable is null, never an invented unit. — **Reversibility:** costly — published figures.
- `data_quality_flags` and `metrics_json` are anon-readable and stay so: the writer's flags carry booleans, counts and dates only, never a dollar amount.

### Backfill and measurement
- After the ship deploys (and after 285.1 PR-B is applied), the strategies with fills are recomputed through the product's own recompute path, and PROD is re-measured: rows carrying `trade_metrics`, fresh `exposure_series` / `turnover_series` rows on `{date, value}`. PROD on 2026-12-14 (marker query first): 43 strategies, 13 with an api key, 4 with fills (15,826 trade rows, latest 2026-12-13) and 4 with position snapshots (latest 2026-12-14); 0 rows carry `trade_metrics`; 6 exposure/turnover series rows. This is a post-ship step and is recorded as such in the verification, not run before merge.

### Plan-time decisions (phase agent, 2026-12-14, from 286-RESEARCH.md Open Questions; each takes the root-cause or fail-closed option)
- Turnover numerator: `_load_position_time_series` feeds signed `size_usd` into `compute_turnover_series_with_flags`, which multiplies by `mark_price` again, so the stored ratio is price-scaled (measured in RESEARCH). The writer converts the USD grid to base quantity (`size_usd / mark_price`) before the turnover helper, so `value` = |Δ USD position| / peak gross exposure, exactly as the Q1 ruling states. This is a bug fix inside the ruling, not a new ruling; the CHANGELOG names it.
- `profit_factor` / `payoff_ratio`: no producer emits them; they stay unwritten and the 283 cells keep their dashes. Recorded as a known limit in the verification, not built here.
- Approximation note: per Q1, the 283 turnover approximation note is reworded (with the subtitle) to name peak gross exposure as the denominator, and shown whenever a turnover chart is drawn; the copy no longer depends on `account_balance_unavailable` / `no_linked_api_key`.
- `volume_metrics` column keeps the legacy aggregator shape the deleted runner wrote.
- A failed delete of stale `exposure_series` / `turnover_series` rows propagates to the catch-all, so the job retries rather than leaving old series beside fresh scalars (Q2). This is the one case where the writer fails the compute; every other writer failure follows Q2 (store nothing, flag, compute stays complete).
- Native-unit (coin-margined) records: P&L-derived keys (`expectancy`, `avg_winning_trade`, `avg_losing_trade`) AND the dollar volume keys are written null with the flag `trade_pnl_unit_unverified`, because `trades.cost` has no verified unit there (fail closed; uncomputable is null).
- Shared key: write nothing (NULL columns) and delete the strategy's exposure/turnover series; the writer runs its own fail-closed unshared-key probe before `reconstruct_positions`.
- The `TRADE_MIX_HAS_MAKER_TAKER` env gate is restored as the deleted runner had it.
- Series rows are authoritative on every eligible arm: an empty or failed series deletes the stored row, which also clears the six legacy `{date, turnover}` rows on the next compute.

- Planner rulings (2026-12-14, recorded by the phase agent): `requirements:` in the plans holds the research handles W-1..W-8 (ROADMAP says TBD); a date where a held symbol has no positive finite mark is dropped from the turnover grid; a symbol leaving the book is priced at its last stored mark (its exit counts as its last USD size); `unit_switch` records follow the native-unit null rule; per-bucket `trade_mix.total_notional` is null on native and switched records; exact copy: subtitle "Daily turnover as a percent of peak gross exposure.", caption "Latest {day}: {pct} of peak gross exposure.", note "Approximate: turnover is measured against peak gross exposure, not against the account balance.", the legacy-rows sentence names peak gross exposure; `turnoverApproximation` is deleted end to end, no cache-key bump; `position_metrics_error` gains `KEY_SHARING_PROBE_FAILED` and `TRADE_PANELS_COMPUTE_FAILED`; the 283-UI-SPEC copy rows are updated on main after ship (a ship branch changes nothing under .planning).
- 285.1 PR-B (merged 79370abfc, migration `20261211120000_anon_dollar_columns_revoke.sql`) revoked the anon column SELECT on the three trade columns and `strategies.aum`, and DROPPED both exposure series kinds from `fetch_strategy_lazy_metrics`; the 283 panels read the series server-side (`src/lib/factsheet/panel-series.ts`), so no RPC path carries them now.

### Decided autonomously
- [Ordering] Q: "Series before or after the scalar flip?" → Selected: "before, with the column outputs in the flip payload" — a code-order choice inside one function.
- [Tests] Q: "How are the writers proven?" → Selected: "pytest arms on the runner success path for each record class (single-key API with fills, shared key, CSV, composite, native unit, writer failure), each RED on a neutered copy first per PROOF-01, plus mypy strict" — test-only, local to analytics-service.
- [Flags] Q: "Flag naming" → Selected: "reuse the existing TypedDict keys in `analytics_runner.py` (`account_balance_unavailable`, `exposure_metrics_*`, `turnover_*`) and add only what is missing" — internal names, cheap to rename before ship.

### Claude's Discretion
- Plan split and wave layout; whether the writer is a helper function in `analytics_runner.py` or a small new module.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `analytics_runner.py` retains `_load_position_time_series`, `_compute_volume_metrics`, `_compute_position_side_volume_pcts`, `_compute_derived_trade_metrics`, `_compute_volume_aggregator`, `_compute_trade_mix`, `_merge_into_top_level_flags` and the flag TypedDict; its module docstring says they are kept as computation units.
- `position_reconstruction.py`: `reconstruct_positions`, `compute_exposure_metrics` (shared-key refusal, 10,000-point cap), `compute_turnover_series_with_flags` (emits `{date, turnover}`).
- The deleted runner's writer section is readable at `git show b196de6c8~1:analytics-service/services/analytics_runner.py` (account-balance flags around line 1270, the helper calls around line 1420).
- `upsert_strategy_analytics_series_batch` RPC is the existing sibling-kind writer, already called on the CSV success path.

### Established Patterns
- `run_csv_strategy_analytics` persists the cash series before `_mark_complete`, wraps writes in `upsert_or_drop_provenance`, and degrades a sibling-batch failure to `sibling_kinds_failed` without failing the compute.
- Golden and parity suites (`tests/test_metrics_parity.py`) already exercise the helpers and assert `turnover_series` / `exposure_series` are runner-level sibling kinds.

### Integration Points
- Readers: the 283 panels via `src/lib/factsheet/trade-stats.ts` (allowlist parser) and `src/lib/factsheet/panel-series.ts` (`keepExposurePoints`, `keepTurnoverPoints`, the legacy-row cause), stripped per viewer by `withViewerAum`.
- `strategy_analytics_series` has a deny-all RLS policy; anon reaches it only through `fetch_strategy_lazy_metrics`.

</code_context>

<specifics>
## Specific Ideas

- The coordinator brief requires mypy strict in pre-push checks, pytest run only from `analytics-service/`, and the ship stop described above ("ready, waiting on 285.1 PR-B").

</specifics>

<deferred>
## Deferred Ideas

- Writers for multi-key composites (`job_worker.py` composite write) — needs a per-member fill merge; not booked.
- Signed-in non-allocator reads of dollar figures — v1.25 per the founder ruling of 2026-12-14.

</deferred>
