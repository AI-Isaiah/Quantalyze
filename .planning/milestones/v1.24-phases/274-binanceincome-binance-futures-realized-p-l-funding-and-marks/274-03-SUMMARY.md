---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
plan: 03
subsystem: analytics-service / exchange
tags: [ccxt, binance, income-walk, realized-pnl, derivegaps-probe, VDATA-01]
requires: ["274-01", "274-02"]
provides:
  - fetch_daily_pnl Binance branch on walk_binance_income through fapiprivate_get_income
  - rate-limit / DDoS re-raise past the Binance handler
  - daily_pnl_non_usd_binance refusal and its reason in daily_pnl_read_verdict
  - derivegaps probe view admitting the lower-case fapi snake names
  - Binance harness tests on BinanceIncomeVenue
affects:
  - analytics-service/services/exchange.py
  - analytics-service/scripts/derivegaps_probe.py
key-files:
  modified:
    - analytics-service/services/exchange.py
    - analytics-service/scripts/derivegaps_probe.py
    - analytics-service/tests/test_binance_income_walk.py
    - analytics-service/tests/test_derivegaps_probe.py
    - analytics-service/tests/test_exchange_harness.py
    - analytics-service/tests/test_exchange.py
decisions:
  - The Binance rows list is named _binance_rows, not converted_rows, because the Bybit branch of the same function already binds converted_rows and mypy strict rejects the redefinition
  - The non-USD census keys on _OKX_CCY_CODE_RE.fullmatch (the OKX block uses match, whose $ admits a trailing newline); a malformed code still lands under malformed
status: complete
actuals:
  tokens: 60000
  tasks: 3
  commits: 3
plan_head_before: 3d8eb6347
plan_head_after: bd4e4fbf621a34dd5e2171e9c4fa37326cfd34ad
---

# Phase 274 Plan 03: Binance realized P&L on the income walker Summary

A Binance futures key's REALIZED_PNL and COMMISSION income now reaches `daily_pnl` through `fapiprivate_get_income`, walked from the shared 85-day reach start in 7-day windows, with a rate limit re-raised as a transient verdict, a non-stable asset refused by name, and the probe view admitting the real names.

## Commits

- `514bee4e5` feat(274-03): Binance realized P&L through fapiprivate_get_income on the income walker
- `65248d989` test(274-03): Binance harness tests on the window-honouring income fake
- `bd4e4fbf6` feat(274-03): refuse non-stable Binance income, atomic walk arms, test_exchange mocks renamed

## What changed

