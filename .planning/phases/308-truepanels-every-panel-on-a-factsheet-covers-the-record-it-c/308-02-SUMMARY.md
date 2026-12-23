---
phase: 308-truepanels
plan: 02
status: complete
requirements-completed: [PROOF-01]
---

# Phase 308 Plan 02: trades (PR #1605)

Bybit funding payments are no longer trades, only the current venue's fills count, the nightly `reconcile_strategy` job stores new fills, and the panel says through which day it runs.

## Root cause of 68 open positions against 1
66 were Bybit positions of an account the strategy had left, kept open by 1,131 funding payments stored as trades, each with the whole position size. The other two are OKX: a position that was open before the stored fills begin, and a spot purchase, which the matcher counts as a position. So the panel should show about 2 after the fix, not 1. Taking the open count from the venue's own snapshot is approved and booked as Phase 312.

## Measured
- Bybit: 971 to 2,100 executions a night, 6 to 13 s to read, inside the job's 240 s read budget and 300 s limit.
- The whole nightly job on PROD over 14 days, reading 25 hours: OKX 3.0 s on average and 3.9 s at most (42 jobs, 3 strategies), Bybit 8.7 s and 12.7 s (14 jobs, 1 strategy).
- Rate limits: Bybit allows 50 requests a second per account on `/v5/execution/list` and 600 per 5 seconds per IP (its v5 rate-limit page, read 2026-12-23). The client is throttled well below that, to one request per 100 ms on Bybit and one per 220 ms on OKX (`enableRateLimit` with the ccxt costs of the two endpoints). The OKX documentation page was cut off before that endpoint's limit, so the OKX figure is the client's own.
- Not measured: a Binance read. No live strategy is on Binance.
- Deribit is out of scope (D-08).
- 2,563 funding rows on two strategies. They were $3.01M of the $3.84M gross volume stored for the pending Bybit strategy.
- Every one of the 2,563 rows has a `funding_fees` row for the same strategy, symbol and time (PROD, 2026-12-23), and the same amount (both sums -1,160.22784084). The migration saves each whole row inside its settlement and deletes only what it saved; the rollback restores every column.
- OKX: 1,082 swap fills since 6 September, against the 10,000 one read can hold.
- No headline return, risk figure or MT5 figure reads fills. The panel, the admin review's trade counts and the wizard's trade gate do.

## PROOF-01, overview
Every neuter was made on a byte copy, restored with `cp`, and `cmp` was silent. 32 neuters, all RED.

| Neuter | RED line, named arm first |
|---|---|
| store Funding again | `test_a_funding_settlement_is_left_out_and_a_delivery_is_stored`, 1 failed |
| the migration: type, amount or time match dropped, delete without a copy, copy without a column | `bybit-funding-fills-delete-sql-exec`, 1 failed each |
| the venue filter of either reader | `test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last`, 1 failed each |
| an unreadable exchange counts every venue | `test_a_key_with_no_readable_exchange_stores_nothing`, 1 failed |
| ten neuters of the nightly store | `tests/test_nightly_fills.py`, 1 to 3 failed each |
| `okx_unknown_ctval` ignored | `test_nothing_is_stored_past_a_span_the_read_lost[okx-flags3-kept3]`, 1 failed, 15 passed |
| the reach clamp ignored | the same test, `[okx-flags1-kept1]` and `[binance-flags2-kept2]`, 2 failed, 14 passed |
| the re-read bound ignored | `test_a_recorded_unread_span_stops_the_store_until_a_sync_reads_it`, 1 failed, 15 passed |
| no Binance look-back | `test_binance_reads_back_past_the_daily_symbol_discovery`, 1 failed, 15 passed |
| the look-back without its floor | `test_the_binance_look_back_stays_inside_what_the_venue_serves[83]`, 2 failed, 16 passed |
| no OKX `load_markets` | `test_okx_markets_are_loaded_before_the_read_that_needs_the_contract_sizes`, 1 failed, 15 passed |
| no error for a never-synced strategy | `test_new_fills_of_a_never_synced_strategy_are_reported`, 1 failed, 15 passed |
| the panel's date, allowlist, sentence and cache key | `trade-stats`, `TradesAndPositionsPanel`, `page.public-cache-key`, RED each |

