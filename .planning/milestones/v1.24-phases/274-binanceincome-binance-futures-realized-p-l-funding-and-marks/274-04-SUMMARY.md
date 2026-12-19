---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
plan: 04
subsystem: analytics-service
tags: [binance, funding, income, walker, proof-01]
status: complete

requires: [274-01]
provides:
  - fetch_funding_binance on walk_binance_income (FUNDING_FEE) through fapiprivate_get_income, from the shared 85-day UTC start
  - a walker ceiling surfaces as FundingFetchCeilingExceeded (from BinanceIncomeCeilingExceeded)
  - scrubbed failure logging (class name plus scrub_freeform_string text)
affects: [274-06, 274-07]

actuals:
  tokens: 7700
  tasks: 3
  commits: 3
plan_head_before: 3d8eb6347b3c62664a68c0cedbfb8b5ab1cee0ca
plan_head_after: d065a2b9388e5500fad5e3af9d67663bdda84c92

tech-stack:
  added: []
  patterns:
    - "clock and monotonic read through the module at call time (import services.exchange as _exchange)"
    - "spec'd exchange mock (MagicMock(spec=ccxt.async_support.binance)) exposing only the real method name"

key-files:
  created: []
  modified:
    - analytics-service/services/funding_fetch.py
    - analytics-service/tests/test_funding_fetch.py
    - analytics-service/tests/test_job_worker_sync_funding.py

key-decisions:
  - "Funding passes deadline=math.inf: neither caller gives the read a deadline (the derive bounds it with asyncio.wait_for), so BinanceIncomeDeadlineReached cannot arise and is not caught"
  - "BinanceIncomeCeilingExceeded is re-raised as FundingFetchCeilingExceeded with a static message and from exc"
  - "BINANCE_PAGE_SIZE deleted: grep after the change finds no reader in services/, scripts/ or tests/; MAX_PAGES stays for OKX and Bybit"

requirements-completed: [VDATA-01]
---

# Phase 274 Plan 04: Binance funding on the income walker Summary

Binance funding is read through `fapiprivate_get_income` (the name ccxt 4.5.89 really has) with `walk_binance_income`, starting on the same UTC day as realized P&L, deduplicated by (`tranId`, `incomeType`), refusing by name when a window cannot be read whole, and logging failures without the signed URL.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 (tracer) | 6b50553e1 | feat(274-04): Binance funding on the income window walk through fapiprivate_get_income |
| 2 | e7289a0a1 | test(274-04): Binance funding tests on the window-honouring fake with a pinned clock |
| 3 | d065a2b93 | test(274-04): sync-funding mock carries the real ccxt method name |

## What changed

- `services/funding_fetch.py`: `fetch_funding_binance` reads `exchange.fapiprivate_get_income` via `walk_binance_income(income_types=("FUNDING_FEE",), start_ms=binance_income_walk_start_ms(_exchange._now_ms(), since_ms), now_ms=read_now, deadline=math.inf, monotonic=_exchange._monotonic)`. The per-row `_normalize_funding_row`, the dropped-row WARNING, `_raise_if_malformed` and the `on_malformed` contract are unchanged. `except BinanceIncomeCeilingExceeded` logs reason and completed-row count then raises `FundingFetchCeilingExceeded` from it. `except Exception` logs `type(exc).__name__` and `scrub_freeform_string(str(exc))` then bare `raise`. Docstrings and the `_RAW_DATA_WHITELIST` comment name the real method. OKX and Bybit fetchers are byte-identical.
- `tests/test_funding_fetch.py`: a module autouse fixture pins `services.exchange._now_ms` to NOW_MS; every Binance funding test builds its exchange from `BinanceIncomeVenue` through `_binance_exchange` (a `MagicMock(spec=ccxt.async_support.binance)` exposing only `fapiprivate_get_income`), dated as an offset from `REACH_START_MS`. The pagination test became `test_funding_window_holding_more_rows_than_the_limit_is_bisected_and_read_whole` (ascending, descending, shuffled); the full-final-page ceiling test became the one-millisecond-window and spent-request-cap arms; the short-final-page test became a short-reply counter-test. New arms: tracer, two clamp arms, repeated funding row is one row, failed request never logs the signature. The defence-in-depth `incomeType` test uses a venue that ignores the filter (the fake honours it, so a plain fake could not exercise that branch).
- `tests/test_job_worker_sync_funding.py`: one rename of the income endpoint assignment.

## PROOF-01 transcripts

Backups: `cp` of `services/funding_fetch.py` and `services/binance_income.py` to the session scratchpad, restored with `cp`, checked with `cmp` (exit 0, `CMP_OK` printed).

### N18 (tracer, pre-fix code)

- Edit: none. The three new arms were added to `tests/test_funding_fetch.py` and run against the UNMODIFIED `services/funding_fetch.py`.
- Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_funding_fetch.py -k "real_method or clamp or shared_start or reach" -q --no-cov -p no:cacheprovider`
- RED (first failing line, named arm first):
  - `FAILED tests/test_funding_fetch.py::TestFetchFundingBinance::test_reads_through_the_real_method_from_the_shared_walk_start`
  - `E               AttributeError: Mock object has no attribute 'fapiPrivate_get_income'`
  - (the unmodified fetcher also logged `Binance funding fetch failed page 0 for strategy ...: Mock object has no attribute 'fapiPrivate_get_income'` and re-raised); `3 failed, 78 deselected`
- GREEN after the fix: `3 passed, 78 deselected in 4.78s`

### N19 (ceiling mapping)

- Edit, `services/funding_fetch.py`, in the `except BinanceIncomeCeilingExceeded` handler: replaced `raise FundingFetchCeilingExceeded("Binance funding_fetch window walk could not read a window completely") from exc` with `data = exc.completed_rows` (return the walker's completed prefix instead of raising).
- Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_funding_fetch.py -q --no-cov -p no:cacheprovider`
- RED:
  - `FAILED tests/test_funding_fetch.py::TestFundingFetchCeilingExceeded::test_binance_raises_when_one_millisecond_window_is_still_a_full_page`
  - `FAILED tests/test_funding_fetch.py::TestFundingFetchCeilingExceeded::test_binance_raises_when_a_window_spends_its_request_cap`
  - `2 failed, 84 passed in 5.52s`
