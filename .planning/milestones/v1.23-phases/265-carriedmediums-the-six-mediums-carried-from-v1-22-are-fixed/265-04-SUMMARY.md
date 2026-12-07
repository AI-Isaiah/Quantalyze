---
phase: 265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed
plan: 04
subsystem: analytics-service
tags: [data_quality_flags, binance, information-disclosure, anon-read]
requires:
  - 265-03
provides:
  - "run_sync_trades_job stores a positive count per symbol-list key on data_quality_flags and no symbol or sample string; names go to one operator-log WARNING per run"
  - "binance_sync_flags.SYMBOL_LIST_COUNT_KEYS and symbol_lists_to_counts"
  - "the carry allowlist (derive prestamp, CSV rebuild, failure writers) carries the five count keys and never a list"
affects:
  - 265-05
tech-stack:
  added: []
  patterns: ["map at the one stamp site into a NEW dict; the in-process drain is never mutated because the cursor gate reads it by truthiness"]
key-files:
  created: []
  modified:
    - analytics-service/services/binance_sync_flags.py
    - analytics-service/services/job_worker.py
    - analytics-service/services/analytics_runner.py
    - analytics-service/tests/test_sync_trades_store_truth.py
    - analytics-service/tests/test_binance_sync_flags.py
    - analytics-service/tests/test_csv_analytics_runner.py
    - analytics-service/tests/test_derive_broker_dailies_dualmode.py
    - analytics-service/tests/test_binancefills_cursor.py
    - analytics-service/tests/test_binancefills_e2e.py
key-decisions:
  - "Founder ruling 2026-12-06, verbatim: 'Counts only on public row (Recommended)'. Seven list keys map to seven *_count / *_sample_count keys; no migration"
  - "The count is the length of the drained list, already deduplicated and capped by _record_dq_flag, so it reads 'at least this many'"
  - "The two *_samples keys share the map (same stamp site) but stay out of the carry allowlist, so their counts are not carried either"
  - "A legacy list key on a stored row is popped at the stamp site and the row is marked for writing; the allowlist drops it on the derive and the CSV rebuild by construction"
status: complete
commits: 3
plan_head_before: f2350143a5bb457317b020d6faa1314f1ed7191c
plan_head_after: 3020dcea6fdbbf95cb44b9b7ac7ddea7b52fa2a0
verified_at_sha: 3020dcea6fdbbf95cb44b9b7ac7ddea7b52fa2a0
drift_subjects:
  - analytics-service/services/binance_sync_flags.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/analytics_runner.py
  - analytics-service/tests/test_sync_trades_store_truth.py
metrics:
  completed: 2026-12-06
actuals:
  tokens: 26000
  tasks: 3
  commits: 3
---

# Phase 265 Plan 04: Counts only on the public flags Summary

`strategy_analytics.data_quality_flags` (anon-readable for every published strategy) no longer carries a traded-symbol string: `run_sync_trades_job` stores a positive count per symbol-list key, the names go to one operator-log WARNING per run, and the carry chain carries counts. Closes `[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]` in code (the TODOS.md entry is deleted by the ship, not here).

## What changed

- `services/binance_sync_flags.py`: `SYMBOL_LIST_COUNT_KEYS` (7 entries), five `_SYMBOL_COUNT_KEYS` in the allowlist (still nine keys), count validation (`int`, not bool, `> 0`), and the pure leaf function `symbol_lists_to_counts(flags) -> (public, names)`. Docstring records the counts-never-names rule and the "at least this many" reading.
- `services/job_worker.py` (flag block only): builds `public_dq_flags, dq_symbol_names`, logs one WARNING naming the strategy and the sorted per-key names, merges `public_dq_flags` (not the drain) into `existing_flags`, pops every legacy list key and sets `write_needed`, and passes `public_dq_flags` to `clear_absent_binance_sync_flags`. Every earlier read of `exchange_dq_flags`, the cursor gate and the `elif` arms are untouched.
- `services/analytics_runner.py`: the five `DataQualityFlags` TypedDict fields renamed to `*_symbol_count: int`.
- Tests: harness `raw_dq_flags` parameter and `TestNoSymbolStringOnPublicFlags` (gate plus legacy case); allowlist/units/producer census (mapped through `SYMBOL_LIST_COUNT_KEYS`) in `test_binance_sync_flags.py`; legacy-list-not-carried in both carry files; stored-shape assertions moved in `test_binancefills_cursor.py` and `test_binancefills_e2e.py`.

