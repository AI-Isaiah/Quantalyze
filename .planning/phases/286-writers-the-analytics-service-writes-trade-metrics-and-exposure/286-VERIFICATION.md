---
phase: 286-writers-the-analytics-service-writes-trade-metrics-and-exposure
verified: 2026-12-15T15:20:00Z
status: passed
score: 16/16 must-haves verified
verified_at_sha: 0e5e4962c6e6331ed6ed66153380787e6d51c7a7
drift_subjects:
  - analytics-service/services/analytics_runner.py
  - analytics-service/tests/test_trade_panels_writer.py
  - analytics-service/tests/conftest.py
  - analytics-service/tests/test_job_worker_sync_funding.py
  - src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx
  - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx
  - src/lib/factsheet/panel-series.ts
  - src/lib/factsheet/types.ts
  - src/lib/factsheet/fetch-and-build-payload.ts
  - src/lib/factsheet/composite-read-path.ts
  - src/lib/factsheet/viewer-aum.ts
behavior_unverified: 0
overrides_applied: 0
re_verification: null
human_verification:
  - test: "Ship gate: confirm the 285.1 PR-B migration (20261211120000_anon_dollar_columns_revoke) is applied on PROD before the PR is opened for merge (marker query first)"
    expected: "The revoke is in PROD's ledger and anon has lost column SELECT on trade_metrics, volume_metrics, exposure_metrics and strategies.aum. The repo half holds (the migration is in this branch's base, main 18f88223c)."
    why_human: "PROD state cannot be read from the worktree; restoring the writers before the revoke would expose live dollar figures to anonymous viewers (CONTEXT ship gate)."
  - test: "Post-ship backfill: recompute the strategies with fills (4 on 2026-12-14) through the product's own recompute path, after the deploy and after main CI is green"
    expected: "Each strategy's strategy_analytics row carries trade_metrics, volume_metrics and exposure_metrics with computation_status exactly 'complete'."
    why_human: "Needs the deployed analytics service and PROD writes; cannot run before merge."
  - test: "Post-ship PROD re-measure (marker query first)"
    expected: "Rows carrying trade_metrics (was 0 of 42); fresh exposure_series and turnover_series rows on {date, value}; the six legacy {date, turnover} rows gone; every turnover value a fraction (nothing above a few units; this is the check on RESEARCH A1); no strategy shows position_metrics_failed that it did not show before; profit_factor and payoff_ratio cells stay dashes (known limit, not a partial failure)."
    why_human: "Requires PROD reads after deploy."
  - test: "Post-ship factsheet look at one backfilled strategy in the signed-in manager/allocator view"
    expected: "Trades & positions and Exposure & benchmark greeks panels show live figures, the turnover subtitle and caption name peak gross exposure, and the approximation note shows while the chart is drawn; an anonymous view carries no dollar figure."
    why_human: "Visual and per-viewer behaviour on live data."
  - test: "Post-ship bookkeeping on main: update the 283-UI-SPEC copy rows (turnover subtitle, caption, the two retired approximation sentences); check the CHANGELOG entry names the numerator repair and the store-nothing arm; check the ship branch changes nothing under .planning"
    expected: "Copy rows match the shipped strings; CHANGELOG cross-checked against the commit list. The branch currently carries a .planning/ROADMAP.md and phase-dir diff, so the -pr filter must run before the PR."
    why_human: "Planning-file edits belong on main after ship; the branch-planning guard is a ship-time check."
audit_acknowledged:
  milestone: v1.24
  at: 2026-12-19
  status: human_needed
---

# Phase 286: WRITERS Verification Report

**Phase Goal:** The analytics service writes `strategy_analytics.trade_metrics` and the `exposure_series` and `turnover_series` kinds of `strategy_analytics_series` again on every successful compute, so the factsheet's revived Trades & positions and Exposure & benchmark greeks panels carry live figures instead of their reason lines.
**Verified:** 2026-12-15T15:20:00Z at `0e5e4962c`
**Status:** human_needed (every in-repo truth verified; the only open items are the post-ship PROD steps the brief names)
**Re-verification:** No, initial verification

