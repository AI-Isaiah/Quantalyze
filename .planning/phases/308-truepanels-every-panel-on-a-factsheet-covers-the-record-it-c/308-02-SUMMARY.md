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
## After the deploy
Count the Bybit `Funding` fills on PROD. If any are left, run the migration's statement again.

## PROOF-01
33 neuters, all RED, run on 2026-12-23 at `ee9c85319`. Each command was GREEN before the edit. The edit was made with a byte copy beside the file, the file was put back from it and compared equal, and the GREEN line is from a run after the last restore. Lines longer than 260 characters are cut.

**1 funding skip** (`analytics-service/services/exchange.py`)
```
edit:    if exec_type == "Funding":
      => if False:
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_exchange.py -k funding_settlement_is_left_out
RED:     FAILED tests/test_exchange.py::TestBybitExecutionWindowWalk::test_a_funding_settlement_is_left_out_and_a_delivery_is_stored
RED:     E       AssertionError: assert ['Trade', 'Fu...', 'Delivery'] == ['Trade', 'Delivery']
RED:     1 failed, 221 deselected in 5.60s
GREEN:   1 passed, 221 deselected in 5.96s
```

**3a runner venue** (`analytics-service/services/analytics_runner.py`)
```
edit:    .eq("is_fill", True)\n                .eq("exchange", exchange),
      => .eq("is_fill", True),
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_trade_panels_writer.py -k current_venues
RED:     FAILED tests/test_trade_panels_writer.py::test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last
RED:     E       assert 4 == 2
RED:     1 failed, 69 deselected in 5.12s
GREEN:   1 passed, 69 deselected in 5.16s
```

**3b matcher venue** (`analytics-service/services/position_reconstruction.py`)
```
edit:            if exchange is not None:\n
      =>         if False:\n
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_trade_panels_writer.py -k current_venues
RED:     FAILED tests/test_trade_panels_writer.py::test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last
RED:     E       assert (2, 1) == (1, 0)
RED:     1 failed, 69 deselected in 5.11s
GREEN:   1 passed, 69 deselected in 5.16s
```

**3c unreadable venue** (`analytics-service/services/analytics_runner.py`)
```
edit:            if not exchange:\n            raise RuntimeError(f"trade panels: the key of
      =>         if False:\n            raise RuntimeError(f"trade panels: the key of
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_trade_panels_writer.py -k no_readable_exchange
RED:     FAILED tests/test_trade_panels_writer.py::test_a_key_with_no_readable_exchange_stores_nothing
RED:     E       KeyError: 'position_metrics_error'
RED:     1 failed, 69 deselected in 5.18s
GREEN:   1 passed, 69 deselected in 5.19s
```

**4a store** (`analytics-service/services/job_worker.py`)
```
edit:            await _store_fills_since_last(
      =>         _ = (
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_the_nightly_job_stores_every_fill_since_the_last_stored_one
RED:     FAILED tests/test_nightly_fills.py::test_a_bybit_read_stopped_by_its_budget_keeps_the_completed_windows_and_still_refuses
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[binance-flags5-kept5]
RED:     FAILED tests/test_nightly_fills.py::test_okx_markets_are_loaded_before_the_read_that_needs_the_contract_sizes
RED:     E       AssertionError: assert {'last', 'other-venue'} == {'last', 'n1'...'other-venue'}
RED:     E       AssertionError: assert {'last'} == {'last', 'w1'}
RED:     4 failed, 14 passed in 5.17s
GREEN:   18 passed in 5.20s
```

**4b start venue** (`analytics-service/services/trade_resume.py`)
```
edit:            if exchange is not None:\n
      =>         if False:\n
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_the_nightly_job_stores_every_fill_since_the_last_stored_one
RED:     E       AssertionError: assert 1797822743011 == 1797563543011
RED:     1 failed, 17 passed in 5.15s
GREEN:   18 passed in 5.20s
```

**4c deadline** (`analytics-service/services/job_worker.py`)
```
edit:    if exc.reason != "deadline" or not stores_fills:
      => if True:
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_a_bybit_read_stopped_by_its_budget_keeps_the_completed_windows_and_still_refuses
RED:     E       AssertionError: assert {'last'} == {'last', 'w1'}
RED:     1 failed, 17 passed in 5.21s
GREEN:   18 passed in 5.20s
```