## PROOF-01 evidence (verbatim)

Task 1: stamp site neutered (old `existing_flags.update(exchange_dq_flags)` merge, old `clear_absent` argument, and the legacy pop disabled; fixed file backed up first). Both new tests RED, the walk naming planted strings:

```
E       AssertionError: {'binance_deadline_symbols': ['ZQXH265USDT', 'ZQXI265USDT'], 'binance_page_cap_symbols': ['ZQXD265USDT', 'ZQXE265USDT'...265USDT'], 'binance_partial_symbols': ['ZQXA265USDT', 'ZQXB265USDT'], 'binance_unlisted_symbols': ['ZQXC265USDT'], ...}
E       assert ['ZQXA265USDT...265USDT', ...] == []
E         Left contains 12 more items, first extra item: 'ZQXA265USDT'
E       AssertionError: []
E       assert 0 == 1
E        +  where 0 = len([])
E        +    where [] = <tests.test_sync_trades_store_truth._Recorder object at 0x121ec8cd0>.analytics_upserts
FAILED tests/test_sync_trades_store_truth.py::TestNoSymbolStringOnPublicFlags::test_no_planted_symbol_reaches_the_upserted_flags
FAILED tests/test_sync_trades_store_truth.py::TestNoSymbolStringOnPublicFlags::test_a_legacy_list_on_the_stored_row_is_dropped_on_the_next_write
2 failed, 39 deselected in 16.13s
```

(The second failure is the legacy case: with the pop neutered no write happens at all, `0 upserts` against the expected 1.) Restore from byte backup and compare, then GREEN:

```
cmp exit 0
2 passed, 39 deselected in 38.42s
```

A first neuter that restored only the merge and clear argument (pop left in) failed the count assertion (`None == 2`) with the walk passing, because the legacy pop strips the lists the old merge writes; that is why the recorded run above disables the pop too. Both arms of the stamp site are therefore each load-bearing.

Task 2: `carry_binance_sync_flags` neutered to copy every key starting with `binance_` whatever its shape (backup of `binance_sync_flags.py` first). The legacy-list cases RED in all three carry files:

```
FAILED tests/test_binance_sync_flags.py::test_a_legacy_symbol_list_is_never_carried[binance_deadline_symbols]
FAILED tests/test_binance_sync_flags.py::test_a_legacy_symbol_list_is_never_carried[binance_page_cap_symbols]
FAILED tests/test_binance_sync_flags.py::test_a_legacy_symbol_list_is_never_carried[binance_partial_symbols]
FAILED tests/test_binance_sync_flags.py::test_a_legacy_symbol_list_is_never_carried[binance_unlisted_symbols]
FAILED tests/test_binance_sync_flags.py::test_a_legacy_symbol_list_is_never_carried[binance_untimed_page_symbols]
FAILED tests/test_csv_analytics_runner.py::test_a_legacy_binance_symbol_list_on_the_prior_row_is_not_carried_through_the_rebuild
FAILED tests/test_derive_broker_dailies_dualmode.py::TestStrategyModeBinanceSyncFlagCarry::test_a_legacy_symbol_list_on_the_prior_row_is_not_carried_by_the_prestamp
7 failed, 2 passed, 336 deselected, 4 warnings in 11.43s
cmp exit 0
9 passed, 336 deselected, 4 warnings in 8.69s
```