GREEN after the last restore: 18 passed in `test_nightly_fills.py`, 183 over the reconcile and worker files, mypy strict clean.

## After the deploy
Count the Bybit `Funding` fills on PROD. If any are left, run the migration's statement again.

## PROOF-01, verbatim
Each edit was made on a file with a byte copy beside it. The file was put back with `cp` and `cmp` was silent. Long lines are cut where the log cut them.

**1 funding skip (analytics-service/services/exchange.py)**
```
edit:    if exec_type == "Funding": => if False:
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_exchange.py -k funding_settlement_is_left_out
RED:     E       AssertionError: assert ['Trade', 'Fu...', 'Delivery'] == ['Trade', 'Delivery']
RED:     tests/test_exchange.py:6635: AssertionError
RED:     FAILED tests/test_exchange.py::TestBybitExecutionWindowWalk::test_a_funding_settlement_is_left_out_and_a_delivery_is_stored
RED:     1 failed, 221 deselected in 5.55s
```

**3a runner venue (analytics-service/services/analytics_runner.py)**
```
edit:    .eq("is_fill", True)\n                .eq("exchange", exchange), => .eq("is_fill", True),
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_trade_panels_writer.py -k current_venues
RED:     tests/test_trade_panels_writer.py:634: AssertionError
RED:     FAILED tests/test_trade_panels_writer.py::test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last
RED:     1 failed, 69 deselected in 5.14s
```

**3b matcher venue (analytics-service/services/position_reconstruction.py)**
```
edit:            if exchange is not None:\n =>         if False:\n
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_trade_panels_writer.py -k current_venues
RED:     tests/test_trade_panels_writer.py:637: AssertionError
RED:     FAILED tests/test_trade_panels_writer.py::test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last
RED:     1 failed, 69 deselected in 5.13s
```

**3c unreadable venue (analytics-service/services/analytics_runner.py)**
```
edit:            if not exchange:\n            raise RuntimeError(f"trade panels: the key of =>         if False:\n            raise RuntimeError(f"trade panels: the key of
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_trade_panels_writer.py -k no_readable_exchange
RED:     FAILED tests/test_trade_panels_writer.py::test_a_key_with_no_readable_exchange_stores_nothing
RED:     1 failed, 69 deselected in 5.10s
```

**4a store (analytics-service/services/job_worker.py)**
```
edit:            await _store_fills_since_last( =>         _ = (
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nightly_fills.py
RED:     E       AssertionError: assert {'last', 'other-venue'} == {'last', 'n1'...'other-venue'}
RED:     tests/test_nightly_fills.py:120: AssertionError
RED:     E       AssertionError: assert {'last'} == {'last', 'w1'}
RED:     3 failed, 6 passed in 5.17s
```

**4b start venue (analytics-service/services/trade_resume.py)**
```
edit:            if exchange is not None:\n =>         if False:\n
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nightly_fills.py
RED:     E       AssertionError: assert 1797809868871 == 1797550668871
RED:     tests/test_nightly_fills.py:119: AssertionError
RED:     FAILED tests/test_nightly_fills.py::test_the_nightly_job_stores_every_fill_since_the_last_stored_one
RED:     1 failed, 8 passed in 5.34s
```

**4c deadline (analytics-service/services/job_worker.py)**
```
edit:    if exc.reason != "deadline" or not stores_fills: => if True:
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nightly_fills.py
RED:     E       AssertionError: assert {'last'} == {'last', 'w1'}
RED:     tests/test_nightly_fills.py:140: AssertionError
RED:     FAILED tests/test_nightly_fills.py::test_a_bybit_read_stopped_by_its_budget_keeps_the_completed_windows_and_still_refuses
RED:     1 failed, 8 passed in 5.22s
```

**4d deadline refuses (analytics-service/services/job_worker.py)**
```
edit:        if bybit_stop is not None:\n        raise bybit_stop\n => (removed)
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nightly_fills.py
RED:     E       AssertionError: an incomplete read must not be reported as a finished reconcile
RED:     tests/test_nightly_fills.py:139: AssertionError
RED:     FAILED tests/test_nightly_fills.py::test_a_bybit_read_stopped_by_its_budget_keeps_the_completed_windows_and_still_refuses
RED:     1 failed, 8 passed in 5.16s
```