**4d deadline refuses** (`analytics-service/services/job_worker.py`)
```
edit:        if bybit_stop is not None:\n        raise bybit_stop\n
      => (removed)
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_a_bybit_read_stopped_by_its_budget_keeps_the_completed_windows_and_still_refuses
RED:     E       AssertionError: an incomplete read must not be reported as a finished reconcile
RED:     E       assert DispatchResult(outcome=<DispatchOutcome.DONE: 'done'>, error_message=None, error_kind=None, trade_count=None) is BybitTradeWindowIncomplete('Bybit trade read refused: the read budget passed before the walk
RED:     1 failed, 17 passed in 5.20s
GREEN:   18 passed in 5.20s
```

**4f read-through** (`analytics-service/services/job_worker.py`)
```
edit:    dated = [p for p in dated if type(through)
      => _ = [p for p in dated if type(through)
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[binance-flags5-kept5]
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[binance-flags6-kept6]
RED:     E       AssertionError: assert {'last', 'new', 'old'} == {'last', 'old'}
RED:     E       AssertionError: assert {'last', 'new', 'old'} == {'last'}
RED:     2 failed, 16 passed in 5.12s
GREEN:   18 passed in 5.20s
```

**4g order** (`analytics-service/services/job_worker.py`)
```
edit:    for f in fills), key=lambda p: p[0]\n    )
      => for f in fills), key=lambda p: 0\n    )
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_batches_are_written_oldest_first_so_a_failure_leaves_no_hole
RED:     E       AssertionError: assert {'f0', 'f1', ...', 'f13', ...} == {'f100', 'f10..., 'f105', ...}
RED:     1 failed, 17 passed in 5.15s
GREEN:   18 passed in 5.20s
```

**4h diff window** (`analytics-service/services/job_worker.py`)
```
edit:    "reconcile") >= since\n    ]
      => "reconcile")\n    ]
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_the_nightly_job_stores_every_fill_since_the_last_stored_one
RED:     E       AssertionError: assert ['n1', 'n2', 'last'] == ['n1']
RED:     1 failed, 17 passed in 5.24s
GREEN:   18 passed in 5.20s
```

**4i venues** (`analytics-service/services/job_worker.py`)
```
edit:    in ("binance", "okx", "bybit"):
      => in ("binance", "okx", "bybit", "deribit"):
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_the_read_and_the_table_stay_as_they_were[deribit]
RED:     E       AssertionError: assert 'new' not in {'last', 'new'}
RED:     1 failed, 17 passed in 5.21s
GREEN:   18 passed in 5.20s
```

**5a writer** (`analytics-service/services/analytics_runner.py`)
```
edit:    "last_fill_at": fills[-1].get
      => "last_fill_at": fills[0].get
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_trade_panels_writer.py -k current_venues
RED:     FAILED tests/test_trade_panels_writer.py::test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last
RED:     E       AssertionError: assert '2024-03-01T10:00:00+00:00' == '2024-03-02T10:00:00+00:00'
RED:     1 failed, 69 deselected in 5.20s
GREEN:   1 passed, 69 deselected in 5.16s
```

**5b allowlist** (`analytics-service/services/analytics_runner.py`)
```
edit:        "first_fill_at", "last_fill_at",\n})
      => })
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_trade_panels_writer.py -k 'current_venues or allowlist'
RED:     FAILED tests/test_trade_panels_writer.py::test_allowlist_python_set_equals_the_frozen_typescript_list
RED:     FAILED tests/test_trade_panels_writer.py::test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last
RED:     E       AssertionError: assert frozenset({'a...me_pct', ...}) == {'avg_duratio...ume_pct', ...}
RED:     E       KeyError: 'first_fill_at'
RED:     2 failed, 1 passed, 67 deselected in 5.12s
GREEN:   3 passed, 67 deselected in 5.19s
```

**5c parser** (`src/lib/factsheet/trade-stats.ts`)
```
edit:    !Number.isNaN(Date.parse(v))
      => true
command: npx vitest run src/lib/factsheet/trade-stats.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/trade-stats.test.ts > parseTradeStats: malformed figures read null, never a guess > keeps the first and last fill instants, and reads anything that is not a date as null
RED:     AssertionError: expected 'soon' to be null
RED:     Tests  1 failed | 13 passed (14)
GREEN:   Tests  14 passed (14)
```

**5d panel** (`src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx`)
```
edit:    {stats?.last_fill_at\n
      => {false\n
command: npx vitest run 'src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx > the Trades & positions section mounts inside Advanced (283-02 tracer) > names the day of the last fill the figures were computed from
RED:     AssertionError: expected 'Trades & positionsHideTrade statistic…' to contain 'Computed from the strategy\'s trades …'
RED:     Tests  1 failed | 35 passed (36)
GREEN:   Tests  36 passed (36)
```

