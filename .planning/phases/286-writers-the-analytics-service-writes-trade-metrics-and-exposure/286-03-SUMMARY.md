---
phase: 286-writers-the-analytics-service-writes-trade-metrics-and-exposure
plan: 03
subsystem: analytics-service
tags: [analytics_runner, shared-api-key, native-unit, data_quality_flags, pytest, mypy]

requires:
  - phase: 286
    plan: 01
    provides: "_compute_trade_panels, TradePanelsResult, the panel-series write and the FakeDb harness"
provides:
  - "a fail-closed unshared-key probe as the first statement of _compute_trade_panels, and the shared-key result (NULL columns, both panel kinds deleted, two declared skip flags)"
  - "compute_exposure_metrics' own shared verdict routed to the same arm before reconstruct_positions"
  - "native-unit and unit-switched records write eight trade_metrics keys, every trade_mix notional and the four volume_metrics dollar keys as null, stamped trade_pnl_unit_unverified"
affects: [286-04]

actuals:
  tokens: 14000
  tasks: 2
  commits: 2

plan_head_before: 59ce85192aaf4389aafb8b86f9d4604ab2bdacfb
plan_head_after: 6985047ce353ec0cb2f4edb6f339cf44b88daf51

key-files:
  created: []
  modified:
    - analytics-service/services/analytics_runner.py
    - analytics-service/tests/test_trade_panels_writer.py

key-decisions:
  - "The probe's non-list payload raises a plain RuntimeError that names the strategy and the payload type; nothing catches it here, so it reaches the runner's catch-all (computation failed) until plan 286-04 maps it to its named code."
  - "The shared result is built by a function (_shared_key_panels_result), not a module constant, so no caller can mutate a shared value."
  - "trade_mix total_notional is nulled with the eight keys because it is a sum of the same unverified trades.cost; its count is kept (the TS reader parses counts only)."
  - "The pnl_unit_unverified stamp sits inside the fills branch, so a native-unit record with no fills (trade_metrics NULL) carries no flag."

requirements-completed: [W-4, W-5]

status: complete
completed: 2026-12-15
---

# Phase 286 Plan 03: Shared key and unit refusals Summary

**The plan-01 writer now refuses the two record classes CONTEXT names: a strategy sharing its api key publishes nothing and has no positions rewritten, and a native-unit or unit-switched record writes its dollar figures as null with one named flag.**

## Accomplishments

- `_compute_trade_panels(strategy_id, supabase, *, api_key_id, pnl_unit_unverified)`. Its first statement is the probe: `strategies` filtered on the key, `.limit(2)`, read through `db_read_with_retry`, a non-list payload raises. Two rows mean shared and the function returns `_shared_key_panels_result()` before any read of `trades` or `position_snapshots`.
- After `compute_exposure_metrics` and before `reconstruct_positions` (the order was already exposure-first), a shared verdict in its flags returns the same result. So a key that gained a second holder between the probe and that read also stores nothing and rewrites no positions.
- The shared result: three columns None, no upserts, `series_deletes == ("exposure_series", "turnover_series")`, flags `exposure_metrics_skipped_shared_api_key` and `exposure_series_skipped_shared_api_key` True (both already declared). `computation_status` stays exactly "complete".
- Keyless rows (CSV upload, deleted key, former composite) were already kept out by the runner's `_is_broker_sourced` guard; three arms now pin it with a spy over `_compute_trade_panels`.
- `DataQualityFlags.trade_pnl_unit_unverified: bool` (an annotation, in neither guard-key set), `_UNIT_UNVERIFIED_DOLLAR_KEYS` (eight keys), and the nulling rule inside the fills branch: those keys in `trade_metrics`, each `trade_mix` bucket's `total_notional` (count kept), the matching keys of `volume_metrics`, and the flag. Passed from the runner as `_native_unit is not None or _unit_switch is not None`.
- `job_worker.py` untouched (`git diff --quiet $(merge-base) -- services/job_worker.py` exits 0); the dark-path gate is green and unedited.

## Why the trade_mix notional is nulled with the eight keys

`total_notional` per bucket is the sum of `abs(trades.cost)` over the bucket's fills, the same quantity as `total_volume_usd` and `gross_volume_usd`. On a native-unit record `trades.cost` has no verified unit, so leaving the bucket notionals while nulling the volume keys would publish the same unverified figure under another name. The TS `parseTradeMix` reads counts only, so nothing the reader draws is lost.

## Fail-loud interim state (still true)

The probe's failure (read raises, or non-list) propagates: nothing here catches it, and the run's catch-all marks the computation failed. It is never read as "assume unshared". Plan 286-04 turns it into the Q2 store-nothing arm with a named code.

## Deviations from Plan

None in the code. Observations:

