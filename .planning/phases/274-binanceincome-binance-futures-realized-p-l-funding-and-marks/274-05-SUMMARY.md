---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
plan: 05
subsystem: analytics-service
tags: [binance, flows, retention-floor, derive, nav_twr]
requires:
  - phase: 274-01
    provides: BINANCE_INCOME_REACH_DAYS (85) in services/binance_income.py
provides:
  - BINANCE_DEPOSIT_TERMINUS_DAYS = BINANCE_INCOME_REACH_DAYS through the single-source flow_retention_floor
  - TestBinanceFlowsAreBoundedByTheIncomeReach (real converter + real combiner)
affects: [274-03, 274-04, 274-06, 274-07]
key-files:
  modified:
    - analytics-service/services/nav_twr.py
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_okx_reach_guard.py
    - analytics-service/tests/test_nav_twr.py
    - analytics-service/tests/test_derive_broker_dailies_dualmode.py
    - analytics-service/tests/test_stitch_composite_job.py
    - analytics-service/tests/test_csv_analytics_runner.py
decisions:
  - "Binance flows are fetched from the UTC midnight of now - 85 days, one constant through flow_retention_floor (CONTEXT settled [Days before the reach]); the OKX realized-reach code path is not reused."
status: complete
commits: 2
plan_head_before: 3d8eb6347b3c62664a68c0cedbfb8b5ab1cee0ca
plan_head_after: 70f46ca29752fab394991098bcf39ed36bfe3aa7
requirements: [VDATA-01]
actuals:
  tokens: 15000
  tasks: 2
  commits: 2
---

# Phase 274 Plan 05: Binance flows bounded by the income reach

One constant, `BINANCE_DEPOSIT_TERMINUS_DAYS = BINANCE_INCOME_REACH_DAYS` (85), now bounds the Binance deposit and withdrawal fetch, so a deposit older than the income reach cannot open a Binance series with invented flat 0.0 days (T-274-14).

## Commits

| Task | Commit | Subject |
|---|---|---|
| 1 | 8c819f679 | fix(274-05): bound Binance deposit and withdrawal flows by the income reach |
| 2 | 70f46ca29 | test(274-05): move the old uncapped Binance pins and re-date fixed-day Binance fixtures inside the reach |

## What changed

- `services/nav_twr.py`: imports `BINANCE_INCOME_REACH_DAYS`; `BINANCE_DEPOSIT_TERMINUS_DAYS: int = BINANCE_INCOME_REACH_DAYS`; comment block and the docstrings of `flow_retention_floor`, `flow_coverage_terminus_day`, `ccxt_history_reaches_inception` no longer call Binance uncapped. No logic changed.
- `services/job_worker.py`: comment text only, in `run_derive_broker_dailies_job` (the flow-lookback block, the `_flow_since_ms` rationale, the DQ-02 terminus comment). Stitch member path needed no comment change (it carried none naming Binance).
- `tests/test_okx_reach_guard.py`: `_derive_with_real_combine` gains `transfers=` and `real_flow_rows=` (defaults keep every existing patch); `INCOME_REACH_DAYS = 85` typed as a literal; new `TestBinanceFlowsAreBoundedByTheIncomeReach` (4 arms); Binance removed from `TestOtherVenuesPassNoReach`; module docstring and PROOF-01 table updated (N10, N10c).
- Moved pins and re-dated fixtures (Task 2), below.

## PROOF-01 transcripts

### N10 - the flow bound (neuter = `BINANCE_DEPOSIT_TERMINUS_DAYS = None`, i.e. the unmodified `services/nav_twr.py`)

Command (run after the new tests were written, before the `nav_twr.py` edit):

```
cd analytics-service && .venv/bin/python -m pytest tests/test_okx_reach_guard.py -k "Binance or binance" -q --no-cov -p no:cacheprovider --tb=line
```

RED (named arms first):

```
FAILED tests/test_okx_reach_guard.py::TestBinanceFlowsAreBoundedByTheIncomeReach::test_the_binance_flow_fetch_starts_at_the_income_reach_not_the_epoch
FAILED tests/test_okx_reach_guard.py::TestBinanceFlowsAreBoundedByTheIncomeReach::test_a_deposit_older_than_the_reach_opens_no_row_before_the_reach
FAILED tests/test_okx_reach_guard.py::TestBinanceFlowsAreBoundedByTheIncomeReach::test_a_stored_row_older_than_the_reach_survives_a_binance_derive
3 failed, 1 passed, 15 deselected in 4.92s
```

