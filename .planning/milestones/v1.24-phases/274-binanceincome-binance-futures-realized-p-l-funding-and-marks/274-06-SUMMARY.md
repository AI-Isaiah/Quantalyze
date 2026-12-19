---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
plan: 06
subsystem: analytics-service
tags: [binance, realized-pnl, truncation, deadline, non-usd, parity-matrix, cron]
requires:
  - phase: 274-01
    provides: BinanceIncomeCeilingExceeded, BinanceIncomeDeadlineReached with completed_rows
  - phase: 274-03
    provides: the Binance realized branch, the non-USD census and the verdict reason daily_pnl_non_usd_binance
  - phase: 274-04
    provides: fetch_funding_binance on the shared walk start
provides:
  - daily_pnl_truncated_binance and daily_pnl_deadline_binance stamped by fetch_daily_pnl with the whole-window prefix
  - daily_pnl_truncated_binance and daily_pnl_non_usd_binance in READ_INCOMPLETE_TOKENS and _DAILY_PNL_REFUSAL_ORDER (permanent)
  - _fetch_degradation names daily_pnl_non_usd_binance
  - parity matrix at 5376 combinations
affects: [274-07]
key-files:
  modified:
    - analytics-service/services/exchange.py
    - analytics-service/services/job_worker.py
    - analytics-service/routers/cron.py
    - analytics-service/tests/test_binance_income_walk.py
    - analytics-service/tests/test_daily_pnl_read_verdict.py
    - analytics-service/tests/test_derive_broker_dailies_dualmode.py
    - analytics-service/tests/test_cron_router.py
decisions:
  - "The income-row conversion and its non-USD census live in one module-level helper, _binance_income_to_daily_pnl, used by the full walk and by both stop handlers; the helper returns None for a refused read."
  - "The ceiling handler precedes the deadline handler, both precede the rate-limit re-raise and the generic spot-fallback handler."
  - "daily_pnl_truncated_binance and daily_pnl_non_usd_binance are permanent; the deadline maps to the existing transient read_deadline token."
status: complete
commits: 3
plan_head_before: ff74fa6450195d39adb31dde418cf9eab0d8cf37
plan_head_after: 0482582ad70a80fd460c4e70cfb534551abaf23f
requirements: [VDATA-01]
actuals:
  tokens: 30000
  tasks: 3
  commits: 3
---

# Phase 274 Plan 06: Binance realized stop and refusal behaviour

A Binance realized read that hits its ceiling or its deadline now returns only the whole earlier windows under its own flag and never falls to BTC/USDT spot trades; the derive refuses a truncated or non-USD Binance key permanently by name, a deadline transiently as `read_deadline`, and the cron sync degrades on the non-USD flag.

## Commits

| Task | Commit | Subject |
|---|---|---|
| 1 | 2b7fae1e6 | feat(274-06): a Binance realized ceiling returns the whole-window prefix and is refused permanently by name |
| 2 | 9de135887 | feat(274-06): a Binance realized deadline returns the whole-window prefix as transient read_deadline |
| 3 | 0482582ad | feat(274-06): the cron sync degrades on daily_pnl_non_usd_binance and the parity matrix covers the Binance flags |

## What changed

- `services/exchange.py`: new private `_binance_income_to_daily_pnl(income)` (REALIZED_PNL and COMMISSION only, non-finite rows drop with `daily_pnl_malformed_binance`, a nonzero income in a non-stable asset stamps `daily_pnl_non_usd_binance`, logs the census by count, and returns None). The Binance branch calls it from the success path and from two new handlers, `except BinanceIncomeCeilingExceeded` (stamps `daily_pnl_truncated_binance`) and `except BinanceIncomeDeadlineReached` (stamps `daily_pnl_deadline_binance`), placed before the rate-limit re-raise and the generic handler. The helper holds no venue literal: the `exchange.id == "` count inside `fetch_daily_pnl` is still 3. Docstring gains the stop sentence.
- `services/job_worker.py`: both tokens added to `READ_INCOMPLETE_TOKENS` (after `daily_pnl_truncated_bybit`) and `_DAILY_PNL_REFUSAL_ORDER` (before `daily_pnl_binance_income_fallback`); not in `_TRANSIENT_REFUSAL_TOKENS`; docstring count five -> seven.
- `routers/cron.py`: `_FETCH_NON_USD_BINANCE_FLAG` and its append in `_fetch_degradation`; the income-fallback comment names `fapiprivate_get_income`.
- Tests: truncation, request-cap, prefix-non-USD, deadline, no-deadline and shared-start arms in `test_binance_income_walk.py`; two permanent-refusal arms, the closed-set pin and the Binance deadline parametrize row in `test_derive_broker_dailies_dualmode.py`; the two cron FLAGS entries and prose fix in `test_cron_router.py`; the parity matrix at 5376 in `test_daily_pnl_read_verdict.py`.