**5e no-field line** (`src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx`)
```
edit:    strategy's stored trades.
      => strategy's trades over the whole record.
command: npx vitest run 'src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx > the Trades & positions section mounts inside Advanced (283-02 tracer) > a row stored before the field makes no claim about how far the trades reach
RED:     AssertionError: expected 'Trades & positionsHideTrade statistic…' to contain 'Computed from the strategy\'s stored …'
RED:     Tests  1 failed | 35 passed (36)
GREEN:   Tests  36 passed (36)
```

**5f cache key** (`src/app/factsheet/[id]/v2/page.tsx`)
```
edit:    ["factsheet-v2-payload-v37"
      => ["factsheet-v2-payload-v35"
command: npx vitest run 'src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx > WR-02 — the public factsheet cache is keyed by the analytics run it was built from > KEY SHAPE: the key is the shape version, the id, computed_at, the two trade-fact members and computati
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx > 167.1.2.2.2 plan 10 - a tick or a provenance write that leaves computed_at alone still refreshes the page > the key carries the raw stamp and a short fingerprint, never the provenance JSO
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx > 166.3.1 D-05 - the key's last member is the row's computation_status > KEY SHAPE edge: a row whose analytics embed carries no status keys on the sentinel "none", never on undefined
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx > 237 CACHE-03 - a failed BTC price read is rendered, never stored > GOOD-AFTER-BAD: request 1's failed read has no USD view; request 2 under the same key rebuilds and carries one
RED:     AssertionError: expected [ Array(1) ] to deeply equal [ Array(1) ]
RED:     AssertionError: expected [ 'factsheet-v2-payload-v35', …(4) ] to deeply equal [ 'factsheet-v2-payload-v37', …(4) ]
RED:     Tests  4 failed | 21 passed (25)
GREEN:   Tests  25 passed (25)
```

**4e lost span** (`analytics-service/services/job_worker.py`)
```
edit:                or key.startswith("sync_truncated_")\n
      => (removed)
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[okx-flags0-kept0]
RED:     E       AssertionError: assert {'last', 'new', 'old'} == {'last'}
RED:     1 failed, 17 passed in 6.04s
GREEN:   18 passed in 5.20s
```

**4e lost Binance symbol** (`analytics-service/services/job_worker.py`)
```
edit:    key in ("binance_partial_symbols", "okx_unknown_ctval")
      => key in ("okx_unknown_ctval",)
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[binance-flags4-kept4]
RED:     E       AssertionError: assert {'last', 'new', 'old'} == {'last'}
RED:     1 failed, 17 passed in 5.27s
GREEN:   18 passed in 5.20s
```

**4j no stored fill** (`analytics-service/services/job_worker.py`)
```
edit:            elif last_fill_ms is not None and reread_err is None:\n            stores_fills = True\n
      =>         elif reread_err is None:\n            stores_fills = True\n            last_fill_ms = last_fill_ms or since_ms or 0\n
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_the_read_and_the_table_stay_as_they_were[no-stored-fill]
RED:     E       AssertionError: assert 'new' not in {'new'}
RED:     1 failed, 17 passed in 5.79s
GREEN:   18 passed in 5.20s
```

**unknown contract size** (`analytics-service/services/job_worker.py`)
```
edit:    "okx_unknown_ctval")
      => "zzz")
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[okx-flags3-kept3]
RED:     E       AssertionError: assert {'last', 'new', 'old'} == {'last'}
RED:     1 failed, 17 passed in 5.16s
GREEN:   18 passed in 5.20s
```

**venue reach** (`analytics-service/services/job_worker.py`)
```
edit:                or key.endswith("_fills_reach_clamped")\n
      => (removed)
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[okx-flags1-kept1]
RED:     FAILED tests/test_nightly_fills.py::test_nothing_is_stored_past_a_span_the_read_lost[binance-flags2-kept2]
RED:     E       AssertionError: assert {'last', 'new', 'old'} == {'last'}
RED:     2 failed, 16 passed in 5.16s
GREEN:   18 passed in 5.20s
```

**re-read bound** (`analytics-service/services/job_worker.py`)
```
edit:            if reread_from is not None:\n            logger.error(
      =>         if False:\n            logger.error(
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_a_recorded_unread_span_stops_the_store_until_a_sync_reads_it
RED:     E       AssertionError: assert {'last', 'new'} == {'last'}
RED:     1 failed, 17 passed in 5.16s
GREEN:   18 passed in 5.20s
```