Per-arm first assertion: flow fetch `AssertionError: ('deposits', 0)` (since=0); no-row arm `AssertionError: ['2026-05-23', '2026-05-24', '2026-05-25', ...]` (invented days before the reach); stored-row arm `AssertionError: assert 0.0 == 0.0123` (the stored older row was overwritten by an invented flat day). All three named arms are RED, including the stored-row arm. The fourth (`test_binance_passes_no_realized_reach`) is GREEN here by design (it is N10c's arm).

GREEN after the constant: `tests/test_okx_reach_guard.py -q`: `19 passed in 5.28s`.

### N10c - Binance passes no realized reach (neuter in `services/job_worker.py`)

Backup: `cp services/job_worker.py <scratch>/job_worker.py.bak` (scratch dir outside the repo).

Neuter edit, first `realized_reach_start=` site in `run_derive_broker_dailies_job`:

```
- realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None,
+ realized_reach_start=_okx_bills_reach_day(_now_utc) if venue in ("okx", "binance") else None,
```

Command:

```
.venv/bin/python -m pytest tests/test_okx_reach_guard.py -k "no_realized_reach" -q --no-cov -p no:cacheprovider --tb=line
```

RED:

```
E   AssertionError: assert '2026-09-12' == '2026-08-18'
FAILED tests/test_okx_reach_guard.py::TestBinanceFlowsAreBoundedByTheIncomeReach::test_binance_passes_no_realized_reach
1 failed, 18 deselected in 5.14s
```

Restore: `cp <scratch>/job_worker.py.bak services/job_worker.py`; `cmp` printed nothing and exited 0 (`CMP_OK`).

GREEN:

```
1 passed, 18 deselected in 5.38s
```

## Moved pins and re-dated fixtures (Task 2)

`tests/test_nav_twr.py` (each carries a comment naming Phase 274 and the decision):
- `test_per_venue_terminus_constants`: `BINANCE_DEPOSIT_TERMINUS_DAYS == 85`, dict `"binance": 85` (literal).
- `test_flow_coverage_terminus_day_per_venue`: Binance 1000 days back now gives `now.normalize() - 85 days`; a new 50-days-back Binance case gives `None`.
- `test_ccxt_history_reaches_inception_follows_the_retention_floor`: Binance rows are `(5, True)`, `(85, True)`, `(86, False)`, `(1000, False)`.

Fixed-date Binance fixtures, re-dated inside the reach relative to the live clock (venue unchanged, no assertion loosened; expected dates computed from the same offsets):

| Test | Old days | New days |
|---|---|---|
| `test_derive_broker_dailies_dualmode.py::TestNaNSafeCsvDailyReturnsUpsert::test_nan_upsert_skips_guarded_days_key_mode` | 2024-05-01..04 | 10, 9, 8, 7 days back |
| `...::test_nan_upsert_skips_guarded_days_strategy_mode` | 2024-05-01..04 | 10, 9, 8, 7 days back |
| `...::TestDerivePersistReconcilesAxis::test_strategy_mode_span_delete_reconciles_refused_day` | 2024-05-01..03 (out-of-scope probe 2024-04-30) | 10, 9, 8 days back (probe 11 back) |
| `...::test_key_mode_span_delete_scoped_to_api_key_axis` | 2024-05-01..03 | 10, 9, 8 days back |
| `test_stitch_composite_job.py::test_ccxt_member_binance_day_zero_deposit_is_inception_like_the_single_key_derive` | 2026-06-01..03 (member start 2026-06-01) | 10, 9, 8 days back (member start 10 back); deribit member untouched |
| `test_csv_analytics_runner.py::TestNaNAccountHonestEndToEnd::test_nan_account_honest_end_to_end` | 2024-05-01..06 (the plan said 2024-01; the file has 2024-05) | 12..7 days back |

The plan listed ten measured failures; the sweep at this base showed 9 (the tenth was the budget-timing test that passes alone, not this plan's, and did not fail here).

## Verification

- Touched set (`test_nav_twr`, `test_derive_broker_dailies_dualmode`, `test_stitch_composite_job`, `test_csv_analytics_runner`, `test_okx_reach_guard`): `568 passed`.
- Full analytics suite (`pytest tests -q --no-cov -p no:cacheprovider -n auto --dist loadgroup`): `18610 passed, 104 skipped, 2 xfailed, 965 warnings in 200.14s`. No failure anywhere, so nothing outside this plan's files needed reporting.
- mypy strict: `Success: no issues found in 152 source files`.

## Deviations from Plan

None - plan executed as written. (Only the fixture year correction above: the csv-runner test used 2024-05 days, not 2024-01 as the plan said; it is re-dated all the same.)

## Notes for the orchestrator

- `_okx_floor` (the composite persist) is NOT extended to Binance members in this phase (CONTEXT settled [Composite floor]). 0 Binance strategies exist on PROD, so no row moves, but a composite with a Binance member may get a wholesale reconcile of rows older than the Binance reach. The orchestrator books the follow-up in `TODOS.md` at ship.
- `services/job_worker.py` carries comment-only changes (cited by symbol); expect a trivial rebase against phases 268 and 270.
- CHANGELOG themes: Binance flows fetched from the income reach so an old deposit cannot open invented flat days (`### Fixed`); the moved pins, re-dated fixtures and the Binance derive gate (`### Tests`); the composite-floor edge (`### Notes`).

## Known Stubs

None.

## Threat Flags

None.

## Self-Check: PASSED

Commits `8c819f679` and `70f46ca29` are ancestors of HEAD; all seven `files_modified` exist and carry the changes above.
