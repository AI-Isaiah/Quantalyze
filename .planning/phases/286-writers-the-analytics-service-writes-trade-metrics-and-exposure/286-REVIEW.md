---
phase: 286-writers-the-analytics-service-writes-trade-metrics-and-exposure
reviewed: 2026-12-15T14:45:00Z
depth: deep
round: 3
files_reviewed: 19
files_reviewed_list:
  - analytics-service/services/analytics_runner.py
  - analytics-service/tests/conftest.py
  - analytics-service/tests/test_job_worker_sync_funding.py
  - analytics-service/tests/test_trade_panels_writer.py
  - src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx
  - src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx
  - src/app/factsheet/[id]/v2/page.aum-gate.test.tsx
  - src/lib/factsheet/fetch-and-build-payload.panels.test.ts
  - src/lib/factsheet/fetch-and-build-payload.ts
  - src/lib/factsheet/panel-series.test.ts
  - src/lib/factsheet/panel-series.ts
  - src/lib/factsheet/types.ts
  - src/lib/factsheet/viewer-aum.test.ts
  - src/lib/factsheet/viewer-aum.ts
  - src/lib/types.ts
  - src/lib/factsheet/composite-read-path.ts
  - src/lib/factsheet/composite-read-path.test.ts
  - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx
  - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx
findings:
  critical: 0
  warning: 0
  info: 21
  total: 21
  necessity: 1
status: clean
---

# Phase 286: Code Review Report (round 1)

**Reviewed:** 2026-12-15T11:45:22Z
**Depth:** deep (cross-file: `position_reconstruction.py`, `positions.py`, `db.py`, the series RPC, the anon revoke migration, the TS readers `trade-stats.ts` / `panel-series.ts` / `viewer-aum.ts`)
**Files Reviewed:** 15
**Status:** issues_found

## Summary

The phase diff is `git diff $(git merge-base HEAD origin/main)..HEAD -- . ':!.planning'` on `feat/286-writers`. The locked CONTEXT rulings (Q1, Q2, the plan-time decisions and the planner rulings) are not reported as findings. The known limits in `286-04-SUMMARY.md` are not either, unless repo evidence shows a recorded assumption is false (WR-02).

What holds, and how it was checked:

- **Order.** The panel series go through `_write_panel_series` after the cash series and before `_mark_complete`. The three columns ride in the flip payload. `_mark_complete` reads `_panels` at call time, so the store-nothing result that replaces `_panels` after a failed upsert is what gets written.
- **Q2 store-nothing.** Every stage failure, including a failed probe or a non-list probe, nulls all three columns, deletes both kinds and names a fixed code. The compute still completes. The only exceptions are a failed delete and a typed truncation; both are decided at plan time.
- **Shared-key probe.** It runs first, reads at most two rows and fails closed. The re-check in `compute_exposure_metrics` runs before `reconstruct_positions`, the one write.
- **Turnover numerator.** On a linear book with one side per symbol, the quantity grid gives `|Δqty| × mark / peak gross`. The tracer, mark-doubling, dropped-day and exit arms each check this.
- **Allowlist.** The projection is checked against the TS `FROZEN_TRADE_METRICS_KEYS`.
- **Native-unit and unit-switch nulling.** The eight dollar keys and the bucket notionals are nulled. The TS parser nulls `expectancy` for a native `returnsUnit` independently.
- **Anon-readable columns.** Nothing the writer produces enters `metrics_json`. The writer's flags are bools, counts, dates and fractions. Every reconstruct and turnover flag source was traced (`position_reconstruction.py` and `merge_dq_flags`). The TS parser never reads `avg_winning_trade` / `avg_losing_trade` / `total_volume_usd` / `total_notional`. No view or SECDEF function spreads a `strategy_analytics` row (baseline grep).
- **Tests.** `tests/test_trade_panels_writer.py` passes (`43 passed`). Its arms assert outcomes computed from seeded rows, and the SUMMARYs record a RED run of each arm against a neutered copy.

Two MEDIUM (user-facing, data-integrity) problems remain. Both are in what the restored writer **publishes**, not in its control flow:

- **WR-01:** a two-sided (hedge-mode) book publishes the wrong turnover.
- **WR-02:** on an inverse leg, `size_usd / mark` is not the held quantity, so the writer publishes turnover with no trade behind it. For OKX inverse swaps the stored `size_usd` is also a coin amount. Both are reproduced or traced at the pinned ccxt.

Turnover is not stripped for any viewer, so both reach anonymous readers (evidence inline).

Coverage note: every one of the 15 files was read in full or as its complete diff. The `strategy_keys` sharing question was checked: neither CONTEXT nor RESEARCH defines a key that is also a composite member as shared, so the probe's `strategies.api_key_id` definition matches the ruling.

## Warnings

### WR-01: MEDIUM (user-facing, data-integrity): A hedge-mode book (long and short of one symbol on the same day) publishes wrong turnover, against a denominator that is not the charted peak gross exposure

**File:** `analytics-service/services/analytics_runner.py:623` (loader grid), `:671` (denominator), `:1635` (`_usd_grid_to_quantity_grid`)
**Issue:** `_load_position_time_series` keys its grid by symbol only:

```python
positions_by_date.setdefault(d, {})[sym] = signed
```

`position_snapshots` is unique on `(strategy_id, snapshot_date, symbol, side)`. OKX hedge mode writes one long row and one short row per symbol (`services/positions.py:8` and `:510`, "dual-side returns separate long/short entries per symbol"). The rows are read ordered by `side`, so the short leg overwrites the long leg. The phase builds the turnover numerator and the `nav_proxy` denominator on this collapsed grid. `compute_exposure_metrics`, which draws the exposure chart, sums both legs. Result:

- the turnover ignores one leg's trading entirely;
- the "peak gross exposure" in the published copy is not the peak of the charted gross series.

Reproduced through the real runner with the phase's own harness (scratch test, not committed). Snapshots: day 1 long 1 BTC and short 1 BTC; day 2 long 2 BTC and short 1 BTC, all at mark 60,000.

```
turnover [{'date': '2024-03-01', 'value': 0.0}, {'date': '2024-03-02', 'value': 0.0}]
exposure [{'date': '2024-03-01', 'gross': 120000.0, 'net': 0.0}, {'date': '2024-03-02', 'gross': 180000.0, 'net': 60000.0}]
```

The correct day-2 value is 60,000 / 180,000 = 0.333333. The published value is 0.0, and no flag is raised. Turnover is never stripped by `withViewerAum`, so anonymous viewers see it. No RESEARCH, PLAN or SUMMARY file mentions hedge mode or two-sided books.
**Fix:** key the writer's grid by leg, not by symbol:

- Build the quantity grid and the price grid from `f"{sym}|{side}"` keys, holding unsigned quantity per leg.
- Compute the denominator as `max_t Σ |size_usd|` over all legs, the same quantity `compute_exposure_metrics` charts.