- **mypy:** `_strategy_row["api_key_id"]` does not type-check (the row is a JSON-typed `.single()` result), so the runner reads `_strategy_row.get("api_key_id")` into `_key_raw` behind the existing `isinstance(_strategy_row, dict)` idiom and passes `str(_key_raw) if _key_raw else ""` (only reachable when `_is_broker_sourced`, so the key is truthy).
- **Harness:** `_db()` in the test file gained `other_strategies`, `members`, `existing_flags` and `positions` parameters and a default `strategy_keys` table (the keyless CSV arm's membership read); no existing arm changed.
- **RED of the keyless arms:** as the plan expected, the three keyless arms and the USD and public-column arms were already GREEN at the plan-01 state (the guard and the writer's flag hygiene were there). Their bite is the Q-C and Q-F records below. RED at the plan-01 state: the shared arm and the exposure-reported shared arm (`AssertionError: assert {'avg_duration_days': 1.0, 'avg_losing_trade': 0.0, 'avg_roi': 0.2, 'avg_winning_trade': 200.0, ...} is None` at `tests/test_trade_panels_writer.py:568`, `2 failed, 16 passed`), and the native and switch arms (`AssertionError: expectancy must be present and null, got 200.0`, `2 failed, 21 passed`).

## Readings

- Task 1 group (`test_trade_panels_writer.py`, `test_csv_analytics_runner.py`, `test_dark_path_deleted.py`): `142 passed, 1 warning in 15.97s`.
- Task 2 group (`test_trade_panels_writer.py`, `test_okx_unit_switch_readers.py`, `test_nav_marks_runner.py`, `test_dark_path_deleted.py`): `48 passed, 7 warnings in 18.26s`; with `test_csv_analytics_runner.py`: `165 passed, 8 warnings`.
- Census, `grep -l run_csv_strategy_analytics tests/*.py` (31 files): `938 passed, 8 skipped, 531 warnings in 72.48s`; 0 failed. The 8 skips are the pre-existing ones recorded by plan 286-01 (`915 passed, 8 skipped` over the 30 pre-existing files); nothing in this plan adds a skip.
- mypy strict (the running-service surface): `Success: no issues found in 152 source files` (after each task).
- Acceptance greps: `\.limit(2)` 1, `api_key_id=` 1 (the call site), `exposure_series_skipped_shared_api_key` in the test file 3, `trade_pnl_unit_unverified` in the runner 3, `_UNIT_UNVERIFIED_DOLLAR_KEYS` 3, `pnl_unit_unverified=` 1. `git diff --quiet "$(git merge-base HEAD origin/main)" -- analytics-service/services/job_worker.py` exits 0.
- No Docker and no PROD access used. pytest ran serial from `analytics-service/`.

## PROOF-01 records

Method: `cp` the file to a scratch backup (`scratchpad/p286-03/runner.bak`), apply the named single-string edit with `python3 neuter.py <name>`, run the arm with `python3 -m pytest <test id> -q -p no:cacheprovider --tb=line` from `analytics-service/`, `cp` the backup back, `cmp` (the driver prints `cmp restore: identical`), then the group is rerun GREEN (Task 1: `142 passed`; Task 2: `48 passed`). All six runs restored identical.

**Q-A (probe).** Edit: `if len(holders) > 1:` became `if False and len(holders) > 1:` (every key read as unshared). Test: `test_shared_key_writes_nothing_deletes_both_kinds_and_rewrites_no_positions`.
- RED: `AssertionError: {'csv_daily_returns', 'position_snapshots', 'strategies', 'strategy_analytics', 'trades'}` at `tests/test_trade_panels_writer.py:599` (the arm's read-order assertion: fills and snapshots were read before the shared verdict; the outcome assertions passed only because the exposure-reported check caught the key later) (`1 failed in 16.60s`)
- restore: `cmp restore: identical`. GREEN: `142 passed`.

**Q-B (exposure verdict).** Edit: the exposure shared-flag check prefixed with `False and`. Test: `test_exposure_reported_shared_key_takes_the_shared_arm`.
- RED: `AssertionError: assert {'avg_duration_days': 1.0, 'avg_losing_trade': 0.0, 'avg_roi': 0.2, 'avg_winning_trade': 200.0, ...} is None` (`1 failed in 13.62s`)
- restore: `cmp restore: identical`. GREEN: `142 passed`.

**Q-C (keyless guard).** Edit: `if _is_broker_sourced else _TRADE_PANELS_NOT_RUN` became `if True else _TRADE_PANELS_NOT_RUN` (the writer is called for keyless rows with an empty key). Test: `test_keyless_csv_upload_never_enters_the_writer`.
- RED: `AssertionError: Expected mock to not have been awaited. Awaited 1 times.` (`1 failed in 12.54s`)
- restore: `cmp restore: identical`. GREEN: `142 passed`.

**Q-D (native rule).** Edit: `pnl_unit_unverified=_native_unit is not None or _unit_switch is not None` became `pnl_unit_unverified=False`. Test: `test_native_unit_record_writes_its_dollar_keys_null_and_says_so`.
- RED: `AssertionError: expectancy must be present and null, got 200.0` (`1 failed in 11.34s`)
- restore: `cmp restore: identical`. GREEN: `48 passed`.

**Q-E (switch included).** Edit: the same expression became `pnl_unit_unverified=_native_unit is not None`. Test: `test_unit_switched_record_writes_its_dollar_keys_null_and_says_so`.
- RED: `AssertionError: expectancy must be present and null, got 200.0` (`1 failed in 10.83s`)
- restore: `cmp restore: identical`. GREEN: `48 passed`.

**Q-F (public columns).** Edit: `flags.update(volume_aggregator)` added after `volume_metrics = dict(volume_aggregator)` (the volume aggregator merged into the result flags). Test: `test_no_dollar_figure_reaches_an_anon_readable_column`.
- RED: `AssertionError: the dollar figure 222223.32 reached data_quality_flags: 222223.32` (`1 failed in 11.26s`)
- restore: `cmp restore: identical`. GREEN: `48 passed`.

## Known Stubs

None.

## Threat Flags

None. All new surface is the plan's own register (T-286-08 to T-286-11): a read-only `strategies` probe by api key, and null or boolean values in already-existing columns.

## Commits

- `2bb817902` feat(286-03): a shared key writes nothing and rewrites no positions; keyless rows stay out of the writer (Task 1)
- `6985047ce` feat(286-03): a native-unit or unit-switched record writes its dollar keys null with a named flag (Task 2)

## Self-Check: PASSED

Files present: `analytics_runner.py`, `test_trade_panels_writer.py`; both commits are ancestors of HEAD (`git rev-list --count plan_head_before..HEAD` = 2 before this SUMMARY's commit); STATE.md and ROADMAP.md untouched.
