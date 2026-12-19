---
phase: 286-writers-the-analytics-service-writes-trade-metrics-and-exposure
plan: 01
subsystem: analytics-service
tags: [analytics_runner, trade_metrics, exposure_series, turnover_series, strategy_analytics_series, pytest, mypy]

requires:
  - phase: 283
    provides: "the Trades & positions and Exposure & benchmark greeks panels that read these columns and kinds"
  - phase: 285.1
    provides: "anon column revoke on the three dollar columns (PR-B, on main); this phase's PR is not opened before it is applied on PROD"
provides:
  - "run_csv_strategy_analytics writes trade_metrics, volume_metrics, exposure_metrics in the one _mark_complete payload for a keyed strategy"
  - "exposure_series and turnover_series ({date, value} fraction of peak gross exposure) written before the flip, authoritative on every computed run"
  - "tests/test_trade_panels_writer.py: FakeDb harness plus the eligible, turnover-unit, allowlist, empty-input, authority and order arms"
affects: [286-02, 286-03, 286-04]

actuals:
  tokens: 10550
  tasks: 2
  commits: 2

plan_head_before: 255c6935931c4ade9fa8c002c71d18dfd31fda72
plan_head_after: 48b21ccf952af9f9305b1541be53ff5ec13791d5

tech-stack:
  added: []
  patterns:
    - "writer side output computed where the success-path flags are final, series upserted before the flip, columns in the flip payload"
    - "USD grid converted to base-quantity grid at the writer so the turnover helper and loader stay unchanged"

key-files:
  created:
    - analytics-service/tests/test_trade_panels_writer.py
  modified:
    - analytics-service/services/analytics_runner.py
    - analytics-service/tests/conftest.py

key-decisions:
  - "Helper pair lives in analytics_runner.py, not a new module (a module under services/ is dark-path scanned)"
  - "A day on which any held symbol has no positive finite mark is dropped from the turnover grid whole (planner rule)"
  - "A symbol leaving the book is priced at its mark on the previous kept day, so an exit counts as its last USD size (planner rule)"
  - "Failure handling is fail-loud in this plan; 286-03 adds the shared-key probe and native-unit rule, 286-04 narrows to store-nothing"

requirements-completed: [W-1, W-2, W-4, W-7]

duration: long (two sessions, network outage between)
completed: 2026-12-15
status: complete
---

# Phase 286 Plan 01: Writers tracer and success path Summary

**A keyed strategy's CSV analytics run now writes trade/volume/exposure columns in the flip payload and the exposure/turnover series before it, with turnover repaired to a true fraction of peak gross exposure.**

## Accomplishments

- `TradePanelsResult`, `_TRADE_PANELS_NOT_RUN`, `_PANEL_SERIES_KINDS`, `TRADE_METRICS_ALLOWLIST` (31 keys, equal to the TS `FROZEN_TRADE_METRICS_KEYS`, pinned by parsing the TS file), `_project_trade_metrics`, `_usd_grid_to_quantity_grid`, `_compute_trade_panels`, `_write_panel_series` and `import os` (the `TRADE_MIX_HAS_MAKER_TAKER` gate) added to `analytics_runner.py`; wired into `run_csv_strategy_analytics` (compute after the `headline_since` lift, series write between `_persist_cash_series` and `_mark_complete`, three literal payload values, flags merged without touching `_warned`).
- Keyless strategies make no extra DB call and keep writing NULL. A keyed strategy with no fills and no snapshots stores NULL in all three columns, the keyless flag dict exactly, deletes both kinds, and completes with the exact string `complete`.
- Turnover fix inside the Q1 ruling: the unrepaired chain stored price-scaled values (60000.0 for a constant holding whose mark doubles); the quantity-grid repair stores 0.0, and the tracer's hand-computed 0.6.
- `tests/conftest.py` autouse `_trade_panels_writer_defaults_to_not_run` (signature-agnostic) for the 30 existing runner test files; the writer's own file re-binds the real function.

## Planner rules recorded (they decide published figures)

1. A date on which any held symbol lacks a positive finite mark is dropped from the turnover grid as a whole (dropping only that symbol reads the holding closed then reopened and invents turnover). The helper then flags the span in `turnover_gap_dates`.
2. A symbol that leaves the book has no snapshot row or mark that day; it is priced at its mark on the previous kept day, so its exit counts as `|previous quantity| x last mark` (its last stored USD size). Known limit: a day with no held positions at all has no key in the loader's grid, so a full exit to flat is only seen at the next day with positions.

## Fail-loud interim state