**4e truncated (analytics-service/services/job_worker.py)**
```
edit:        if dq_flags.get("binance_partial_symbols") or any( =>     if False and any(
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nightly_fills.py
RED:     E       AssertionError: assert {'last', 'new', 'old'} == {'last'}
RED:     tests/test_nightly_fills.py:164: AssertionError
RED:     2 failed, 7 passed in 5.18s
```

**4f read-through (analytics-service/services/job_worker.py)**
```
edit:    dated = [p for p in dated if type(through) => _ = [p for p in dated if type(through)
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nightly_fills.py
RED:     E       AssertionError: assert {'last', 'new', 'old'} == {'last', 'old'}
RED:     tests/test_nightly_fills.py:164: AssertionError
RED:     E       AssertionError: assert {'last', 'new', 'old'} == {'last'}
RED:     2 failed, 7 passed in 5.21s
```

**4g order (analytics-service/services/job_worker.py)**
```
edit:    for f in fills), key=lambda p: p[0]\n    ) => for f in fills), key=lambda p: 0\n    )
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nightly_fills.py
RED:     E       AssertionError: assert {'f0', 'f1', ...', 'f13', ...} == {'f100', 'f10..., 'f105', ...}
RED:     tests/test_nightly_fills.py:216: AssertionError
RED:     FAILED tests/test_nightly_fills.py::test_batches_are_written_oldest_first_so_a_failure_leaves_no_hole
RED:     1 failed, 8 passed in 5.25s
```

**4h diff window (analytics-service/services/job_worker.py)**
```
edit:    "reconcile") >= since\n    ] => "reconcile")\n    ]
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nightly_fills.py
RED:     E       AssertionError: assert ['n1', 'n2', 'last'] == ['n1']
RED:     tests/test_nightly_fills.py:122: AssertionError
RED:     FAILED tests/test_nightly_fills.py::test_the_nightly_job_stores_every_fill_since_the_last_stored_one
RED:     1 failed, 8 passed in 5.18s
```

**4i venues (analytics-service/services/job_worker.py)**
```
edit:    in ("binance", "okx", "bybit"): => in ("binance", "okx", "bybit", "deribit"):
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nightly_fills.py
RED:     E       AssertionError: assert 'new' not in {'last', 'new'}
RED:     tests/test_nightly_fills.py:186: AssertionError
RED:     FAILED tests/test_nightly_fills.py::test_the_read_and_the_table_stay_as_they_were[deribit]
RED:     1 failed, 8 passed in 5.19s
```

**4j no stored fill (analytics-service/services/job_worker.py)**
```
edit:                stores_fills = True\n            since_ms = last_fill_ms if since_ms is None else min(since_ms, last_fill_ms) =>             since_ms = last_fill_ms if since_ms is None else min(since_ms, last_fill_ms)\n        stores_fills = True
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nightly_fills.py
RED:     E       AssertionError: assert 'new' not in {'new'}
RED:     tests/test_nightly_fills.py:186: AssertionError
RED:     FAILED tests/test_nightly_fills.py::test_the_read_and_the_table_stay_as_they_were[no-stored-fill]
RED:     1 failed, 8 passed in 5.18s
```

**5a writer (analytics-service/services/analytics_runner.py)**
```
edit:    "last_fill_at": fills[-1].get => "last_fill_at": fills[0].get
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_trade_panels_writer.py -k current_venues
RED:     E       AssertionError: assert '2024-03-01T10:00:00+00:00' == '2024-03-02T10:00:00+00:00'
RED:     tests/test_trade_panels_writer.py:640: AssertionError
RED:     FAILED tests/test_trade_panels_writer.py::test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last
RED:     1 failed, 69 deselected in 5.52s
```