## PROOF-01 transcripts

Every neuter was applied to one file alone, backed up with `cp` to a scratch directory outside the repo, restored with `cp`, and checked with `cmp` (printed `CMP_OK` on a silent match). Test commands run from `analytics-service/` with the pinned venv's `python -m pytest`; paths below are repo-relative.

### N21 - test-first RED for the ceiling handler and the two permanent refusals (production code as plans 274-03 to 274-05 left it)

```
$ python -m pytest tests/test_binance_income_walk.py -k "ceiling or cap or prefix" -q --no-cov -p no:cacheprovider --tb=line
E   AssertionError: assert [{'exchange':...45000.0, ...}] == [{'exchange':...e': 1.0, ...}]
WARNING quantalyze.analytics:exchange.py:2545 Binance futures-income failed (falling back to BTC spot trades), exc_class=BinanceIncomeCeilingExceeded, ...
FAILED tests/test_binance_income_walk.py::test_a_ceiling_returns_the_whole_window_prefix_flags_it_and_never_reads_spot
FAILED tests/test_binance_income_walk.py::test_a_spent_request_cap_returns_the_same_prefix_and_flag
FAILED tests/test_binance_income_walk.py::test_a_non_usd_row_in_the_prefix_refuses_the_read_with_an_empty_list
3 failed, 3 passed, 32 deselected

$ python -m pytest tests/test_derive_broker_dailies_dualmode.py -k "binance_truncation or binance_non_usd or token_set" -q --no-cov -p no:cacheprovider --tb=line
E   AssertionError: assert 'transient' == 'permanent'          (test_binance_truncation_is_refused_permanently)
E   AssertionError: assert 'transient' == 'permanent'          (test_binance_non_usd_is_refused_permanently)
E   AssertionError: assert frozenset({'b...ed_okx', ...}) == frozenset({'b...inance', ...})   (token set)
3 failed, 115 deselected
```

The non-USD arm fails first at `error_kind == "permanent"`, as measured at planning. GREEN after the edit: 156 passed (`test_binance_income_walk.py` + `test_derive_broker_dailies_dualmode.py`).

### N23 - neuter `services/job_worker.py`: remove `"daily_pnl_truncated_binance"` from `READ_INCOMPLETE_TOKENS` only

```
$ python -m pytest tests/test_derive_broker_dailies_dualmode.py -k "binance_truncation or token_set" -q --no-cov -p no:cacheprovider --tb=line
E   AssertionError: assert 'transient' == 'permanent'
E   AssertionError: assert frozenset({'b..._bybit', ...}) == frozenset({'b...inance', ...})
FAILED tests/test_derive_broker_dailies_dualmode.py::TestRealizedReadRefusedByName::test_binance_truncation_is_refused_permanently
FAILED tests/test_derive_broker_dailies_dualmode.py::TestReadIncompleteMarkerHelpers::test_the_token_set_is_exactly_the_shipped_closed_set
2 failed, 116 deselected
CMP_OK
2 passed, 116 deselected          <- GREEN after cp restore
```

### N22 - test-first RED for the deadline handler (production code as Task 1 left it)

```
$ python -m pytest tests/test_binance_income_walk.py -k "deadline or shared_start" -q --no-cov -p no:cacheprovider --tb=line
E   AssertionError: assert [('buy', 4500...1T10:00:00Z')] == [('buy', 1.0,...01000+00:00')]
WARNING quantalyze.analytics:exchange.py:2576 Binance futures-income failed (falling back to BTC spot trades), exc_class=BinanceIncomeDeadlineReached, ...
FAILED tests/test_binance_income_walk.py::test_a_deadline_returns_the_whole_window_prefix_flags_it_and_never_reads_spot
1 failed, 4 passed, 36 deselected
```