Nothing in the writer is caught: a non-truncation exception reaches the runner's catch-all (computation `failed`), and `PaginatedSelectTruncated` keeps its typed arm. A shared `api_key_id` is not probed here (compute_exposure_metrics still refuses its own aggregates, but the loader grid and fills are not scoped by that probe). Plan 286-03 adds the unshared-key probe and native-unit nulling; plan 286-04 narrows failures to the Q2 store-nothing arm. The phase ships as a whole behind the 285.1 PR-B gate, so this interim state does not ship alone.

## Deviations from Plan

None in the code. Observations:

- **Step 3 prediction not borne out:** RESEARCH predicted keyed MagicMock tables would break the existing runner tests. They did not (a MagicMock result has length 0, so the writer saw empty fills and snapshots). The stub was still added as the plan directs, for insulation and so the series deletes never run against bare mocks.
- **Task 2 arms were GREEN at the Task 1 commit** (13 passed): Task 1's implementation already carried the whole-date drop, the exit rule, the allowlist and the empty-input rules, as the plan's Task 1 action specified. Their bite is shown by T2-A to T2-G below.
- The census command `grep -l run_csv_strategy_analytics tests/*.py` now also selects `tests/test_trade_panels_writer.py` (it names the runner). For the HEAD comparison the 30 pre-existing files were run via `census_files.txt` (excluding the new file); the full command is also recorded.
- `tests/test_computing_started_at_stamp.py` and `tests/test_computation_error_provenance_census.py` stayed green: the payload remains a dict literal.

## Census

- Step 0, HEAD (`255c69359`, before any edit), 30 files: `915 passed, 8 skipped, 531 warnings in 687.08s (0:11:27)` (slow because two copies ran concurrently; no failure).
- Step 3, writer wired and NO stub (conftest fixture removed from a byte backup, restored with `cp` and `cmp`), 30 files: `915 passed, 8 skipped, 531 warnings in 243.29s (0:04:03)`. Failing tests: 0, failing files: none.
- Post-stub, Task 1 commit, full `grep -l` command (31 files incl. the new one): `928 passed, 8 skipped, 531 warnings in 144.53s (0:02:24)`.
- Final, 30 pre-existing files: `915 passed, 8 skipped, 531 warnings in 58.51s`.
- Third file group: `1 failed, 421 passed, 1 skipped, 17 warnings` (the one failure is the known local `tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin`, same as HEAD).
- Task 1 group: `77 passed, 4 warnings in 22.72s`; Task 2 group: `175 passed in 13.00s`; plan-verification group: `197 passed, 4 warnings in 20.15s`.
- mypy strict: `Success: no issues found in 152 source files` (twice).
- Dark-path invariant: `git diff --quiet "$(git merge-base HEAD origin/main)" -- tests/test_dark_path_deleted.py tests/_scan_helpers.py` exits 0; the dark-path file is green and unedited.
- Acceptance greps: `async def _compute_trade_panels` 1, `def _write_panel_series` 1, `^import os` 1, non-comment `"trade_metrics": None` 0, conftest fixture name 1, `TRADE_METRICS_ALLOWLIST` 3, `FROZEN_TRADE_METRICS_KEYS` in the test file 2, `TRADE_MIX_HAS_MAKER_TAKER` 1.

## PROOF-01 records

Method: `cp` the file to a scratch backup, apply the named edit, run, `cp` the backup back, `cmp backup file` (rc 0, no output), rerun GREEN. Driver: `python3 neuter.py <name>` (scratchpad `p286-01/neuter.py`); all runs from `analytics-service/` with `python3 -m pytest <test ids> -q -p no:cacheprovider --tb=line`. HEAD RED (before the writer existed): the tracer arm `AssertionError: trade_metrics rode the payload as NULL: the writer did not run` and the order arm `AssertionError: no panel-series RPC fired at all: [('upsert', 'computing'), ('rpc', 'upsert_strategy_analytics_series_batch', ('cash_settlement',)), ('upsert', 'complete')]`.

**T1-A (order).** Edit: the `_write_panel_series` call moved after `await db_execute(_mark_complete)`. Test: `test_order_the_panel_series_land_after_the_cash_series_and_before_the_flip`.
- RED: `AssertionError: cash series, then the panel series, then the strategy_analytics flip; got cash=2 panel=4 flip=3 in [('upsert', 'computing'), ('rpc', 'reconstruct_positions_atomic', None), ('rpc', 'upsert_strategy_analytics_series_batch', ('cash_settlement',)), ('upsert', 'complete'), ('rpc', 'upsert_strategy_analytics_series_batch', ('exposure_series', 'turnover_series'))]` (`1 failed in 38.89s`)
- restore: `cmp rc=0 output=''`. GREEN: `1 passed in 34.19s`.