The least invasive change is a writer-local loader, or a `by_leg=True` mode on `_load_position_time_series`, so the parity and golden suites that pin the retained helper stay as they are. Add an arm with both legs of one symbol where one leg changes. It must be RED on the current code (0.0) and GREEN at 0.333333.

### WR-02: MEDIUM (user-facing, data-integrity): On an inverse (coin-margined) leg, `size_usd / mark` is not the held quantity, so the writer publishes turnover that nothing traded; for OKX inverse swaps the stored `size_usd` is also a coin amount

**File:** `analytics-service/services/analytics_runner.py:1635` (`_usd_grid_to_quantity_grid`); producer `analytics-service/services/positions.py:416`
**Issue:** The plan-time decision converts every snapshot leg to a quantity as `size_usd / mark_price`, and RESEARCH Finding 1 / A1 records the generic ccxt `notional` as USD [VERIFIED]. Both premises hold for a linear contract and fail for an inverse one. There are two parts.

1. **Reproduced: the conversion creates turnover from a price move alone.** On an inverse contract the holding is a fixed USD face, so the coin equivalent moves with the mark. Run through the real runner with the phase's own harness (scratch test, not committed): one leg with a constant `size_usd` of 10,000 on both days, mark 60,000 then 66,000, nothing traded:

   ```
   inverse turnover [{'date': '2024-03-01', 'value': 0.0}, {'date': '2024-03-02', 'value': 0.1}]
   ```

   The writer computes `|10,000/66,000 - 10,000/60,000| x 66,000 = 1,000` against a peak of 10,000, so it publishes 10% turnover on a day with no trade. The Q1 ruling defines the value as `|Δ USD position| / peak gross exposure`, which is 0 here. Note on scope: this probe was shaped on Deribit's normalizer (futures `size_usd = abs(size)`, the USD face, `positions.py:316-320`). Deribit is excluded from the poll cohort (migration `20261126180000`), so on PROD today it is reachable only through a venue whose stored `size_usd` behaves like a USD face. Bybit inverse stores `positionValue x mark` (`positions.py:120`). Whether Bybit's `positionValue` is fixed at entry, which would make that path safe, was not verified against the Bybit V5 docs.

2. **Traced to source at the pin: OKX inverse swaps store coins in `size_usd`.** ccxt's OKX `parse_position` replaces `notionalUsd` with a coin amount for an inverse market. This was read in the pinned wheel, ccxt 4.5.89 (`ccxt/okx.py:6161-6162`; the local 4.5.64 has the same branch at `:5927-5928`):

   ```python
   if marketResolved['inverse'] is True:
       notionalString = Precise.string_div(Precise.string_mul(contractsAbs, contractSizeString), markPriceString)
   ```

   `fetch_positions` calls OKX's `fetch_positions()` with no `instType` (`positions.py:521-523`). That reads every instrument type, inverse swaps included, and OKX is in the poll cohort. For such a leg, `exposure_metrics` and `exposure_series` publish a coin count labelled USD, which allocators and the manager see. Turnover is computed from `coin / mark`, which equals `face / mark²`, a mark-squared artefact that anonymous viewers see.

The native-unit rule nulls only the P&L and volume keys, so it does not cover either part. The planned post-ship re-measure ("no value above a few units") would not catch a wrong fraction below 1. Whether any of today's four PROD strategies holds an inverse leg is unmeasured.
**Fix:** fixing only the producer is NOT enough. Converting OKX inverse `size_usd` to the USD face is exactly the input that produced the 0.1 in part 1.