- `services/exchange.py`: the Binance branch reads `exchange.fapiprivate_get_income` through `walk_binance_income` (`income_types=("REALIZED_PNL", "COMMISSION")`, start from `binance_income_walk_start_ms`, the function's `_read_deadline`, `_monotonic`). Rows go into a local list and join `daily_pnl` once, only after the walk returned. `except (ccxt.RateLimitExceeded, ccxt.DDoSProtection): raise` sits ahead of the generic handler, which and its spot fallback are unchanged. A nonzero income in an asset that fails `is_stable_value` (blank counts as not stable) is counted in a census, stamps `daily_pnl_non_usd_binance`, logs one WARNING by count and returns `[]`. `daily_pnl_read_verdict` names that flag directly after `daily_pnl_non_usd_okx`. The `exchange.id == "` literal count in the function body is still 3.
- `scripts/derivegaps_probe.py`: `_GET_PREFIXES` carries `fapiprivate_get_` and `fapipublic_get_` in place of the mixed-case pair.
- Tests: tracer, clamp, mid-walk failure, mid-walk rate limit, no-signature-in-logs, BNB, blank asset, zero income, stable assets, verdict and sync-ownership arms in `tests/test_binance_income_walk.py`; `TestBinanceFetchDailyPnl` and three more Binance tests re-dated under a pinned clock on `BinanceIncomeVenue`, with `test_binance_rate_limit_is_not_swallowed_into_the_spot_fallback` (both ccxt classes) replacing the old fall-back contract; three renamed mocks in `tests/test_exchange.py`; renamed fakes plus `test_the_view_resolves_the_real_binance_futures_names` in `tests/test_derivegaps_probe.py`.

## Results

- Touched set (`test_exchange_harness`, `test_exchange`, `test_binance_income_walk`, `test_derivegaps_probe`, `test_cron_router`, `test_walletoffset_probe`, `test_sync_trades_store_truth`, `test_daily_pnl_read_verdict`, `-n 4`): `1819 passed, 5 warnings in 53.20s`.
- Full analytics suite (`pytest tests -q --no-cov -p no:cacheprovider -n auto --dist loadgroup`): `18620 passed, 104 skipped, 2 xfailed, 959 warnings in 200.91s (0:03:20)`. No failures, so no failure to report (the budget-timing test the plan names did not fail).
- mypy strict: `Success: no issues found in 152 source files`.
- Venue-literal count in `fetch_daily_pnl`: 3. `src/lib/freshness.trade-fetch-venues.test.ts` ran from the main checkout's vitest binary against this worktree: `Test Files 1 passed (1), Tests 3 passed (3)`.
- Acceptance greps: `exchange.fapiprivate_get_income` x1, `walk_binance_income(` x1, `"fapiprivate_get_",` x1 in the probe, `def fapiprivate_get_income` x2 in the probe test, `fapiprivate_get_income` in `test_exchange.py` x3 (the third a comment), `reasons.append("daily_pnl_non_usd_binance")` x1.

## PROOF-01 transcripts

Backups were taken with `cp` to a scratch directory outside the repo and restored with `cp`; `cmp` printed `cmp clean` (identical) every time. Commands run from `analytics-service`, `<py>` is the pinned venv python.

### N16 (RED on pre-fix code)

- State: the three realized arms added to `tests/test_binance_income_walk.py`, `services/exchange.py` unmodified.
- Command: `<py> -m pytest tests/test_binance_income_walk.py -k realized -q --no-cov -p no:cacheprovider`
- RED: `FAILED tests/test_binance_income_walk.py::test_realized_tracer_reads_income_through_the_real_ccxt_name`, first assertion `AssertionError: assert [] == [('buy', 150....('sell', 3.0)]` with the log line `Binance futures-income failed (falling back to BTC spot trades), exc_class=AttributeError, scrubbed=Mock object has no attribute 'fapiPrivate_get_income'`. The two clamp arms failed with `IndexError: list index out of range` on `venue.calls[0]`. Summary: `3 failed, 23 deselected`.
- The red state was not committed.

### N12 (probe prefixes)

- Edit: in `scripts/derivegaps_probe.py` `"fapiprivate_get_",` and `"fapipublic_get_",` put back to the mixed-case pair.
- Command: `<py> -m pytest tests/test_derivegaps_probe.py -q --no-cov -p no:cacheprovider`
- RED: `FAILED ...::test_binance_income_failure_stamps_the_fallback_flag_and_reads_complete`, `FAILED ...::test_the_view_forwards_plain_attributes_and_counts_each_get_call`, `FAILED ...::test_the_view_resolves_the_real_binance_futures_names`; `3 failed, 113 passed` (log: `ReadOnlyRecordingExchange resolves reads only, not 'fapiprivate_get_income'`).
- `cmp clean`
- GREEN: `116 passed in 14.03s`

### N17 (rate-limit re-raise)

- Edit: deleted the `except (ccxt.RateLimitExceeded, ccxt.DDoSProtection): raise` clause from `services/exchange.py`.
- Command: `<py> -m pytest tests/test_exchange_harness.py -k rate_limit -q --no-cov -p no:cacheprovider`
- RED: `FAILED ...::test_binance_rate_limit_is_not_swallowed_into_the_spot_fallback[RateLimitExceeded]` and `[DDoSProtection]`, `AssertionError: Expected fetch_my_trades to not have been awaited. Awaited 1 times.`; `2 failed, 1 passed, 46 deselected`.
- `cmp clean`
- GREEN: `3 passed, 46 deselected in 9.07s`

### N29 test-first (production as Task 2 left it, before the census existed)

- Command: `<py> -m pytest tests/test_binance_income_walk.py -k "bnb_commission or non_usd_binance or non_usd" -q --no-cov -p no:cacheprovider`
- RED: `FAILED ...::test_non_usd_a_bnb_commission_refuses_the_read_by_name` (first line `AssertionError: assert [{'exchange':... 0.0021, ...}] == []`), `...::test_non_usd_a_blank_asset_with_income_refuses_as_blank`, `...::test_the_verdict_names_daily_pnl_non_usd_binance` (`assert () == ('daily_pnl_non_usd_binance',)`), `...::test_daily_pnl_non_usd_binance_is_sync_owned` (`assert False is True`); `4 failed, 2 passed, 29 deselected`.

### N29 neuter (the stable-coin check)

- Edit: `if _income_raw != 0.0 and not is_stable_value(_asset):` became `if False and _income_raw != 0.0 and not is_stable_value(_asset):` in `services/exchange.py`.
- Command: `<py> -m pytest tests/test_binance_income_walk.py -k "non_usd" -q --no-cov -p no:cacheprovider`
- RED: `FAILED ...::test_non_usd_a_bnb_commission_refuses_the_read_by_name`, `FAILED ...::test_non_usd_a_blank_asset_with_income_refuses_as_blank`; `2 failed, 4 passed, 29 deselected`.
- `cmp clean`
- GREEN: `6 passed, 29 deselected in 7.66s`

### N31 (verdict registration)

- Edit: deleted the two `daily_pnl_non_usd_binance` lines (`if flags.get(...)` and `reasons.append(...)`) from `daily_pnl_read_verdict`, keeping the stamp.
- Command: `<py> -m pytest tests/test_binance_income_walk.py tests/test_sync_trades_store_truth.py -k "non_usd_binance or owned_or_malformed" -q --no-cov -p no:cacheprovider`
- RED: `FAILED tests/test_binance_income_walk.py::test_the_verdict_names_daily_pnl_non_usd_binance`, `FAILED tests/test_binance_income_walk.py::test_daily_pnl_non_usd_binance_is_sync_owned`, `FAILED tests/test_sync_trades_store_truth.py::TestOwnedKeySet::test_every_daily_pnl_flag_exchange_records_is_owned_or_malformed`; `3 failed, 75 deselected`.
- `cmp clean`
- GREEN: `3 passed, 75 deselected in 12.75s`

### N9 (atomic walk), on `services/binance_income.py`

- Edit: in `walk_binance_income` added `except Exception: return _tidy(joined)` after the ceiling/deadline handler, so a `call` failure returns the windows done so far.
- Command: `<py> -m pytest tests/test_binance_income_walk.py -k "mid_walk" -q --no-cov -p no:cacheprovider`
- RED: `FAILED ...::test_a_mid_walk_failure_keeps_no_income_row_beside_the_spot_fallback` (`At index 0 diff: ('BTCUSDT', 40.0) != ('BTC/USDT', 45000.0)`), `FAILED ...::test_a_mid_walk_rate_limit_is_not_swallowed_into_the_spot_fallback` (`Left contains 2 more items`); `2 failed, 33 deselected`.
- `cmp clean`
- GREEN: `2 passed, 33 deselected in 5.50s`

### N25 (no signature in logs)

- Edit: `scrubbed_msg = scrub_freeform_string(str(exc))` became `scrubbed_msg = str(exc)` in the Binance generic handler.
- Command: `<py> -m pytest tests/test_binance_income_walk.py -k "signature" -q --no-cov -p no:cacheprovider`
- RED: `FAILED tests/test_binance_income_walk.py::test_a_failed_walk_logs_no_signature_and_no_traceback`, log `...exc_class=RequestTimeout, scrubbed=binance GET https://fapi.binance.com/fapi/v1/income?timestamp=1&signature=abab...`; `1 failed, 34 deselected`.
- `cmp clean`
- GREEN: `1 passed, 34 deselected in 17.29s`

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Binance rows list renamed to `_binance_rows`**
- **Found during:** Task 3 mypy run
- **Issue:** the plan names the Binance list `converted_rows`, but the Bybit branch of the same function already binds that name, so `mypy --strict` reported `no-redef`.
- **Fix:** the Binance list is `_binance_rows`; behaviour identical (still extended once).
- **Files modified:** `analytics-service/services/exchange.py`
- **Commit:** `bd4e4fbf6`

**2. [Plan adjustment] The `test_exchange.py` rename also touched one comment**
- The `sed` rename changed the old name in the first test's comment too, so `fapiprivate_get_income` appears three times (two assignments and one comment), not three assignments. Assertions are unchanged.

None other: the plan otherwise ran as written. The harness arm for the since_ms clamp asserts on the fake's recorded first request, as specced.

## Known Stubs

None.

## Threat Flags

None. The only new trust-boundary surface is the probe view's two lower-case GET prefixes, which T-274-10 covers (N12), and the census log line emits asset codes only by count after the regex.

## Notes for the orchestrator

- Between this plan and 274-06 the verdict names `daily_pnl_non_usd_binance` and the cron reader does not; `tests/test_daily_pnl_read_verdict.py` parity matrix stayed green (in the touched-set run above). Plan 274-06 owns the cron line, `READ_INCOMPLETE_TOKENS`, `_DAILY_PNL_REFUSAL_ORDER`, the parity-matrix dimension and the dualmode refusal arm.
- Ceiling and deadline outcomes from the walker still take the generic handler and the spot fallback until plan 274-06; no test here drives them through `fetch_daily_pnl`.
- STATE.md and ROADMAP.md were not touched (orchestrator-owned).
- No `.venv` or `node_modules` exists in this worktree; python used the shared pinned venv by absolute path and vitest ran from the main checkout's binary.

## Self-Check: PASSED

- Files exist: `analytics-service/services/exchange.py`, `analytics-service/scripts/derivegaps_probe.py`, `analytics-service/tests/test_binance_income_walk.py`, `analytics-service/tests/test_derivegaps_probe.py`, `analytics-service/tests/test_exchange_harness.py`, `analytics-service/tests/test_exchange.py`.
- Commits `514bee4e5`, `65248d989`, `bd4e4fbf6` are ancestors of HEAD on `worktree-agent-274-03`.