**5b allowlist (analytics-service/services/analytics_runner.py)**
```
edit:        "first_fill_at", "last_fill_at",\n}) => })
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_trade_panels_writer.py -k current_venues or allowlist
RED:     E       AssertionError: assert frozenset({'a...me_pct', ...}) == {'avg_duratio...ume_pct', ...}
RED:     tests/test_trade_panels_writer.py:616: AssertionError
RED:     FAILED tests/test_trade_panels_writer.py::test_allowlist_python_set_equals_the_frozen_typescript_list
RED:     2 failed, 1 passed, 67 deselected in 5.29s
```

**5c parser (src/lib/factsheet/trade-stats.ts)**
```
edit:    !Number.isNaN(Date.parse(v)) => true
command: npx vitest run src/lib/factsheet/trade-stats.test.ts --maxWorkers=2
RED:     ❯ |jsdom| src/lib/factsheet/trade-stats.test.ts (14 tests | 1 failed) 8ms
RED:     Test Files  1 failed (1)
RED:     Tests  1 failed | 13 passed (14)
RED:     AssertionError: expected 'soon' to be null
```

**5d panel (src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx)**
```
edit:    {stats?.last_fill_at\n => {false\n
command: npx vitest run src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx --maxWorkers=2
RED:     ❯ |jsdom| src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx (36 tests | 1 failed) 6191ms
RED:     Test Files  1 failed (1)
RED:     Tests  1 failed | 35 passed (36)
RED:     AssertionError: expected 'Trades & positionsHideTrade statistic…' to contain 'Computed from the strategy\'s trades …'
```

**5e no-field line (src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx)**
```
edit:    strategy's stored trades. => strategy's trades over the whole record.
command: npx vitest run src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx --maxWorkers=2
RED:     ❯ |jsdom| src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx (36 tests | 1 failed) 6275ms
RED:     Test Files  1 failed (1)
RED:     Tests  1 failed | 35 passed (36)
RED:     AssertionError: expected 'Trades & positionsHideTrade statistic…' to contain 'Computed from the strategy\'s stored …'
```

**5f cache key (src/app/factsheet/[id]/v2/page.tsx)**
```
edit:    ["factsheet-v2-payload-v37" => ["factsheet-v2-payload-v35"
command: npx vitest run src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx --maxWorkers=2
RED:     ❯ |jsdom| src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx (25 tests | 4 failed) 165ms
RED:     Test Files  1 failed (1)
RED:     Tests  4 failed | 21 passed (25)
RED:     AssertionError: expected 'factsheet-v2-payload-v35' to be 'factsheet-v2-payload-v37' // Object.is equality
```

**nightly store (analytics-service/services/job_worker.py)**
```
edit:    "okx_unknown_ctval") => "zzz")
command: cd analytics-service && python -m pytest -q --no-cov tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[okx-flags3-kept3]
RED:     1 failed, 15 passed in 5.88s
```

**nightly store (analytics-service/services/job_worker.py)**
```
edit:    key.endswith("_fills_reach_clamped") => False
command: cd analytics-service && python -m pytest -q --no-cov tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[okx-flags1-kept1]
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[binance-flags2-kept2]
RED:     2 failed, 14 passed in 5.82s
```

**nightly store (analytics-service/services/job_worker.py)**
```
edit:    if reread_from is not None: => if False:
command: cd analytics-service && python -m pytest -q --no-cov tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_a_recorded_unread_span_stops_the_store_until_a_sync_reads_it
RED:     1 failed, 15 passed in 5.72s
```

**nightly store (analytics-service/services/job_worker.py)**
```
edit:    last_fill_ms -= 3 * 86_400_000 => pass
command: cd analytics-service && python -m pytest -q --no-cov tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_binance_reads_back_past_the_daily_symbol_discovery
RED:     1 failed, 15 passed in 6.37s
```

**nightly store (analytics-service/services/job_worker.py)**
```
edit:    await ctx.exchange.load_markets() => pass
command: cd analytics-service && python -m pytest -q --no-cov tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_okx_markets_are_loaded_before_the_read_that_needs_the_contract_sizes
RED:     1 failed, 15 passed in 5.91s
```

**nightly store (analytics-service/services/job_worker.py)**
```
edit:    if never_synced and exchange_fills: => if False:
command: cd analytics-service && python -m pytest -q --no-cov tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_new_fills_of_a_never_synced_strategy_are_reported
RED:     1 failed, 15 passed in 5.87s
```

