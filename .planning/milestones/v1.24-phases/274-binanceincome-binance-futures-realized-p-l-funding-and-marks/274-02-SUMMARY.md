---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
plan: 02
subsystem: analytics-service / exchange
tags: [ccxt, binance, bybit, mark-prices, VDATA-01]
requires: []
provides:
  - fetch_mark_prices calling fapipublic_get_premiumindex and public_get_v5_market_tickers
  - marks tests on mocks specced on the real ccxt classes
affects: [analytics-service/services/exchange.py, analytics-service/tests/test_exchange.py]
key-files:
  modified:
    - analytics-service/services/exchange.py
    - analytics-service/tests/test_exchange.py
decisions:
  - Tests use MagicMock(spec=ccxt_async.<venue>) so a name ccxt lacks raises AttributeError instead of being auto-created
status: complete
actuals:
  tokens: 1500
  tasks: 2
  commits: 2
plan_head_before: fdc2d4764dc32dd1b00f789b9641d0ec6929d075
plan_head_after: 28e7fa03a0addb79a103e534446251fb93470154
---

# Phase 274 Plan 02: fetch_mark_prices real ccxt names Summary

`fetch_mark_prices` now calls `fapipublic_get_premiumindex` (Binance) and `public_get_v5_market_tickers` (Bybit), both of which exist on ccxt 4.5.89, and its two tests run on mocks that refuse any name ccxt lacks.

## Commits

- `8cb4e4aac` fix(274-02): Binance marks read premiumindex through the ccxt method that exists
- `28e7fa03a` fix(274-02): Bybit marks read the public tickers endpoint by its real ccxt name

## Coverage statement (CONTEXT [Marks])

The marks half of ROADMAP criterion 2 is met on `fetch_mark_prices`, which has no production caller. The live Binance mark path is `read_marked_equity_usd`, which reads positions through the unified `fetch_positions` (RESEARCH section 2), so the "Binance marks fall back to entry price" sentence described only this function.

## PROOF-01 transcripts

Both tests were edited first and run against the production file before any production edit. Working directory for every command: `analytics-service/`, venv python (ccxt 4.5.89).

### N11a (Binance)

Neuter (the pre-fix production state, test already specced): production still reads `exchange.fapiPublic_get_premiumindex()`; test configures `mock_exchange.fapipublic_get_premiumindex` on `MagicMock(spec=ccxt_async.binance)`.

Command:
```
python -m pytest "tests/test_exchange.py::TestFetchMarkPricesFailLoud::test_binance_drops_unparseable_mark_price_with_warning" -q --no-cov -p no:cacheprovider
```
RED:
```
>       assert result.get("BTCUSDT") == 60000.0
E       AssertionError: assert None == 60000.0
WARNING  quantalyze.analytics:exchange.py:4549 fetch_mark_prices Binance failed: Mock object has no attribute 'fapiPublic_get_premiumindex'
FAILED tests/test_exchange.py::TestFetchMarkPricesFailLoud::test_binance_drops_unparseable_mark_price_with_warning
1 failed in 4.88s
```
GREEN (after the rename; marks set `-k mark` over `tests/test_exchange.py tests/test_fetch_mark_prices.py`):
```
174 passed, 49 deselected, 5 warnings in 19.61s
```

### N11b (Bybit)

Neuter: production still reads `exchange.private_get_v5_market_tickers(`; test configures `public_get_v5_market_tickers` on `MagicMock(spec=ccxt_async.bybit)`.

Command:
```
python -m pytest "tests/test_exchange.py::TestFetchMarkPricesFailLoud::test_bybit_drops_unparseable_mark_price_with_warning" -q --no-cov -p no:cacheprovider
```
RED:
```
>       assert result.get("BTCUSDT") == 60000.0
E       AssertionError: assert None == 60000.0
WARNING  quantalyze.analytics:exchange.py:4577 fetch_mark_prices Bybit failed: Mock object has no attribute 'private_get_v5_market_tickers'
FAILED tests/test_exchange.py::TestFetchMarkPricesFailLoud::test_bybit_drops_unparseable_mark_price_with_warning
1 failed in 5.00s
```
GREEN (after the rename, with `assert_awaited_once_with({"category": "linear"})` in the test):
```
174 passed, 49 deselected, 5 warnings in 20.00s
```

Note on the neuter mechanism: the RED state is the unmodified production file against the new test, which is the plan's test-first procedure. No restore was needed because the production edit was the fix itself, committed afterwards; no byte backup was taken.

## Verification

- `pytest tests/test_exchange.py tests/test_fetch_mark_prices.py -k mark`: 174 passed.
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 151 source files`.
- `grep -c "exchange.fapipublic_get_premiumindex()"` services/exchange.py = 1; `grep -c "exchange.public_get_v5_market_tickers("` = 1; `spec=ccxt_async.binance` and `spec=ccxt_async.bybit` each present in tests/test_exchange.py.

## Deviations from Plan

None. The branches' list parsing, per-row WARNINGs and `except Exception` wrappers are byte-identical apart from the two renamed call sites and the two docstring lines.

## Known Stubs

None.

## CHANGELOG themes for the ship (orchestrator writes it)

- `### Fixed`: `fetch_mark_prices` calls the real Binance premiumIndex and Bybit tickers methods.
- `### Tests`: its tests run on mocks specced on the real ccxt classes.

## Self-Check: PASSED

Both commits exist on `worktree-agent-274-02`; both modified files present; verify and mypy green.