GREEN after the handler: 295 passed (`test_binance_income_walk`, `test_derive_broker_dailies_dualmode`, `test_exchange_harness`, `test_funding_fetch`).

### N26 - neuter `services/exchange.py`: with `read_deadline_s` None use `_monotonic() + DAILY_PNL_READ_DEADLINE_S` instead of `float("inf")`

```
$ python -m pytest tests/test_binance_income_walk.py -k "no_deadline" -q --no-cov -p no:cacheprovider --tb=line
E   assert 0 == 6
FAILED tests/test_binance_income_walk.py::test_no_deadline_caller_is_never_truncated_by_the_clock
1 failed, 40 deselected
CMP_OK
1 passed, 40 deselected          <- GREEN after cp restore
```

The arm first used a constant `monotonic() == 1e18`; against this neuter it stayed GREEN (`1e18 + 397 == 1e18` in a float), so it was strengthened to a clock that advances 1000 s per read before the transcript above was taken.

### N8 - neuter `services/funding_fetch.py`: funding's own start `read_now - 85 * 86_400_000`, no day alignment, in place of `binance_income_walk_start_ms`

```
$ python -m pytest tests/test_binance_income_walk.py -k shared_start -q --no-cov -p no:cacheprovider --tb=line
E   assert 1787788800000 == 1787832000000
FAILED tests/test_binance_income_walk.py::test_shared_start_realized_and_funding_send_the_same_first_start_time
1 failed, 40 deselected
CMP_OK
1 passed, 40 deselected          <- GREEN after cp restore
```

### N28a - test-first RED for the cron reader and matrix (production code as Task 2 left it, new test edits in place)

```
$ python -m pytest tests/test_cron_router.py tests/test_daily_pnl_read_verdict.py -k "Truncated or parity or verdict or matrix" -q --no-cov -p no:cacheprovider -n 4 --tb=line
2692 failed, 2717 passed
$ python -m pytest tests/test_cron_router.py -k "Truncated" ... --tb=line
FAILED ...::TestATruncatedWindowIsNeverTreatedAsComplete::test_each_truncation_flag_is_a_degradation_reason
FAILED ...::test_a_truncated_window_is_not_stamped_stored_or_marked[daily_pnl_non_usd_binance]
(4 failed, 16 passed)
$ python -m pytest tests/test_daily_pnl_read_verdict.py -x ... --tb=line
E   AssertionError: assert ('daily_pnl_non_usd_binance',) == ()
FAILED tests/test_daily_pnl_read_verdict.py::test_the_verdict_reads_a_buffer_exactly_as_the_trade_sync_and_the_archive_job_do[daily_pnl_non_usd_binance]
```

2692 = 2688 matrix combinations holding `daily_pnl_non_usd_binance` (half of 5376) + 4 cron arms. The truncated-only Binance combinations passed from the start, as the plan predicted.

Shared command for N27, N28b, N30 (final GREEN `5431 passed`):
`python -m pytest tests/test_daily_pnl_read_verdict.py tests/test_cron_router.py tests/test_derive_broker_dailies_dualmode.py tests/test_sync_trades_store_truth.py -k "parity or verdict or Truncated or non_usd or owned_or_malformed" -q --no-cov -p no:cacheprovider -n 4 --tb=line`

### N27 - neuter `routers/cron.py`: delete the `_FETCH_NON_USD_BINANCE_FLAG` append in `_fetch_degradation`

```
2692 failed, 2739 passed
FAILED tests/test_cron_router.py::TestATruncatedWindowIsNeverTreatedAsComplete::test_each_truncation_flag_is_a_degradation_reason
FAILED tests/test_cron_router.py::TestATruncatedWindowIsNeverTreatedAsComplete::test_a_truncated_window_is_not_stamped_stored_or_marked[daily_pnl_non_usd_binance]
FAILED tests/test_daily_pnl_read_verdict.py::test_the_verdict_reads_a_buffer_exactly_as_the_trade_sync_and_the_archive_job_do[daily_pnl_non_usd_binance]
CMP_OK
5431 passed          <- GREEN after cp restore
```