**Binance look-back** (`analytics-service/services/job_worker.py`)
```
edit:    max(last_fill_ms - 3 * 86_400_000, floor_ms)
      => last_fill_ms
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_binance_reads_back_past_the_daily_symbol_discovery
RED:     E       assert 1797909587755 <= (1797988787723 - (2 * 86400000))
RED:     1 failed, 17 passed in 5.17s
GREEN:   18 passed in 5.20s
```

**look-back floor** (`analytics-service/services/job_worker.py`)
```
edit:    max(last_fill_ms - 3 * 86_400_000, floor_ms)
      => last_fill_ms - 3 * 86_400_000
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_the_binance_look_back_stays_inside_what_the_venue_serves[83]
RED:     FAILED tests/test_nightly_fills.py::test_the_binance_look_back_stays_inside_what_the_venue_serves[84.5]
RED:     E       assert 1790565593479 > (1790651993.479176 * 1000)
RED:     E       assert 1790435993479 > (1790651993.479176 * 1000)
RED:     2 failed, 16 passed in 5.11s
GREEN:   18 passed in 5.20s
```

**OKX contract sizes** (`analytics-service/services/job_worker.py`)
```
edit:                    await okx_client.load_markets()\n            except TypeError
      =>                 pass\n            except TypeError
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_okx_markets_are_loaded_before_the_read_that_needs_the_contract_sizes
RED:     E           AssertionError: Expected load_markets to have been awaited once. Awaited 0 times.
RED:     E       AssertionError: Expected load_markets to have been awaited once. Awaited 0 times.
RED:     1 failed, 17 passed in 5.18s
GREEN:   18 passed in 5.20s
```

**never synced** (`analytics-service/services/job_worker.py`)
```
edit:        if never_synced and exchange_fills:\n
      =>     if False:\n
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nightly_fills.py
RED:     FAILED tests/test_nightly_fills.py::test_new_fills_of_a_never_synced_strategy_are_reported
RED:     E       assert False
RED:     1 failed, 17 passed in 5.23s
GREEN:   18 passed in 5.20s
```

**migration: type** (`supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql`)
```
edit:         AND t.raw_data ->> 'execType' = 'Funding'\n
      => (removed)
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts > moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column
RED:     AssertionError: expected 'f|(db9766ee-1066-4ea9-a8f9-2d07997055…' to be 'f|(db9766ee-1066-4ea9-a8f9-2d07997055…' // Object.is equality
RED:     Tests  1 failed (1)
GREEN:   Tests  1 passed (1)
```

**migration: amount** (`supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql`)
```
edit:         AND f.amount = -t.fee\n
      => (removed)
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts > moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column
RED:     AssertionError: expected [ 'bybit-daily-row', …(7) ] to deeply equal [ 'bybit-daily-row', …(8) ]
RED:     Tests  1 failed (1)
GREEN:   Tests  1 passed (1)
```

**migration: time** (`supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql`)
```
edit:         AND f."timestamp" = t."timestamp"\n
      => (removed)
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts > moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column
RED:     AssertionError: expected [ 'bybit-daily-row', …(7) ] to deeply equal [ 'bybit-daily-row', …(8) ]
RED:     Tests  1 failed (1)
GREEN:   Tests  1 passed (1)
```

**migration: only saved rows** (`supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql`)
```
edit:     USING saved\n WHERE t.id = saved.id
      =>  WHERE t.exchange = 'bybit' AND t.is_fill AND t.raw_data ->> 'execType' = 'Funding'
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts > moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column
RED:     AssertionError: expected [ 'bybit-daily-row', …(5) ] to deeply equal [ 'bybit-daily-row', …(8) ]
RED:     Tests  1 failed (1)
GREEN:   Tests  1 passed (1)
```

**migration: whole row saved** (`supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql`)
```
edit:    to_jsonb(t))
      => to_jsonb(t) - 'exchange_order_id')
command: npx vitest run src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/__tests__/bybit-funding-fills-delete-sql-exec.test.ts > moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column
RED:     AssertionError: expected 'f|(2372a8ba-b930-4de3-b516-9524b43d10…' to be 'f|(2372a8ba-b930-4de3-b516-9524b43d10…' // Object.is equality
RED:     Tests  1 failed (1)
GREEN:   Tests  1 passed (1)
```