- Restore: `cp` back, `cmp` printed `CMP_OK`.
- GREEN: `86 passed in 4.96s`

### N6f (funding dedupe)

- Edit, `services/binance_income.py`: replaced the `for row in window_rows: key = _dedupe_key(row) ...` dedupe pass with `joined.extend(window_rows)`.
- Command: same as N19.
- RED:
  - `FAILED tests/test_funding_fetch.py::TestFetchFundingBinance::test_a_repeated_funding_row_is_one_row`
  - `FAILED tests/test_funding_fetch.py::TestDroppedRowCounter::test_binance_logs_dropped_count` (a second arm that also bites: its unparseable-time row is served in every window and, undeduped, is counted once per window)
  - `2 failed, 84 passed in 5.18s`
- Restore: `cp` back, `cmp` printed `CMP_OK`.
- GREEN: `86 passed in 6.62s`

### N20 (scrubbed log)

- Edit, `services/funding_fetch.py`, in the `except Exception` handler: `scrub_freeform_string(str(exc))` replaced by `str(exc)`.
- Command: same as N19.
- RED:
  - `FAILED tests/test_funding_fetch.py::TestFetchFundingBinance::test_a_failed_request_logs_the_class_and_scrubbed_text_never_the_signature`
  - the captured line shows the full `signature=` hex in the log message; `1 failed, 85 passed in 5.17s`
- Restore: `cp` back, `cmp` printed `CMP_OK`.
- GREEN: `86 passed in 6.62s` (the run after the N6f restore, which also restored `funding_fetch.py` earlier; `funding_fetch.py` cmp clean before N6f)

## Verification

- Touched set: `tests/test_funding_fetch.py tests/test_job_worker_sync_funding.py tests/test_derive_broker_dailies_dualmode.py tests/test_okx_reach_guard.py -n 4`: `236 passed, 71 warnings in 14.42s`.
- Full analytics suite (`-n auto --dist loadgroup`): `18613 passed, 104 skipped, 2 xfailed, 959 warnings in 176.85s (0:02:56)`. No failure anywhere, so nothing to report (`test_smoothed_composite_budget_overrun_degrades` passed).
- mypy strict (the plan's command): `Success: no issues found in 152 source files`.
- `grep -a "fapiPrivate" analytics-service/tests/test_funding_fetch.py`: 0 hits (the mixed-case name appears nowhere in the file, so plan 274-07's whole-name scan is clean here).

## Deviations from Plan

**1. [Acceptance count, not a behaviour change] `grep -c "fapiprivate_get_income" tests/test_funding_fetch.py` is 5, not >= 15.** The plan counted one literal assignment per Binance site. The rewrite routes every Binance site through the two helpers `_binance_exchange` and `_binance_exchange_calling`, which assign `fapiprivate_get_income` once each. The criterion's intent (no Binance mock carries a name ccxt lacks) holds and is stronger: the helper builds `MagicMock(spec=ccxt.async_support.binance)`, which raises on any other spelling. 26 call sites use the helpers.

**2. [Rule 1 area, test design] The defence-in-depth `incomeType` test uses a hand-written venue that ignores the filter.** `BinanceIncomeVenue` filters by `incomeType` as the real endpoint does, so a REALIZED_PNL row could never reach the fetcher through it.

**3. [Scope] `BINANCE_PAGE_SIZE` deleted** (plan allowed it on a clean grep): readers were only the two old ceiling tests, now flipped. The `MAX_PAGES` comment was updated to say Binance funding is no longer a page loop, and the `FundingFetchCeilingExceeded` docstring now names the Binance walk ceilings in place of "full final page + advancing last_seen_ts".

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema; the only trust-boundary change is that the failure log now carries scrubbed text (T-274-13 mitigated, N20).

## Threat model dispositions

- T-274-11 (duplicate funding double counted): mitigated by the walker dedupe, `test_a_repeated_funding_row_is_one_row`, N6f.
- T-274-12 (truncated funding read treated as complete): mitigated by the ceiling mapping, the two ceiling arms, N19.
- T-274-13 (raw exception with the signed URL logged): mitigated, `test_a_failed_request_logs_the_class_and_scrubbed_text_never_the_signature`, N20.

## CHANGELOG themes for the ship (the orchestrator writes it)

- `### Fixed`: Binance funding reaches the derive through `fapiprivate_get_income` from the same 85-day UTC start as realized P&L, deduplicated; a window the walk cannot read whole refuses by name.
- `### Security`: the Binance funding failure log carries the exception class and scrubbed text only, never the raw exception (signed URL).
- `### Tests`: Binance funding tests rewritten onto the window-honouring fake with a pinned clock and a spec'd exchange; the order-dependent pagination and page-count ceiling contracts replaced.
- `### Removed`: `BINANCE_PAGE_SIZE` in `services/funding_fetch.py`.

## Self-Check: PASSED

- Files modified exist: `analytics-service/services/funding_fetch.py`, `analytics-service/tests/test_funding_fetch.py`, `analytics-service/tests/test_job_worker_sync_funding.py`.
- Commits `6b50553e1`, `e7289a0a1`, `d065a2b93` are ancestors of HEAD on `worktree-agent-274-04`.