### N28b - neuter `services/exchange.py`: delete the two `daily_pnl_non_usd_binance` lines in `daily_pnl_read_verdict`

```
FAILED tests/test_derive_broker_dailies_dualmode.py::TestRealizedReadRefusedByName::test_binance_non_usd_is_refused_permanently
FAILED tests/test_sync_trades_store_truth.py::TestOwnedKeySet::test_every_daily_pnl_flag_exchange_records_is_owned_or_malformed
2690 failed, 2741 passed
CMP_OK
5431 passed          <- GREEN after cp restore
```

2690 = 2688 matrix combinations + the derive refusal arm + the owned-key arm.

### N30 - neuter `services/exchange.py`: the verdict's prefix comprehension skips keys ending `_binance`

```
FAILED tests/test_daily_pnl_read_verdict.py::test_the_verdict_reads_a_buffer_exactly_as_the_trade_sync_and_the_archive_job_do[daily_pnl_binance_income_fallback,daily_pnl_fetch_error_class,daily_pnl_non_usd_binance,daily_pnl_non_usd_okx,daily_pnl_truncated_binance,daily_pnl_truncated_bybit0]
3073 failed, 2358 passed
CMP_OK
5431 passed          <- GREEN after cp restore
```

The skip also drops `daily_pnl_deadline_binance` (same comprehension), which is why the count exceeds the truncation-only combinations.

## Verification

- Final verify (Task 3): `test_daily_pnl_read_verdict`, `test_cron_router`, `test_derive_broker_dailies_dualmode`, `test_binance_income_walk`, `test_sync_trades_store_truth`: 5802 passed.
- Venue-literal count inside `fetch_daily_pnl` (`exchange.id == "`): 3.
- mypy strict (`services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 152 source files`.
- Acceptance greps: `== 5376` 1; `reasons.append("daily_pnl_non_usd_binance")` in `exchange.py` 1; `"daily_pnl_non_usd_binance",` in `test_cron_router.py` 1; `fapiprivate_get_income` in `routers/cron.py` 1; `except BinanceIncomeCeilingExceeded` 1; `except BinanceIncomeDeadlineReached` 1.

## Deviations from Plan

**1. [Rule 1 - Test could not fail] The no-deadline arm used a constant clock**
- **Found during:** Task 2, N26.
- **Issue:** the first version stubbed `_monotonic` to return `1e18`; with the N26 neuter the deadline is `1e18 + 397`, which equals `1e18` in a float, so the arm stayed GREEN on the neutered code.
- **Fix:** the stub now advances 1000 s per read, so any finite deadline is crossed by the second request.
- **Files modified:** `analytics-service/tests/test_binance_income_walk.py`
- **Commit:** 9de135887

**2. [Plan wording] Deadline arm uses `read_deadline_s=5.5`, not 397.0**
- The arm stubs `ex._monotonic` to read 0.0 at setup and k on the k-th request, so 5.5 crosses on the sixth request (window 3's COMMISSION), exactly the plan's intended point. The plan's 397.0 would need a different stub for the same effect.

**3. [Plan wording] N8 neuter uses the literal 85 rather than importing `BINANCE_INCOME_REACH_DAYS`**
- Same effect (an unaligned start `read_now - 85 days`) without touching the import block of a temporary edit.

Otherwise the plan was executed as written.

## Known Stubs

None.

## Statement

No PROD number moved (0 Binance keys on PROD, CONTEXT's before reading). This phase claims no end-to-end Binance number, because the Binance equity anchor is still the spot `fetch_balance()` (LATENT-01, out of scope).

## Notes for the orchestrator

- `services/job_worker.py` edits are confined to the `READ_INCOMPLETE_TOKENS` docstring and entries and `_DAILY_PNL_REFUSAL_ORDER`; the rebase against Phases 268 and 270 is left to the orchestrator.
- CHANGELOG themes: a truncated, slow or non-USD Binance realized read is refused by name and never replaced by spot fills (`### Fixed`); the new closed tokens (`### Added`); the parity matrix, refusal and cron pins (`### Tests`).

## Self-Check: PASSED

- Commits 2b7fae1e6, 9de135887 and 0482582ad exist on `worktree-agent-274-06`.
- All seven plan files are modified and committed; `services/exchange.py` was restored byte-identical (`cmp`) after every temporary neuter.