**look-back floor (analytics-service/services/job_worker.py)**
```
edit:    max(last_fill_ms - 3 * 86_400_000, floor_ms) => last_fill_ms - 3 * 86_400_000
command: cd analytics-service && python -m pytest -q --no-cov tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_the_binance_look_back_stays_inside_what_the_venue_serves[83]
RED:     FAILED tests/test_nightly_fills.py::test_the_binance_look_back_stays_inside_what_the_venue_serves[84.5]
RED:     2 failed, 16 passed in 5.22s
```

**funding migration (supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql)**
```
edit:    AND t.raw_data ->> 'execType' = 'Funding' => (removed)
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
RED:     ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
RED:     FAIL |jsdom| src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts > moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column
RED:     AssertionError: expected 'f|(458590d7-73b4-4d6d-87a4-9e09e12c82…' to be 'f|(458590d7-73b4-4d6d-87a4-9e09e12c82…' // Object.is equality
```

**funding migration (supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql)**
```
edit:    AND f.amount = -t.fee => (removed)
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
RED:     ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
RED:     FAIL |jsdom| src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts > moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column
RED:     AssertionError: expected [ 'bybit-daily-row', …(7) ] to deeply equal [ 'bybit-daily-row', …(8) ]
RED:     Tests 1 failed (1)
```

**funding migration (supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql)**
```
edit:    AND f."timestamp" = t."timestamp" => (removed)
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
RED:     ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
RED:     FAIL |jsdom| src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts > moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column
RED:     AssertionError: expected [ 'bybit-daily-row', …(7) ] to deeply equal [ 'bybit-daily-row', …(8) ]
RED:     Tests 1 failed (1)
```

**funding migration (supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql)**
```
edit:    USING saved WHERE t.id = saved.id => WHERE t.exchange = 'bybit' AND t.is_fill AND t.raw_data ->> 'execType' = 'Funding'
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
RED:     ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
RED:     FAIL |jsdom| src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts > moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column
RED:     AssertionError: expected [ 'bybit-daily-row', …(5) ] to deeply equal [ 'bybit-daily-row', …(8) ]
```

**funding migration (supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql)**
```
edit:    'stored_as_fill', to_jsonb(t) => 'stored_as_fill', to_jsonb(t) - 'exchange_order_id'
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
RED:     ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
RED:     FAIL |jsdom| src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts > moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column
RED:     AssertionError: expected 'f|(600f666d-f6d6-4006-abf0-e21cbca03f…' to be 'f|(600f666d-f6d6-4006-abf0-e21cbca03f…' // Object.is equality
RED:     Tests 1 failed (1)
```

**After the last restore**
```
GREEN:   ['-q', '-p', 'no:cacheprovider', 'tests/test_exchange.py', '-k', 'funding_settlement_is_left_out'] ['1 passed, 221 deselected in 5.42s']
GREEN:   ['-q', '-p', 'no:cacheprovider', 'tests/test_trade_panels_writer.py', '-k', 'current_venues'] ['1 passed, 69 deselected in 5.14s']
GREEN:   ['-q', '-p', 'no:cacheprovider', 'tests/test_trade_panels_writer.py', '-k', 'no_readable_exchange'] ['1 passed, 69 deselected in 5.21s']
GREEN:   ['-q', '-p', 'no:cacheprovider', 'tests/test_nightly_fills.py'] ['9 passed in 5.13s']
GREEN:   ['-q', '-p', 'no:cacheprovider', 'tests/test_trade_panels_writer.py', '-k', 'current_venues or allowlist'] ['3 passed, 67 deselected in 5.01s']
GREEN:   ['src/lib/factsheet/trade-stats.test.ts'] ['Tests  14 passed (14)']
GREEN:   ['src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx'] ['Tests  36 passed (36)']
GREEN:   ['src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx'] ['Tests  25 passed (25)']
command: cd analytics-service && python -m pytest -q --no-cov tests/test_nightly_fills.py
GREEN:   18 passed in 5.16s
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
GREEN:   Tests  1 passed (1)
```