- **(a) Turnover:** treat the USD face as the held quantity on an inverse leg. The numerator becomes `|Δ size_usd|` on that leg and stays `|Δqty| x mark` on a linear leg. This needs a per-leg linear/inverse marker, which the snapshot does not carry today (`size_base` or the exchange's market type would have to be stored or looked up). Until that exists, fail closed: if a strategy holds a leg whose unit cannot be shown to be linear USD, store no turnover series and raise a named flag.
- **(b) Exposure:** fix the producer root cause in `_normalize_ccxt_position`. For an inverse market, store the USD value (`abs(notional) * markPrice`, or `contracts * contractSize` when `contractSize` is a USD face value), and pin it with an OKX inverse fixture.
- **(c) Re-measure and tests:** add a PROD check to the post-ship step that compares `exposure_series` gross with the account's USD position value. Add a writer arm for a constant inverse holding whose mark moves. It must be RED at 0.1 on the current code.

## Info (LOW / INFO, listed briefly; not for the fixer per the repo's review rule)

### IN-01: The docstring says every read happens before the write; the positions read happens after it

**File:** `analytics-service/services/analytics_runner.py:1781`, `:1860-1863`
**Issue:** The `positions` paginated read (stage `_STAGE_SIDE_VOLUME`) runs after `reconstruct_positions` has rewritten `positions`. A truncation at that read therefore aborts after the write, and `_mark_truncated` still says "Nothing was published". LOW: `positions` is readable only by its owner.
**Fix:** reword the docstring to name the post-write read.

### IN-02: The call-site comment for `_write_panel_series` is stale

**File:** `analytics-service/services/analytics_runner.py:3156`
**Issue:** It says "A failure here is not caught: it propagates to the catch-all ... (plan 286-04 narrows it)". Since plan 04, a failed upsert is caught and stored as nothing; only a failed delete propagates.
**Fix:** state the current behaviour.

### IN-03: Impossible-state guard: a `PaginatedSelectTruncated` re-raise around an RPC

**File:** `analytics-service/services/analytics_runner.py:1987`
**Category:** necessity
**Issue:** `supabase.rpc(...).execute()` cannot raise `PaginatedSelectTruncated`; only `paginated_select` raises it (`services/db.py:552`). The `panel-upsert` arm of `test_a_pagination_truncation_in_any_writer_read_stays_fail_loud` injects an exception that cannot occur. This is provable from the repo, so the rubric would rate it Warning; it is listed here as LOW per the review brief.
**Fix:** drop the clause and that test arm, or keep it and comment that it is deliberate symmetry.

### IN-04: The writer and `reconstruct_positions` each read the fills separately

**File:** `analytics-service/services/analytics_runner.py:1830` and `services/position_reconstruction.py` (`_fetch_fills`)
**Issue:** A sync that commits fills between the two reads leaves `total_fills` and the volume keys disagreeing with the position counts in the same blob. This is a race, and the next compute corrects it.

### IN-05: The conftest default hides the real writer from about 30 runner suites

**File:** `analytics-service/tests/conftest.py:206-222`
**Issue:** Every other suite runs with the not-run writer, so the composite, NAVMTM and refresh-snapshot scenarios never exercise the real writer. Only `test_trade_panels_writer.py` does. This was a deliberate choice; it is recorded so the coverage boundary is known.

### IN-06: A failed panel upsert reuses `sibling_kinds_failed` / `sibling_kinds_error`

**File:** `analytics-service/services/analytics_runner.py` (`_STAGE_UPSERT`)
**Issue:** A reader of these flags cannot tell a failed panel batch from a failed cash-sibling batch. `position_metrics_error` does tell them apart, so this is INFO.

### IN-07: The TS flag type lacks the writer's new flag keys

**File:** `src/lib/types.ts` (`AnalyticsDataQualityFlags`)
**Issue:** `trade_pnl_unit_unverified` is not declared, and `fills_missing_is_maker_pct` was not checked. No reader needs them today.

### IN-08: The scale arm asserts wall-clock time

**File:** `analytics-service/tests/test_trade_panels_writer.py` (end of file)
**Issue:** `elapsed < 30.0` has about 15× headroom (1.19 s and 1.99 s measured). It is still a wall-clock assertion on a loaded CI runner. It is LOW risk, and it does catch a pathological regression.

---

_Reviewed: 2026-12-15T11:45:22Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 1: silent-failure-hunter findings (MEDIUM, routed to the fixer round)

Recorded by the phase agent from the silent-failure-hunter report (2026-12-15). Line numbers are as of `8320d53a9`; re-resolve by symbol.

- **SFH-M1 (data integrity, user-facing): a strategy that loses its `api_key_id` keeps its old panel series.** The keyless arm returns `_TRADE_PANELS_NOT_RUN` (`series_deletes=()`), so stale `exposure_series` / `turnover_series` rows survive beside NULL trade columns, and the factsheet (gated on `ingestSource === "api"`, which comes from `daily_returns`) can draw an old chart. Phase-agent decision: series rows are authoritative, so the keyless arm deletes both panel kinds and writes nothing else (no fills/snapshot reads, no `reconstruct_positions`). This supersedes the 286-03 pin that keyless seeded rows survive; update that arm.
- **SFH-M2 (data integrity): a malformed `cost` / non-finite `size_usd` aborts the panel as a mislabelled `FILLS_FETCH_FAILED`, and a NaN exposure aggregate can reach the `_mark_complete` payload.** Fix: parse fill cost with the try/except + `math.isfinite` idiom the downstream helpers use (coerce, count), and check every exposure aggregate is finite before it enters the payload; a non-finite aggregate becomes a `TRADE_PANELS_COMPUTE_FAILED` store-nothing result, never a failed flip. Add an arm for a non-finite value.
- **SFH-M3: programming errors in the writer log at WARNING only** (`_panels_stage_failed`), so Sentry (ERROR-level) never sees them. Fix: keep Q2 behaviour, log the transform stage and bug-shaped exceptions (`TypeError`, `KeyError`, `AttributeError`, `ValueError`, `ZeroDivisionError`) with `logger.exception` at ERROR.
- **SFH-M4: turnover days dropped for a missing mark leave no stored signal.** Fix: an anon-safe count flag (e.g. `turnover_days_dropped_no_mark: int`, declared on `DataQualityFlags`), counts only.
- **SFH-M5 (user-facing): the factsheet says "not computed" for a strategy whose writer failed on the last run.** Fix in TS: when `data_quality_flags.position_metrics_failed` is true, the Trades & positions say-why reads "Trade metrics could not be computed on the last run." and the exposure / turnover not-stored causes read "Net and gross exposure could not be computed on the last run." / "Turnover could not be computed on the last run." (DESIGN.md governs styling; same muted say-why style, not the amber read-error line). Pin each with an arm.
- **SFH-M6 (data integrity, user-facing): native-unit / unit-switched records still publish ratios built from the unverified P&L** (`risk_reward_ratio`, `weighted_risk_reward_ratio`, `sqn`, `profit_factor_long`, `profit_factor_short`, `avg_roi`, `best_trade_roi`, `worst_trade_roi`). Phase-agent decision (CONTEXT "uncomputable is null", fail closed): add every P&L-derived key in the allowlist to the null set when `pnl_unit_unverified`; counts and win rate stay.

LOW survivors (SFH-L1..L4) are recorded here only and are not fixed (repo rule).

## Phase-agent measurement for WR-02 (2026-12-15, PROD read via MCP, marker checked first)

Every stored `position_snapshots` symbol across the four keyed strategies is USDT-quoted (linear); no inverse or coin-margined leg exists on PROD today, so WR-02 is latent. Minimal fix (fail closed, no producer change): the writer classifies a leg as linear only when its symbol is quoted in a USD stablecoin (USDT / USDC, by the symbol forms the snapshots use); if any held leg is not provably linear, the writer stores no turnover series and no exposure series/aggregate for that compute and stamps a named anon-safe flag (e.g. `panel_inverse_leg_unsupported: true`). Converting inverse positions to USD in the producer is out of scope.

## Fixes applied (round 1)

Python findings only (`analytics-service/services/analytics_runner.py`, arms in `analytics-service/tests/test_trade_panels_writer.py`). SFH-M5 (TypeScript) is handled in a separate worktree. Every arm was written before its fix and run RED on the unfixed code; the one guard arm that already passed (a USDT/USDC leg still publishes) was shown RED against a byte-backed neutered copy of `_is_linear_usd_symbol` (`cp` backup, edit, RED, `cp` restore, `cmp` clean). LOW/INFO items were not touched.

| Finding | Commit | RED (before the fix) | GREEN (after) |
|---|---|---|---|
| SFH-M6 | `0cf617ef5` | 2 failed: `risk_reward_ratio must be present and null, got 1.1538461538461537` (native-unit and unit-switch) | 45 passed |
| SFH-M1 | `eb9e28f79` | 4 failed: keyless arms left both panel kinds in place | 45 passed; 31-file census 960 passed, 8 skipped |
| SFH-M3 | `3e8933066` | 7 failed: transform stages logged `WARNING`; `TypeError`/`KeyError`/`AttributeError`/`ValueError`/`ZeroDivisionError` in a read stage logged `WARNING` | 50 passed |
| SFH-M2 | `7b660ea42` | 2 failed: non-numeric cost gave `fills_fetch_failed: True`; a one-day NaN `size_usd` gave `exposure_metrics` with `nan` aggregates in the flip payload | 52 passed |
| WR-01 | `449529e8a` | 2 failed: hedge book turnover day 2 `0.0` (expected `0.333333` = 60,000 / 180,000); a closed short leg gave `2.0` (expected `0.5`) | 55 passed |
| SFH-M4 | `63aef7dba` | 1 failed: `KeyError: 'turnover_days_dropped_no_mark'` | 55 passed |
| WR-02 | `fd15c535f` | 5 failed: `exposure_metrics` published for `BTCUSD`, `BTCUSD:BTC`, `BTC-PERPETUAL`, `BTCUSDT-241227` and a mixed book; turnover on the constant inverse holding read `0.1` | 63 passed |

What each fix does:

- **SFH-M6:** the eight P&L-derived ratios (`risk_reward_ratio`, `weighted_risk_reward_ratio`, `sqn`, `profit_factor_long`, `profit_factor_short`, `avg_roi`, `best_trade_roi`, `worst_trade_roi`) join the dollar keys in the null set on a native-unit or unit-switched record. Counts and `win_rate` stay. The old arm that pinned `risk_reward_ratio` and `sqn` as kept was corrected.
- **SFH-M1:** a keyless strategy gets `_TRADE_PANELS_KEYLESS` (both panel kinds deleted, no read, no `reconstruct_positions`). `_TRADE_PANELS_NOT_RUN` is unchanged, so the conftest default for the ~30 other suites is untouched. The 286-03 pin that keyless seeded rows survive was superseded as decided.
- **SFH-M3:** a transform-stage failure, or a `TypeError`/`KeyError`/`AttributeError`/`ValueError`/`ZeroDivisionError` anywhere, logs through `logger.exception` at ERROR with its traceback. The stored result is the same store-nothing result as before. `_assert_stored_nothing` now expects ERROR for `TRADE_PANELS_COMPUTE_FAILED` and WARNING otherwise.
- **SFH-M2:** fill cost is parsed with try/except plus `math.isfinite`, coerced to 0 and counted in one warning. A non-finite exposure aggregate raises in the transform stage, so it becomes `TRADE_PANELS_COMPUTE_FAILED` store-nothing. Note: a multi-day book with a NaN size already stored nothing, but under the wrong code `SNAPSHOTS_LOAD_FAILED`, because `statistics.stdev` raises inside `compute_exposure_metrics`. That mislabel is outside this finding's fix and was left.
- **WR-01:** `_load_position_time_series` gains a keyword-only `by_leg` (default off, so the parity and golden pins are unchanged). The writer passes `by_leg=True`: grids are keyed `symbol|side`, so turnover and the peak-gross denominator count both legs of a hedge-mode symbol.
- **SFH-M4:** `_usd_grid_to_quantity_grid` returns the dropped-day count as a third value, stored as the int flag `turnover_days_dropped_no_mark` only when above zero, declared on `DataQualityFlags`.
- **WR-02:** if any held leg's symbol (after upper-casing and stripping non-alphanumerics) does not end in `USDT` or `USDC`, the writer stores no `exposure_metrics`, no `exposure_series`, no `turnover_series` and stamps `panel_inverse_leg_unsupported: true` (declared on `DataQualityFlags`, bool only). It is a refusal, not a failure: no `position_metrics_failed`, and the fill-derived `trade_metrics` and `volume_metrics` are still written. No producer change. Forms that refuse (fail closed): `BTCUSD`, `BTCUSD:BTC`, `BTC-PERPETUAL` (Deribit and the inverse forms), a dated linear future such as `BTCUSDT-241227`, and a non-Bybit USDC symbol the positions normalizer mangles to `BTCUSDCC`. The matcher was not widened.

Gates (run in `analytics-service/`, worktree `quantalyze-286`, branch `feat/286-writers`):

- `python3 -m pytest tests/test_trade_panels_writer.py tests/test_csv_analytics_runner.py tests/test_dark_path_deleted.py -q -p no:cacheprovider`: 187 passed, 0 failed, 0 skipped (baseline before the fixes: 167 passed).
- `python3 -m pytest $(grep -l run_csv_strategy_analytics tests/*.py) -q -p no:cacheprovider`: 31 files, 978 passed, 8 skipped (the 8 skips are pre-existing), 0 failed.
- `python3 -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (the CI gate's path set): `Success: no issues found in 152 source files`.

## Round 2

**Reviewed:** 2026-12-15T12:26:13Z, at head `b557a8962`
**Scope:** `git diff 8320d53a9..HEAD -- . ':!.planning'` (11 files). That is the Python fixes in `analytics-service/services/analytics_runner.py` and `tests/test_trade_panels_writer.py`, and the SFH-M5 TypeScript fix in `src/lib/factsheet/{types,panel-series,composite-read-path}.ts`, `src/app/factsheet/[id]/v2/{ExposureAndGreeksPanel,TradesAndPositionsPanel}.tsx` and their tests. Cross-read for this round: `services/positions.py` (the symbol forms the snapshots store), `services/position_reconstruction.py` (`compute_exposure_metrics`, the turnover helper), `services/exchange.py` (OKX/Bybit inverse fills), `src/lib/factsheet/fetch-and-build-payload.ts` (`resolvePanelSeries`, `buildUsdView`), `src/lib/factsheet/trade-stats.ts`, `src/app/factsheet/[id]/v2/page.tsx` (payload cache key), and `tests/test_positions.py`.
**Status:** clean. No MEDIUM or higher finding is open. All eight round-1 MEDIUMs are fixed, and each has an arm that fails on the unfixed code. The LOW and INFO items below are recorded here only, per the repo rule.

### Gates re-run this round

- `python3 -m pytest tests/test_trade_panels_writer.py -q -p no:cacheprovider` (in `analytics-service/`): **63 passed**.
- `npx vitest run` on the four touched TS test files (`ExposureAndGreeksPanel.test.tsx`, `TradesAndPositionsPanel.test.tsx`, `composite-read-path.test.ts`, `fetch-and-build-payload.panels.test.ts`): **4 files, 243 passed**.
- Not re-run: the 31-file runner census and mypy strict. Both are recorded green in "Fixes applied (round 1)". ruff was not run locally (not installed; CI has no ruff gate).

### Round-1 MEDIUMs: verification

| Finding | Fixed? | Arm that can fail, and how that was established |
|---|---|---|
| WR-01 hedge-mode turnover | Yes | `_load_position_time_series(..., by_leg=True)` keys both grids `symbol\|side`. The `nav_proxy` denominator is `max_t Σ\|size_usd\|` over legs, the same sum `compute_exposure_metrics` charts. `test_hedge_mode_both_legs_...` asserts day 2 = 0.333333 and the gross series 120,000 / 180,000. Under symbol keying the short leg overwrites the long leg and the result is 0.0. The closed-leg arm asserts 0.5. The default `by_leg=False` keeps every other caller byte-unchanged (the only other callers are `tests/test_analytics_runner.py`). Long→short flips in one-way mode give the same numerator either way (2 × mark), so `by_leg` does not move them. |
| WR-02 inverse leg | Yes, fail-closed (see R2-L1 for what it over-refuses) | The refusal arms (4 symbol forms plus a mixed book) assert `exposure_metrics is None`, both kinds deleted, no RPC, and the flag set. The guard arm (`BTCUSDT`, `BTCUSDC`, `ETHUSDT`) asserts the panels still publish. An always-True matcher fails the refusal arms, and an always-False matcher, or a missing `rsplit("\|")`, fails the guard arm. **The PROD forms are accepted:** I ran the real normalizer and the matcher together (scratch, not committed). OKX `ETH/USDT:USDT` → `ETHUSDT` → linear. Bybit `linear_usdt` → `BTCUSDT` → linear. Binance `BTC/USDT:USDT` → `BTCUSDT` → linear. OKX margin `BTC/USDT` → `BTCUSDT` → linear. No inverse form the normalizers emit is accepted: OKX/Binance `BTC/USD:BTC` → `BTCUSD:BTC`, Bybit inverse raw `BTCUSD`, and Deribit `BTC-PERPETUAL` are all refused. |
| SFH-M1 keyless keeps stale series | Yes | `_TRADE_PANELS_KEYLESS` names both kinds in `series_deletes`, and `_write_panel_series` issues the two deletes before `_mark_complete`. `_assert_writer_never_entered` now asserts the seeded legacy rows are gone, no `trades` / `position_snapshots` read happened, and no RPC was called. At `8320d53a9` the rows survived, so this is RED there. Only this writer writes the two kinds (grep over `services/` and `routers/`), so the delete cannot remove another writer's rows. The CONTEXT "Scope of records" line locks the three COLUMNS to NULL for CSV and composites. The keyless arm still writes them NULL, so the phase-agent decision does not contradict it. |
| SFH-M2 malformed cost / NaN aggregate | Yes | The cost is parsed with try/except plus `isfinite`, coerced and counted. The arm asserts `gross_volume_usd == 2,200` and no `fills_fetch_failed`. The non-finite aggregate check raises in the transform stage, and the NaN arm asserts store-nothing, `TRADE_PANELS_COMPUTE_FAILED` and `json.dumps(flags, allow_nan=False)`. A NaN or ±inf `size_usd` always makes `mean_gross` non-finite, so a non-finite series point cannot pass with finite aggregates. |
| SFH-M3 ERROR level | Yes | The parametrised arm asserts one ERROR record for each of the five bug-shaped classes, with `exc_info[1] is bug`. `_assert_stored_nothing` expects ERROR for `TRADE_PANELS_COMPUTE_FAILED` and WARNING otherwise, and both levels are asserted with a count of exactly one. See R2-L3 for the over-broad `ValueError`. |
| SFH-M4 dropped-mark days | Yes | `_usd_grid_to_quantity_grid` returns the count, and the writer stores the int only when it is above 0. The arm asserts `== 2`, `type is int`, the key declared on `DataQualityFlags`, and absence on a clean book. On a refused book the grid is `{}`, so the count is 0 and no key is stored. |
| SFH-M5 factsheet cause | Yes | Established from the diff, not by a run at the old commit: `git grep "could not be computed on the last run" 8320d53a9 -- src` and `git grep positionMetricsFailed 8320d53a9 -- src/lib/factsheet src/app/factsheet` both return nothing. The new exact-string asserts therefore cannot pass on the pre-fix source. The path was traced end to end. `singleKeyDataQuality` lifts only `=== true`, and its arm covers `"true"`, `1`, `null` and absent. `fetchAndBuildPayload` sets it on both the native payload (`:936`) and the USD view (`:1302`, the same `dqf`). A writer failure deletes both kinds, so `readPanelSeries` → `exposureBlock` / `turnoverBlock` give `absent` / `not_stored` (`isAbsentOrEmpty`), which is the one cause the new sentence replaces. The Trade mix figure is hidden when `tradeStats` is undefined (`showMix`), so no fills sentence contradicts the new line. |
| SFH-M6 P&L ratios | Yes | `_UNIT_UNVERIFIED_PNL_RATIO_KEYS` (8 keys) joins the null set. The arm first proves every key is a number on a USD record, then asserts each one is present and null on native-unit and unit-switch records, with counts and win rate unchanged. Every key is in `TRADE_METRICS_ALLOWLIST`, so the `& trade_metrics.keys()` intersection cannot skip one silently. `parseTradeStats` reads a null as a fact (`trade-stats.ts:76`), so the TS panel keeps its other figures. |

### Regressions looked for, and not found

- **The payload cache key (`factsheet-v2-payload-v35`, unchanged on this branch and on `origin/main`): no finding.** `positionMetricsFailed` is optional. A v35 entry without it renders the pre-fix sentence, which is the behaviour before this phase, and never an error. A row gains the flag only through a compute that moves `computed_at`, which is a key member, so no entry built before the deploy can hide a failure stamped after it. The only exposure is a row that already carried `position_metrics_failed` before the deploy, for at most the 1 h TTL. That is wording, not a wrong figure.
- **`by_leg` keying:** the price carry for a leg that leaves the book, the whole-day drop rule and the denominator all key on the same `symbol|side` string. `key.rsplit("|", 1)[0]` recovers the symbol for the WR-02 check. No symbol form in `positions.py` contains `|`.
- **The new flags are anon-safe:** `turnover_days_dropped_no_mark` is an int and `panel_inverse_leg_unsupported` is a bool. A failure result drops both, because `_trade_panels_failed` builds fresh flags. The new `ValueError` message names the strategy id in the log only, never in a stored flag.
- **`_usd_grid_to_quantity_grid` arity change:** the only other reference is a test patch (`tests/test_trade_panels_writer.py:1120`), and that suite is green.

### LOW / INFO (recorded only, not for a fixer per the repo rule)

#### R2-L1 (LOW): the WR-02 matcher refuses linear USDC legs that the producer stores, under a flag that says "inverse"

**File:** `analytics-service/services/analytics_runner.py` (`_LINEAR_USD_SYMBOL`, `_is_linear_usd_symbol`); producer `services/positions.py:409-410` (Bybit `linear_usdc` takes the raw venue id)
**Issue:** I ran the real normalizer output through the matcher. A Bybit USDC-settled perp is stored as its raw id, which the repo's own fixture spells `BTCPERP` (`tests/test_positions.py:1064`). Its dated USDC futures are spelled like `ETH-26DEC25`. Both are linear USD contracts, and both are refused (`BTCPERP → False`). The raw V5 parser does the same (`_parse_bybit_v5_positions(category="linear_usdc")` → `BTCPERP` → refused). OKX `BTC/USDC:USDC` is mangled to `BTCUSDCC` and refused. Round 1 recorded that case; the Bybit forms are not on its refusal list. The guard arm's `BTCUSDC` is the one USDC spelling that passes, and nothing shows it is what this path emits. A Bybit account holding a USDC perp would lose its exposure and turnover panels behind `panel_inverse_leg_unsupported`, a flag that names the wrong cause. This is LOW because the refusal fails closed (it stores nothing, never a wrong figure) and the phase agent measured every PROD snapshot symbol as USDT-quoted.
**Fix (if routed):** classify on the stored `exchange` plus the category the producer read, rather than on the suffix. Failing that, add `PERP$` for `exchange = 'bybit'` with a positions-producer fixture. Rename the flag, or document that it also covers "unit not provable".

#### R2-L2 (LOW): the keyless arm adds two unwrapped deletes to every CSV-upload compute

**File:** `analytics-service/services/analytics_runner.py` (`_TRADE_PANELS_KEYLESS`, `_write_panel_series`)
**Issue:** Before SFH-M1 a keyless compute made no series call. It now issues two `DELETE`s, and by the decided "deletes are never wrapped" rule a failed one propagates to the catch-all and fails the compute. A `source = 'csv'` upload never had a key, so this writer can never have written rows for it, and the deletes are no-ops whose failure still fails the run. No arm pins the keyless failed-delete path. The one failed-delete arm (`:1264`) uses a keyed strategy.
**Fix (if routed):** limit the keyless deletes to `not _is_csv_upload`, or pin the behaviour with an arm.

#### R2-L3 (LOW): `ValueError` in `_BUG_SHAPED_EXCEPTIONS` also catches dependency decode errors

**File:** `analytics-service/services/analytics_runner.py` (`_BUG_SHAPED_EXCEPTIONS`)
**Issue:** `json.JSONDecodeError` subclasses `ValueError`. A malformed PostgREST reply in a read stage therefore logs at ERROR and becomes a Sentry event. That is noise for an unreliable dependency, which SFH-M3 meant to keep at WARNING. The stored result is unchanged.

#### R2-L4 (LOW, pre-existing, not introduced by the fixes): a refused inverse book still writes fill-derived dollar keys

**File:** `analytics-service/services/analytics_runner.py` (WR-02 branch keeps `trade_metrics` / `volume_metrics`); `services/exchange.py:3601` (`amount = fill_sz_contracts  # inverse — skip normalization`)
**Issue:** The writer now knows the book holds a non-linear leg, yet it still writes `total_volume_usd`, `gross_volume_usd`, `expectancy` and the rest from `trades.cost`. OKX inverse fills are stored without contract normalization. I did not verify whether the OKX fetch requests inverse instruments at all. This is latent, since there is no inverse leg on PROD.
**Fix (if routed):** when `panel_inverse_leg_unsupported` is set, apply the `pnl_unit_unverified` null set as well.

#### R2-L5 (LOW): the refusal reads the loader's grid, which skips rows that `compute_exposure_metrics` still sums

**File:** `analytics-service/services/analytics_runner.py:616` and `:634` (loader skips `side == 'flat'` and an empty `symbol`); `services/position_reconstruction.py` (`compute_exposure_metrics` sums every row)
**Issue:** A non-linear leg stored with a flat side or an empty symbol never reaches `_is_linear_usd_symbol`, but it is still counted in the published exposure. Bybit inverse writes `str(info.get("symbol", ""))`. This is an edge case and has not been seen on PROD.

#### R2-I1 (INFO): the factsheet does not read `panel_inverse_leg_unsupported`

On a refused book the exposure panel says "no position-snapshot exposure series is stored for it" while snapshots exist. Only the flag was decided. No PROD strategy is affected today.

#### R2-I2 (INFO): orphaned JSDoc in `src/lib/factsheet/panel-series.ts`

The new constants were inserted between the "deleted panel's sentences … one per cause" JSDoc and `EXPOSURE_WHY`. That comment now sits above the new block, and `EXPOSURE_WHY` loses its doc.

#### R2-I3 (INFO): SFH-M1 takes effect only when something recomputes a keyless strategy

`derive_broker_dailies` gates on `api_key_id IS NOT NULL`, so no recurring compute runs after a key is hard-deleted (`strategies.api_key_id … ON DELETE SET NULL`). The stale series go only on the next CSV or manual compute. Keys are normally retained through `disconnected_at`, which keeps `api_key_id`, so the writer still runs for them, and hard deletes are rare.

#### R2-I4 (INFO): `_TRADE_PANELS_NOT_RUN` is no longer used on any production path

After SFH-M1 the runner never selects it. Only the conftest default for the ~30 other suites uses it, and its comment ("The writer did not run") describes that test default. `_write_panel_series`'s docstring sentence "A result that names no kind (the writer did not run) issues no call" now describes only that test path.

Round-1 IN-01..IN-08 remain as recorded (LOW / INFO, not fixed by rule). IN-02's stale call-site comment ("plan 286-04 narrows it") is still stale.

_Round 2 reviewed: 2026-12-15T12:26:13Z · Reviewer: Claude (gsd-code-reviewer) · Depth: deep_

## Round 2: silent-failure-hunter findings and phase-agent routing (2026-12-15)

- **SFH2-F1 (MEDIUM, user-facing): the WR-02 refusal is invisible.** It logs nothing, no reader consumes `panel_inverse_leg_unsupported`, and the factsheet says the series is simply not stored/computed. Routed to fixer round 2. Fix: (a) one `logger.warning` in the refusal branch naming the strategy id; (b) lift the flag into the factsheet payload the same way SFH-M5 lifts `position_metrics_failed` (an optional `dataQuality` boolean, set only on strict `=== true`); (c) when set, the exposure and turnover `not_stored` say-why lines read "Net and gross exposure isn't computed for this strategy: it holds contracts whose US-dollar value can't be verified." and "Turnover isn't computed for this strategy: it holds contracts whose US-dollar value can't be verified." (neutral wording, because the refusal also catches linear USDC perps and dated futures, R2-L1). Arms RED first.
- **Phase-agent revision of the SFH-M1 decision (prompted by SFH2-F3 / R2-L2):** the keyless delete now runs only for a keyless strategy that is neither a CSV upload nor a composite (`_is_csv_upload` / `_was_composite` or the runner's equivalents), i.e. the deleted-key broker strategy that can actually hold stale rows. CSV and composite computes go back to making no panel call, so a transient DELETE failure can no longer fail them. Pin both sides with arms.
- SFH2-F2 and SFH2-F4 are LOW/INFO: recorded only.

## Fixes applied (round 2)

SFH2-F1 (a, b, c) and the SFH-M1 decision revision. Every new arm was written before its fix and run RED on the unfixed code; the arms that already passed (strict-coercion `it.each` cases, the control cases, "write-failed sentence wins", "no refusal warning on a publishing book", "deleted-key broker strategy still retries on a failed delete") were shown RED against a byte-backed neutered copy (`cp` backup, edit, RED, `cp` restore, `cmp` clean). LOW/INFO items were not touched. The payload cache key is unchanged (the new `dataQuality.panelInverseLegUnsupported` is optional).

| Finding | Commit | RED (before the fix) | GREEN (after) |
|---|---|---|---|
| SFH2-F1 (b, c) | `e25918a77` | 3 failed: `dataQuality.panelInverseLegUnsupported` undefined on a refused row (`fetch-and-build-payload.panels.test.ts`); `singleKeyDataQuality` dropped the flag (`composite-read-path.test.ts`); the exposure say-why read "...isn't available for this strategy: no position-snapshot exposure series is stored for it." (`ExposureAndGreeksPanel.test.tsx`). The "write-failed wins" arm was shown RED with the two ternary branches swapped | 4 files, 254 passed |
| SFH2-F1 (a) + SFH-M1 revision | `dc05b7e48` | 5 failed: no refusal warning (1); a CSV upload and a former composite still deleted both panel kinds (2); a transient panel DELETE failure failed a CSV upload and a composite (2). Guard arms shown RED when neutered: the warning made unconditional, and the keyless arm swapped to `_TRADE_PANELS_NOT_RUN` | 192 passed |

What each fix does:

- **SFH2-F1 (a):** the refusal branch in `_compute_trade_panels` logs one `logger.warning` naming the strategy id and `panel_inverse_leg_unsupported`.
- **SFH2-F1 (b):** `singleKeyDataQuality` lifts `panel_inverse_leg_unsupported` as `dataQuality.panelInverseLegUnsupported`, strict `=== true`, present only when true (mirrors `positionMetricsFailed`); declared optional on `FactsheetCommon.dataQuality`.
- **SFH2-F1 (c):** `EXPOSURE_UNVERIFIABLE_VALUE_WHY` / `TURNOVER_UNVERIFIABLE_VALUE_WHY` in `panel-series.ts`, read by `ExposureAndGreeksPanel.tsx` for the `not_stored` cause only (CSV, too-few-points and legacy-rows keep theirs). Precedence: write-failed wins, then refused, then the stock sentence. The apostrophes are U+2019, the file's convention for every say-why sentence (the sentences in this review are ASCII).
- **SFH-M1 revision:** in `run_csv_strategy_analytics` the keyless branch is `_TRADE_PANELS_NOT_RUN` when `_is_csv_upload or _was_composite`, else `_TRADE_PANELS_KEYLESS`. Only a deleted-key broker strategy deletes both panel kinds. Arms pin both sides, including a failing DELETE that no longer fails a CSV upload or a composite and still fails (retries) a deleted-key broker strategy.

Gates (worktree `quantalyze-286`, branch `feat/286-writers`):

- `python3 -m pytest tests/test_trade_panels_writer.py tests/test_csv_analytics_runner.py tests/test_dark_path_deleted.py -q -p no:cacheprovider`: 192 passed, 0 failed (187 before this round).
- 31-file census (`grep -l run_csv_strategy_analytics tests/*.py`): 983 passed, 8 skipped (pre-existing), 0 failed.
- mypy strict (the CI path set): `Success: no issues found in 152 source files`.
- `npm run typecheck`: clean. eslint on the touched TS files: 0 errors, 1 pre-existing warning (`isRankableAnalyticsRow` unused in `composite-read-path.ts`). vitest (`--testTimeout=60000`) on `composite-read-path.test.ts`, `fetch-and-build-payload.panels.test.ts`, `ExposureAndGreeksPanel.test.tsx`, `TradesAndPositionsPanel.test.tsx`: 254 passed.

## Round 3

**Reviewed:** 2026-12-15T14:45:00Z, at head `da552f9d6`
**Scope:** `git diff 0bff94410..HEAD -- . ':!.planning'` (9 files: commits `e25918a77` TS and `dc05b7e48` Python). That is `analytics-service/services/analytics_runner.py`, `tests/test_trade_panels_writer.py`, `src/lib/factsheet/{types,panel-series,composite-read-path}.ts`, `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx` and their tests. Cross-read for this round:
- the runner's classifier derivations (`_is_broker_sourced` / `_is_csv_upload` at the strategies probe, `_was_composite` at the flag rebuild)
- `_write_panel_series` and `_merge_into_top_level_flags`
- the composite writers in `services/job_worker.py` (both `merged_flags["composite"] = True` sites, and the stitch persist's `api_key_id NULL` note)
- the derive prestamp `_prestamp_dq_flags`
- `set_wizard_composite_members` and `strategies_source_check` in `supabase/schema/baseline.sql`
- `src/app/api/strategies/composite/set-members/route.ts`
- `fetch-and-build-payload.ts` (`singleKeyDataQuality` at both payload sites, `readSingleKeyBasisOpts`'s re-spread, and the `resolvePanelSeries` gate)
- `missingCause` in `ExposureAndGreeksPanel.tsx`

**Status:** clean. No MEDIUM or higher finding is open. The LOW and INFO items below are recorded here only, per the repo rule. Frontmatter counts are cumulative over all three rounds, the same convention round 2 used (17 + 4 this round = 21).

### Gates re-run this round

- `python3 -m pytest tests/test_trade_panels_writer.py tests/test_csv_analytics_runner.py tests/test_dark_path_deleted.py -q -p no:cacheprovider` (in `analytics-service/`): **192 passed**.
- `npx vitest run` on the three TS test files this round touched (`composite-read-path.test.ts`, `fetch-and-build-payload.panels.test.ts`, `ExposureAndGreeksPanel.test.tsx`, `--testTimeout=60000`): **3 files, 220 passed**. The fixer's 254 includes `TradesAndPositionsPanel.test.tsx`, which this round did not touch and I did not re-run.
- mypy strict on the CI path set: `Success: no issues found in 152 source files`.
- `npx tsc --noEmit -p .`: clean, no output.
- Not re-run: the 31-file runner census and eslint. Both are recorded green in "Fixes applied (round 2)".

### SFH2-F1: verified

| Part | Holds? | How it was checked |
|---|---|---|
| (a) the refusal logs | Yes | `_compute_trade_panels` refusal branch: one `logger.warning` naming the strategy id and `panel_inverse_leg_unsupported`, then the flag, then the empty exposure. It logs at WARNING, not ERROR, which is right for a refusal that is not a failure. The positive arm counts exactly one matching WARNING record, and the control arm asserts none on a publishing book. |
| (b) the flag reaches the factsheet | Yes | `singleKeyDataQuality` lifts it only on `=== true`, and its `it.each` arm covers `"true"`, `1`, `null`, `false` and absent. It is built at both payload sites (`fetch-and-build-payload.ts` native `:936` and USD view `:1302`). `readSingleKeyBasisOpts` re-spreads `singleKeyDataQuality(dqf)` under `addedQuality`, so the `...singleKeyOpts` spread that follows cannot drop it. The flag is a bool, so it is anon-safe, and no viewer strip rebuilds `dataQuality`. **It cannot be stale on a completed row.** The runner rebuilds `data_quality_flags` wholesale, nothing carries this key from `existing_flags`, and it is set only from the current run's `_panels.flags` (merged after `_write_panel_series`). A writer failure returns `_trade_panels_failed`'s fresh flags, which drop it. |
| (c) the two sentences | Yes | They replace only `block.cause === "not_stored"`. The arms keep `csv` (`censusPayloadC`), `too_few_points` and `legacy_rows` on a refused payload. On a refused API strategy the cause really is `not_stored`: `resolvePanelSeries` runs for `!isComposite && ingestSource === "api"`, and the writer deleted both kinds, so `isAbsentOrEmpty` gives `not_stored`. Precedence is write-failed, then refused, then stock, and the "both flags" arm pins it. The writer cannot store both flags today (see above), so that arm pins a precedence, not a reachable state. The U+2019 apostrophes match the file's other say-why sentences. |
| Cache key | No finding | `panelInverseLegUnsupported` is optional, and the flag only appears through a compute that moves `computed_at`, so this is the same reasoning as round 2 for `positionMetricsFailed`. |

### SFH-M1 revision: verified

- **The ternary parses as intended.** `X if _is_broker_sourced else _TRADE_PANELS_NOT_RUN if (_is_csv_upload or _was_composite) else _TRADE_PANELS_KEYLESS`: Python's conditional expression is right-associative.
- **`_was_composite` is always bound at that point.** It is assigned unconditionally at indent 12 in the same `try` body (`bool(existing_flags.get("composite"))`), above the panel call, so the call cannot raise `NameError`.
- **`_TRADE_PANELS_NOT_RUN` makes no series call.** It has empty `series_upserts` and `series_deletes`, so `_write_panel_series` issues nothing.
- **A failed delete on the broker arm still propagates.** The `_TRADE_PANELS_KEYLESS` deletes are unwrapped, and `test_a_deleted_key_broker_strategy_still_retries_on_a_failed_panel_delete` raises `CsvComputationFailed`. The parametrised arm shows that a CSV upload and a composite complete under the same failing DELETE hook.

**Misclassification, traced both ways:**

- **A CSV upload read as broker.** `_is_broker_sourced` is `api_key_id` truthy, and `_is_csv_upload` requires `not _is_broker_sourced`. A CSV row is classified as broker only if it actually holds a key, and then the writer runs correctly. No path attaches a key to an existing `source = 'csv'` row. The three `UPDATE strategies` sites in `baseline.sql` (`:7149`, `:7449`, `:11408`) set no `api_key_id`. The two `SET api_key_id` hits (`:12133`, `:12153`) are on `strategy_fills_reread_bounds`. Migration `20260506211806` had no `csv` rows to backfill.
- **A deleted-key broker strategy read as a CSV upload.** That needs `source = 'csv'` on a row that once held a key, and by the point above no such path exists.
- **A deleted-key broker strategy read as a composite.** That needs `composite: true` on a row that once held a key. Composites carry `api_key_id NULL` by construction (`job_worker.py`, stitch persist), and `set_wizard_composite_members` refuses `api_key_id IS NOT NULL`. The one residual route is R3-L2: it is not product-reachable and is invisible on the factsheet.
- **A composite or keyless non-CSV row read as deleted-key broker.** This is reachable (R3-L1). It costs two no-op deletes and never a stale chart.

### LOW / INFO (recorded only, not for a fixer per the repo rule)

#### R3-L1 (LOW): "a composite makes no panel call" holds only for the first re-derive

**File:** `analytics-service/services/analytics_runner.py` (`_was_composite = bool(existing_flags.get("composite"))`, and the panel ternary below it)
**Issue:** `_was_composite` reads a marker on the prior analytics row. The same run rebuilds `data_quality_flags` without it, because `composite` is not in any carry. The runner's own DEBT-07 comment calls the marker unreliable for this reason.

- The first `run_csv_strategy_analytics` on a former composite takes `_TRADE_PANELS_NOT_RUN`. The second takes `_TRADE_PANELS_KEYLESS` and issues two DELETEs, and a failed one fails that compute.
- The same applies to any keyless row whose `source` is `legacy`, `admin_import` or `allocator_connected` and that never held a key.
- Both composite arms seed `existing_flags={"composite": True}`, so only the first run is pinned.

It is LOW: the deletes are no-ops (such a row never held panel rows), so the cost is the R2-L2 failure mode, narrowed but not closed. `compute_analytics_from_csv` for such a row is enqueued only by `csv-finalize` or by hand, so it is rare.
**Fix (if routed):** key the decision on a fact that does not decay, for example "holds any `exposure_series` / `turnover_series` row" (a one-row read, deleting only when one exists), rather than on the prior row's `composite` marker.

#### R3-L2 (LOW): a keyed draft whose key was deleted can be made a composite and keep its panel rows

**File:** `supabase/schema/baseline.sql` (`set_wizard_composite_members`: the guard is `status = 'draft'` and `api_key_id IS NOT NULL`); `analytics-service/services/analytics_runner.py` (the panel ternary)
**Issue:** a single-key wizard draft that ran the writer and then lost its key (ON DELETE SET NULL) passes the RPC's single-key guard if the RPC is called with that strategy id. The stitch then stamps `composite: true`, and any later run of the runner takes `_TRADE_PANELS_NOT_RUN`, so the old panel rows stay.

It is LOW because:
- The composite wizard mints its own draft through `composite/add-key`, so this needs a hand-made call.
- The rows are never drawn: `fetch-and-build-payload.ts:1142` reads panel series only for `!isComposite && ingestSource === "api"`.

**Fix (if routed):** the same fix as R3-L1 closes it.

#### R3-I1 (INFO): the derive prestamp clears the refusal flag until the compute completes

**File:** `analytics-service/services/job_worker.py` (`_prestamp_dq_flags` and the `_prestamp_payload` it upserts)
**Issue:** the prestamp replaces `data_quality_flags` wholesale, keeping only an allowlisted carry. So `panel_inverse_leg_unsupported`, and `position_metrics_failed` the same way, are absent between the prestamp and the compute's flip. If that compute then fails, they stay absent.

A factsheet built in that window shows the stock "not computed" sentence. This is wording only, not a wrong figure, and it is the existing class for every writer-set flag.

#### R3-I2 (INFO): round-2 items this round changed

- **R2-L2** is narrowed by the SFH-M1 revision. What is left is R3-L1.
- **R2-I1** is fixed by SFH2-F1 (b, c).
- **R2-I4** is resolved: `_TRADE_PANELS_NOT_RUN` is on the production path again, so `_write_panel_series`'s sentence "A result that names no kind (the writer did not run) issues no call" is accurate again.
- **IN-02** is still stale. The call-site comment above `_write_panel_series(...)` in the runner still says "A failure here is not caught ... (plan 286-04 narrows it)".

Round-1 IN-01..IN-08 and round-2 R2-L1, R2-L3, R2-L4, R2-L5, R2-I2 and R2-I3 remain as recorded.

_Round 3 reviewed: 2026-12-15T14:45:00Z · Reviewer: Claude (gsd-code-reviewer) · Depth: deep_