The ROADMAP entry lists a goal and plans but no numbered Success Criteria and `Requirements: TBD`. Must-haves are the plans' `must_haves` (consolidated, the PROOF-01 and census bullets folded into the truths they guard) plus the CONTEXT rulings Q1 and Q2 and the plan-time decisions.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | A keyed API strategy's single `_mark_complete` payload carries `trade_metrics`, `volume_metrics`, `exposure_metrics`; status stays exact `complete` | VERIFIED | `analytics_runner.py` `_mark_complete` payload keys `trade_metrics/volume_metrics/exposure_metrics` read from `_panels` at call time; `_panels` is rebound by `_write_panel_series` before `db_execute(_mark_complete)`. `test_tracer_an_eligible_strategy_writes_the_three_columns_and_both_series` green. `_panels` never touches `_warned` / `csv_status`. |
| 2 | Series are written after the cash series and before the flip, so `computed_at` moves together | VERIFIED | Code order at the call site: `_persist_cash_series`, then `_write_panel_series`, then `_mark_complete`. Pinned by `test_order_the_panel_series_land_after_the_cash_series_and_before_the_flip` (green). |
| 3 | Turnover `value` is a fraction: |Δ base qty| x mark / peak gross exposure (Q1 numerator repair) | VERIFIED | Independent run of `_usd_grid_to_quantity_grid` + `compute_turnover_series_with_flags` on a 10 ETH @3,000 exit from a 90,000 book gave `0.333333`; a constant 1-coin holding whose mark doubled gave `0.0`. Arms `test_turnover_units_...`, `test_exit_...`, `test_missing_mark_...`, hedge-mode arms green. |
| 4 | Stored trade metrics hold only the 31 allowlisted keys, equal to the TS `FROZEN_TRADE_METRICS_KEYS`; no per-trade P&L | VERIFIED | `TRADE_METRICS_ALLOWLIST` + `_project_trade_metrics`; `test_allowlist_python_set_equals_the_frozen_typescript_list` and `..._stored_blob_holds_only_allowlisted_keys` green. |
| 5 | No fills: NULL trade/volume (never a zero-count blob); no snapshots: NULL exposure and both kinds deleted (clears the six legacy `{date, turnover}` rows) | VERIFIED | `series_deletes` carries every kind without points; arms `test_no_fills_...`, `test_no_snapshots_...`, `test_keyed_empty_...` green. |
| 6 | Shared key: nothing stored, both kinds deleted, `reconstruct_positions` never called; the probe runs first and fails closed | VERIFIED | `_compute_trade_panels` probe (`.limit(2)`, non-list raises, `KEY_SHARING_PROBE_FAILED`), `_shared_key_panels_result`, and the post-exposure recheck before `reconstruct_positions`. Arms `test_shared_key_...`, `test_exposure_reported_shared_key_...`, probe-raises and probe-non-list green. |
| 7 | Native-unit and unit-switched records null the eight dollar keys, the P&L ratios (SFH-M6) and bucket notionals, stamp `trade_pnl_unit_unverified` | VERIFIED | `_UNIT_UNVERIFIED_DOLLAR_KEYS`, `_UNIT_UNVERIFIED_PNL_RATIO_KEYS`, nulling block in the transform stage; arms `test_native_unit_...`, `test_unit_switched_...`, `test_an_unverified_unit_also_nulls_every_ratio...`, `test_a_malformed_unit_switch_...` green. |
| 8 | Nothing dollar-valued reaches `metrics_json` or `data_quality_flags`; flags are booleans, counts, dates, fractions | VERIFIED | `test_no_dollar_figure_reaches_an_anon_readable_column` green; round 1-3 review traced every flag source. Writer output never enters `metrics_json` (payload carries the derive's, unchanged). |
| 9 | Q2 "store nothing": any writer failure (not truncation, not delete) NULLs all three columns, deletes both kinds, names a fixed stage code in `position_metrics_failed/error`, logs once, and the compute still completes | VERIFIED | `_trade_panels_failed`, `_panels_stage_failed`, single stage-tracked handler. 9 stage arms plus upsert arm in `test_a_failed_writer_stage_stores_nothing_names_its_stage_and_still_completes` green; `SIBLING_BATCH_UPSERT_FAILED` conversion arm green; NaN aggregate and malformed cost arms green. |
| 10 | A failed delete of a panel series propagates (job retries); a `PaginatedSelectTruncated` from any writer read stays fail-loud | VERIFIED | `_write_panel_series` deletes are unwrapped; `except PaginatedSelectTruncated: raise` precedes the broad handler and the upsert handler. Arms `test_a_failed_delete_...` (both kinds), `test_a_pagination_truncation_in_any_writer_read_stays_fail_loud` (7 reads) green. |
| 11 | Scale: 7,000 fills / 3,000 snapshots read in full through 1000-row pages | VERIFIED | `test_scale_7000_fills_and_3000_snapshots_...` green; the writer's reads all use `paginated_select` with `(timestamp,id)` / `(opened_at,id)` total order. |
| 12 | Scope: keyless CSV upload and composite make no panel call; a deleted-key broker strategy deletes both kinds (SFH-M1 revision, supersedes plan 03's "existing series untouched" for that one class); composites in `job_worker.py` untouched | VERIFIED | Ternary at the call site; `git diff` of `job_worker.py`, `test_dark_path_deleted.py`, `_scan_helpers.py` against merge base is empty. Arms for CSV, former composite, deleted-key broker (incl. failing DELETE hook) green. Deviation from the plan text is a recorded review decision consistent with CONTEXT "series rows are authoritative". |
| 13 | WR-01 / WR-02 (review MEDIUMs): hedge-mode books key the grid by leg; a leg not provably linear USD refuses exposure and turnover with `panel_inverse_leg_unsupported` and a log | VERIFIED | `by_leg=True` loader mode, `_is_linear_usd_symbol` check; arms `test_hedge_mode_...`, `test_a_leg_not_provably_linear_...`, `test_a_refusal_logs_...`, `test_one_non_linear_leg_...`, `test_a_usd_stablecoin_quoted_leg_...` green. Round 3 review: clean, no open MEDIUM. |
| 14 | Factsheet copy names peak gross exposure (Q1): subtitle, caption, one drawn-chart note, legacy-rows sentence; `turnoverApproximation` removed end to end; payload cache key not bumped | VERIFIED | `ExposureAndGreeksPanel.tsx` lines 224/365/369 and `panel-series.ts:155` carry the exact strings; `grep -rn turnoverApproximation src` returns nothing. vitest `src/lib/factsheet` + `src/app/factsheet/[id]/v2`: 219 files passed. |
| 15 | The factsheet says a writer failure / refusal in its own words (SFH-M5, SFH2-F1): `positionMetricsFailed` and `panelInverseLegUnsupported` lifted only on `=== true`, refusal sentences replace only the `not_stored` cause | VERIFIED | `composite-read-path.ts` / `fetch-and-build-payload.ts` / panel tests green (review round 3 traced both payload sites). |
| 16 | Gates hold: no new failure in the 31-file runner census; `test_dark_path_deleted.py` unedited and green; mypy strict clean; no retired token returned | VERIFIED | See Behavioral Spot-Checks. Added diff has 0 `TBD` / `FIXME` / `XXX` markers. |

**Score:** 16/16 truths verified; 0 present-but-behavior-unverified. No coincidental-reliance flagged (each behaviour truth has a test that exercises the transition and a PROOF-01 RED record in the SUMMARYs).

### Deferred Items

None. Items the phase deliberately leaves are recorded as known limits, not gaps (below).

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `analytics-service/services/analytics_runner.py` | `TradePanelsResult`, `_compute_trade_panels`, `_write_panel_series`, `_usd_grid_to_quantity_grid`, failure stages, wiring into `run_csv_strategy_analytics` | VERIFIED | 609 added lines; substantive, wired at one call site each, data flows from real reads (`trades`, `position_snapshots`, `positions`) to the payload and the RPC. |
| `analytics-service/tests/test_trade_panels_writer.py` | FakeDb-backed arms per record class | VERIFIED | 1,450 lines, 43 arms; all green. |
| `analytics-service/tests/conftest.py` | autouse not-run default for other suites | VERIFIED | Present; census of 31 files green. |
| `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx`, `src/lib/factsheet/panel-series.ts`, `types.ts` | Reworded copy, field removed | VERIFIED | Strings and removal confirmed by grep. |
| `analytics-service/tests/test_job_worker_sync_funding.py` | Docstring names the Phase 286 caller | VERIFIED | Docstring-only change. |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `analytics_runner._compute_trade_panels` | `position_reconstruction` | function-local import of `reconstruct_positions`, `compute_exposure_metrics`, `compute_turnover_series_with_flags` | WIRED | Called in order probe, exposure, reconstruct, turnover. |
| `_write_panel_series` | `upsert_strategy_analytics_series_batch` RPC | `supabase.rpc(...)` before `_mark_complete` | WIRED | Sibling-kind CSV path unchanged. |
| `run_csv_strategy_analytics` | `_mark_complete` payload | `_panels = await db_execute(_write_panel_series(...))` then flag merge | WIRED | Rebind precedes the call; closure reads the rebound value. |
| writer tests | `src/lib/metrics-parity-helper.ts` | parses `FROZEN_TRADE_METRICS_KEYS` | WIRED | Parity arm green. |
| writer failure flag | admin Position Metrics Failed count | `position_metrics_failed` in `data_quality_flags` | WIRED | Set by `_trade_panels_failed`. |

### Data-Flow Trace (Level 4)

| Artifact | Data variable | Source | Real data | Status |
|----------|---------------|--------|-----------|--------|
| `_mark_complete` payload | `_panels.trade_metrics` / `volume_metrics` / `exposure_metrics` | paginated `trades` fills, `positions`, `position_snapshots` via loader and `compute_exposure_metrics` | Yes (FakeDb arms assert values computed from seeded rows) | FLOWING |
| `strategy_analytics_series` rows | `turnover_series` / `exposure_series` points | quantity grid over snapshots and marks | Yes (hand-computed 0.333333 and 0.0 reproduced independently) | FLOWING |
| Factsheet panels | stored kinds read server-side by `panel-series.ts` | `strategy_analytics_series` | Reader unchanged except copy; writer now supplies the rows | FLOWING after backfill (post-ship) |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Writer arms plus census | `cd analytics-service && python3 -m pytest <31 run_csv_strategy_analytics files> tests/test_computing_started_at_stamp.py tests/test_metrics_parity.py tests/test_paginate_277_07.py tests/test_job_worker_sync_funding.py tests/test_analytics_runner.py tests/test_dark_path_deleted.py -q -p no:cacheprovider` | `1052 passed, 8 skipped` (the 8 skips are the pre-existing ones recorded in SUMMARY 01 and 03) | PASS |
| Targeted subset | `tests/test_trade_panels_writer.py tests/test_csv_analytics_runner.py tests/test_dark_path_deleted.py ...` | `381 passed` | PASS |
| mypy strict | `python3 -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `Success: no issues found in 152 source files` | PASS |
| Factsheet vitest | `npx vitest run src/lib/factsheet "src/app/factsheet/[id]/v2" --testTimeout=60000` | `219 files passed; Tests 4180 passed, 2 failed`. The 2 failures are the `compute.conventions.test.ts` snapshot mismatches (fixtures B and C), the local-environment baseline named in the brief, not counted. | PASS |
| Turnover numerator, independent | `_usd_grid_to_quantity_grid` then `compute_turnover_series_with_flags` on a hand-built book | exit of 10 ETH @3,000 from a 90,000 book: `0.333333`; constant 1 coin, mark doubles: `0.0` | PASS |
| Dark-path and job_worker untouched | `git diff --quiet 18f88223c..HEAD -- tests/test_dark_path_deleted.py tests/_scan_helpers.py services/job_worker.py` | exit 0 | PASS |
| Debt markers in added lines | `git diff -U0 ... | grep -E 'TBD|FIXME|XXX'` | none | PASS |

I did not re-run the full 25-minute serial suite; SUMMARY 04 records it (`20 failed` identical to the plan-start baseline, all in files this phase does not touch) and the touched surface above is green. I did not neuter source to re-prove RED; PROOF-01 records are in SUMMARY 01 to 04 (each names the edit, the failing arm and `cmp restore: identical`), and the arms pass GREEN here.

### Probe Execution

SKIPPED: no probe is declared by any plan of this phase.

### Requirements Coverage

ROADMAP lists `Requirements: TBD`; the plans' `requirements:` hold the research handles W-1..W-8 (planner ruling). All eight map to truths 1-15 above. No orphaned requirement.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| `analytics_runner.py` | call site of `_write_panel_series` | stale comment "A failure here is not caught ... (plan 286-04 narrows it)" | Info (IN-02, recorded in REVIEW, LOW rule) | Comment only |
| `analytics_runner.py` | `_was_composite` ternary | R3-L1: a re-derived former composite takes the keyless delete path on its second run; deletes are no-ops, cost is a possible transient-failure retry | Info (LOW, recorded in REVIEW) | Never a stale or wrong figure |

No blocker. Review rounds 1-3 closed every MEDIUM (WR-01, WR-02, SFH-M1..M6, SFH2-F1); round 3 status `clean`.

### Known Limits (recorded in SUMMARY 04, accepted, not gaps)

1. `profit_factor` / `payoff_ratio` have no producer: those two cells stay dashes after the backfill.
2. The refresh-snapshot restore does not cover the three columns or two kinds: a protected refresh that fails after the panel upsert leaves fresh series beside restored scalars (needs a migration).
3. A `_mark_complete` failure after the panel upsert leaves fresh series under an older `computed_at` until the retry.
4. A failure after `reconstruct_positions` leaves rebuilt owner-only `positions` rows behind.
5. A full exit to flat is seen at the next day with positions; a day with no held symbol mark is left out of turnover (`turnover_days_dropped_no_mark` counts it); an exiting symbol is priced at its last stored mark.
6. Native-unit and unit-switched records store dollar and P&L keys null with `trade_pnl_unit_unverified` (no flag when there are no fills).
7. The quantity grid assumes `size_usd` is USD notional on the four PROD venues (RESEARCH A1): the post-ship re-measure checks it.
8. Multi-key composites keep NULL columns (CONTEXT Deferred).
9. The strategy grid's health score now reads the stored `win_rate` for an eligible strategy.
10. `TRADE_MIX_HAS_MAKER_TAKER` on Railway is unknown: two or four trade-mix buckets; the parser reads both.

### Human Verification Required

See the frontmatter `human_verification` list: ship-gate PROD confirmation of the 285.1 PR-B apply, the PROD backfill, the PROD re-measure, one live factsheet look, and the post-ship bookkeeping on main. None could run before merge; none is a gap.

### Post-ship readings (2026-12-19, records PR)

Superseded on 2026-12-20 by the closing readings below; this table is kept as lineage. Status stayed `human_needed` at the time. Items 1 and 5 are discharged; items 2, 3 and 4 wait on the Railway deploy of the merge, which has not happened.

| # | Item | Reading | State |
|---|------|---------|-------|
| 1 | Ship gate: 285.1 PR-B applied on PROD before merge | Measured by the main session on 2026-12-19 over the Supabase MCP, marker query first (it named PRODUCTION). `supabase_migrations.schema_migrations` holds version `20261211120000` (count 1). `has_column_privilege('anon', …, 'SELECT')` is false for `strategies.aum` and for `strategy_analytics.trade_metrics`, `volume_metrics` and `exposure_metrics`. PR #1536 was opened after this. | DONE |
| 2 | Post-ship backfill | Not run. The ship PR #1536 squash-merged as `78b05e4ba` (v0.133.161.0). Main CI run `50407694015` on that SHA is green after one `lighthouse-mobile` failed-job rerun (performance `minScore`, the known flake): 28 check runs success, 2 skipped (`version-gate`, `plan-anchor-verify`), Vercel status success. **Railway did not deploy it.** At 2026-12-18 ~23:40Z the analytics `/health` returned `git_sha` `6c1329242` (v0.133.160.4), and neither Railway service has any deployment record (SUCCESS, SKIPPED or WAITING) newer than 2026-12-14 22:22Z, so the merge was never picked up. Redeploying production is the founder's step. The backfill itself is a PROD write, and PROD writes need the founder's go (memory rule 2026-11-06). | OPEN, blocked on deploy |
| 3 | Post-ship PROD re-measure | Pre-deploy baseline read through the MCP, marker query first, 2026-12-18 ~23:20Z: 42 analytics rows, 0 with `trade_metrics`, 0 with `exposure_metrics`; `exposure_series` 3 rows and `turnover_series` 3 rows, newest `computed_at` 2026-06-01 (the legacy rows). The four strategies with fills are all keyed and were last computed on 2026-12-18 between 00:23Z and 00:27Z (three `complete`, one `complete_with_warnings`), so a daily recompute would act as the backfill once the new code is live. | OPEN, blocked on deploy |
| 4 | Factsheet look on a backfilled strategy | Needs item 2. | OPEN, blocked on deploy |
| 5 | Post-ship bookkeeping on main | `283-UI-SPEC.md` updated in this records PR: turnover subtitle, caption, the one fixed approximation sentence that replaces the two retired flag-keyed ones, and the legacy-rows sentence, each checked against `ExposureAndGreeksPanel.tsx` and `panel-series.ts` at `origin/main`. The v0.133.161.0 CHANGELOG entry names the numerator repair ("The retained turnover math was price-scaled") and the store-nothing arm (founder ruling Q2). PR #1536 changes 0 paths under `.planning`. | DONE |

### Closing readings (2026-12-20, phase close)

**Status: passed.** Items 2, 3 and 4 are discharged. Every PROD read went through the Supabase MCP, one query per call, with the marker query first (it named PRODUCTION). Counts only: no strategy id, name or dollar figure is recorded here, because this repository is public.

**Deploy.** The analytics `/health` answered `git_sha` `3bb652a2c` (v0.133.161.8) on 2026-12-20. That commit contains the ship merge `78b05e4ba`. Railway had served the writer code since 2026-12-19.

| # | Item | Reading | State |
|---|------|---------|-------|
| 2 | Post-ship backfill | No hand write was needed. The daily recompute of 2026-12-20 recomputed all four strategies with fills between 00:23Z and 00:27Z on the deployed code, and that run was the backfill. Three ended `complete`. One ended `complete_with_warnings`, the status it already had on 2026-12-18 before the deploy; its warnings are NAV guards (`dust_nav_guard`, `negative_nav_guard`, `tiny_base_guard`, `pnl_dominated_guard`, `twr_chain_broken`) and none is a writer flag. | DONE |
| 3 | PROD re-measure | 42 analytics rows. 4 carry `trade_metrics`, `volume_metrics` and `exposure_metrics`, against 0 of 42 at the 2026-12-18 baseline. That is every strategy with fills, 4 of 4. Each stored `trade_metrics` holds exactly 31 keys, the allowlist. `exposure_series` and `turnover_series` hold one row per strategy for those four, all computed on 2026-12-20. The three legacy rows from 2026-06-01, which carried `{date, turnover}` points, are gone. Turnover points are `{date, value}` fractions, between 0.0 and a maximum of 1.552 across all four, so the RESEARCH A1 check on `size_usd` holds. Exposure points are `{date, gross, net}`, the shape `panel-series.ts` reads, and every point has numeric `gross` and `net`. (The expectation said `{date, value}` for both kinds; that was imprecise for exposure.) Each series has one point per `position_snapshots` day, from the first snapshot day to the last snapshot day dated before the compute. The one later snapshot day was written at 01:25Z, after the 00:23Z compute. `position_metrics_failed`: 0 rows. `panel_inverse_leg_unsupported`: 0 rows. Three of the four stamp `trade_pnl_unit_unverified`, all unit-switched BTC records, and on those three every guarded dollar key and P&L ratio is null (0 non-null of 16). The USD record carries 15 of the 16 as numbers; its volume blob stores 4 keys, so one of the five guarded volume names is absent, not null. Shared-key probe: the four strategies sit on 4 distinct `api_key_id` rows, and no other strategy holds any of those keys, so storing was correct. Anon column privileges: `has_column_privilege('anon', …, 'SELECT')` is still false for `strategies.aum` and the three `strategy_analytics` blobs. | DONE |
| 4 | Factsheet look | The signed-in owner view of the USD record was read in the founder's Chrome, read-only, with no credential typed. Trades & positions shows live trade statistics, dollar figures and the trade mix. Exposure & benchmark greeks draws the net and gross exposure chart in USD notional and the turnover chart. The turnover subtitle reads "Daily turnover as a percent of peak gross exposure.", the drawn-chart note reads "Approximate: turnover is measured against peak gross exposure, not against the account balance.", and the caption reads "… of peak gross exposure." Trade profit factor and payoff ratio show dashes, which is known limit 1: those keys have no producer and are absent from the stored blob, not null. Anonymous view, fetched without cookies: the unpublished USD record answers 404. The two published records answer 200 and carry `panelSeries.exposure.state = "gated"`, the turnover fractions and no `$` figure in the visible text. Their `dollars` block is null, but they are unit-unverified records, so that null alone proves nothing about the anon gate. The gate evidence is the `gated` exposure state and the column privileges in item 3. | DONE |

### Gaps Summary

No gaps. The writer exists, is wired on the one live compute path, writes in the specified order, honours both founder rulings (Q1 denominator and wording, Q2 store-nothing), fails closed on shared keys, unit-unverified records and non-linear legs, and is proven by arms that pass at HEAD. Post-ship measurement on PROD closed on 2026-12-20 (closing readings above).

---

_Verified: 2026-12-15T15:20:00Z_
_Verifier: Claude (gsd-verifier)_