**T1-B (writer wired).** Edit: the eligible branch uses `_TRADE_PANELS_NOT_RUN`. Test: `test_tracer_an_eligible_strategy_writes_the_three_columns_and_both_series`.
- RED: `AssertionError: trade_metrics rode the payload as NULL: the writer did not run` (`1 failed in 36.73s`)
- restore: `cmp rc=0 output=''`. GREEN: `1 passed in 28.19s`.

**T2-A (numerator).** Edit: `compute_turnover_series_with_flags(positions_usd, prices, nav)` (the loader's USD grid straight in). Tests: `test_turnover_units_...` and the tracer.
- RED: `AssertionError: assert [{'date': '20...ue': 60000.0}] == [{'date': '20...'value': 0.0}]` (turnover_units) and `AssertionError: assert [{'date': '20...ue': 40000.0}] == [{'date': '20...'value': 0.6}]` (tracer); `2 failed in 13.57s`
- restore: `cmp rc=0 output=''`. GREEN: `2 passed in 11.14s`.

**T2-B (missing mark).** Edit: the whole-date drop disabled; only the unmarked symbol is left out of the day. Test: `test_missing_mark_drops_the_whole_day_and_invents_no_turnover`.
- RED: `AssertionError: assert [{'date': '20...'value': 1.0}] == [{'date': '20...'value': 0.0}]` (`1 failed in 11.03s`)
- restore: `cmp rc=0 output=''`. GREEN: `1 passed in 11.42s`.

**T2-C (allowlist).** Edit: `_project_trade_metrics` returns `dict(merged)`. Test: `test_allowlist_the_stored_blob_holds_only_allowlisted_keys`.
- RED: `AssertionError: assert {'avg_duratio...ume_pct', ...} <= frozenset({'a...me_pct', ...})` (`1 failed in 12.30s`)
- restore: `cmp rc=0 output=''`. GREEN: `1 passed in 11.80s`.

**T2-D (no fills).** Edit: a zero-count blob (`{"total_positions": 0, "total_fills": 0}`) instead of None, and `{}` for volume. Test: `test_no_fills_stores_null_trade_and_volume_but_keeps_the_exposure_panel`.
- RED: `AssertionError: assert {'total_fills': 0, 'total_positions': 0} is None` (`1 failed in 12.38s`)
- restore: `cmp rc=0 output=''`. GREEN: `1 passed in 12.08s`.

**T2-E (authority).** Edit: `for kind in result.series_deletes:` becomes `for kind in ():`. Test: `test_no_snapshots_stores_null_exposure_and_deletes_a_legacy_turnover_row`.
- RED: `AssertionError: the legacy {date, turnover} row must be gone` (`1 failed in 11.09s`)
- restore: `cmp rc=0 output=''`. GREEN: `1 passed in 12.66s`.

**T2-F (exit priced).** Edit: the previous-day exit pricing disabled (`if False and previous_kept is not None:`). Test: `test_exit_a_symbol_leaving_the_book_counts_at_its_last_stored_mark`.
- RED: `AssertionError: assert [{'date': '20...'value': 0.0}] == [{'date': '20...e': 0.333333}]` (`1 failed in 12.16s`)
- restore: `cmp rc=0 output=''`. GREEN: `1 passed in 11.15s`.

**T2-G (informational flags lifted).** Edit: `flags[key] = True` instead of the info log for `exposure_metrics_no_snapshots`. Test: `test_keyed_empty_stores_null_and_the_keyless_flags_and_deletes_both_kinds`.
- RED: `AssertionError: assert {'csv_source'...pshots': True} == {'csv_source'...: 'geometric'}` (`1 failed in 11.25s`)
- restore: `cmp rc=0 output=''`. GREEN: `1 passed in 11.10s`.

## Known Stubs

None.

## Threat Flags

None. New surface is the service-role series write and three column values, all in the plan's threat model (T-286-01 to T-286-05); nothing is written to `metrics_json`, and `data_quality_flags` carries booleans, counts, dates and fractions only.

## Commits

- `39fbbebe5` feat(286-01): the CSV analytics runner writes the trade, volume and exposure panels for a keyed strategy (Task 1)
- `48b21ccf9` test(286-01): pin turnover as a fraction, the allowlist, and empty inputs storing NULL or deleting (Task 2)

## Self-Check: PASSED

Files present: analytics_runner.py, conftest.py, test_trade_panels_writer.py; both commits are ancestors of HEAD; STATE.md and ROADMAP.md untouched.