(The 2 that still passed under the neuter are the two `*_samples` keys, which do not start with `binance_`; they are covered by the stamp-site gate.) Exempt from a separate neuter, per the plan: the `symbol_lists_to_counts` and allowlist-shape units are value-equality tests of a function whose wiring Task 1 proved can fail, and the producer census fails in both directions by construction.

## Gates

- `python3 -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` -> `Success: no issues found in 150 source files` (run on the tree after Task 2; Task 3 changed tests only).
- Whole analytics pytest (run after Task 2's commit): `31 failed, 18405 passed, 104 skipped, 2 xfailed`. 19 are the known local-env drift (18 in `tests/test_metrics.py` / `tests/test_qstats_gate.py`, quantstats 0.0.81 vs pinned 0.0.86, `test_rank05_quantstats_pin_is_still_0_0_86` among them; 1 in `tests/test_xdist_group_is_real.py`, no pytest-xdist). The other 12 were exactly this plan's expected movers (6 in `test_binancefills_cursor.py::TestBinanceSyncFlagClearing`, 6 in `test_binancefills_e2e.py`); Task 3 moved them and the four-file rerun is `243 passed`. No other failure.
- Acceptance greps: `symbol_lists_to_counts` in `binance_sync_flags.py` and `job_worker.py` both above threshold; `raw_dq_flags` in the harness file above 3; `binance_deadline_symbol_count` in `analytics_runner.py` = 1.

## Test files whose persisted-shape assertions moved

`tests/test_binance_sync_flags.py`, `tests/test_csv_analytics_runner.py`, `tests/test_derive_broker_dailies_dualmode.py`, `tests/test_binancefills_cursor.py`, `tests/test_binancefills_e2e.py`. Drain-level tests (`test_exchange.py`, `test_binancefills_walk.py`, `test_closed_sets.py`, `test_job_worker.py`, `test_okxtrades_cursor.py`) are untouched. In the cursor file the `fills_flags` and `_RUN_ONE_FLAGS` inputs stay lists (the in-process carrier is unchanged); only the stored/seeded shapes became counts. In the e2e and cursor files the "list absent" assertions were moved to "count key absent", not left on the dead list name, so they still bite.

## Not exercised in CI, stated plainly

The literal PostgREST-as-anon read of `strategy_analytics.data_quality_flags` is not exercised. The gate is the writer (a pytest through the real handler walking the upserted payload); the grant layer (`analytics_read` policy plus the anon column grant) is unchanged, which is why the writer is the control. The TODOS gate ("an anon read returns no symbol string") is met at the writer.

## Deviations from Plan

- **Task 1 PROOF-01 neuter widened (Rule 1, own test).** The plan's neuter (old merge plus old clear argument) leaves the new legacy pop active, which strips the very lists the old merge writes, so the walk assertion cannot see them. The recorded neuter also disables the pop. Both arms are shown load-bearing above.
- Task 1 was committed before Task 2, so `HEAD` between those commits has the carry tests (`test_binance_sync_flags.py` and siblings) red until Task 2's commit. Same branch, three commits, no push between.
- No other deviation. No file outside `files_modified` was touched; no TODOS.md, CHANGELOG.md, VERSION or package.json edit; no migration.

## Known Stubs

None.

## Threat Flags

None. T-265-08 (lists mapped to counts at the single stamp site, handler gate walks the payload) and T-265-10 (legacy keys popped at the stamp site and dropped by the allowlist) are mitigated and tested. T-265-09 (names in the operator log) is accepted per the founder ruling.

## Open

- Local env drift (quantstats 0.0.81, no pytest-xdist) still shows 19 unrelated failures on a local full run; CI is the authority.
- PROD carries no Binance key and no row with any of the seven keys (CONTEXT, measured 2026-12-06), so no PROD row needs rewriting; the legacy pop covers any row that appears before this ships.

## Self-Check: PASSED

- All nine modified files FOUND; commits `1c4daa3ac`, `8da20e24b`, `3020dcea6` are ancestors of HEAD.
