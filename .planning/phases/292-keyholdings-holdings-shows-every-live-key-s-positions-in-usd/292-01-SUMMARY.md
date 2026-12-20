---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
plan: 01
subsystem: analytics-service
tags: [okx, inverse-swap, usd-valuation, quantity-unit, ccxt, allocator-holdings]
requires: []
provides:
  - OKX coin-margined (inverse) SWAP/FUTURES positions valued in USD with a coin quantity and unit
  - quantity_unit on OKX derivative and spot allocator_holdings rows (CHECK-guarded)
  - OkxPositionReadRefused with three static reasons (classified by 292-12)
  - POSITION_SNAPSHOT_COLUMNS allow-list on the strategy-side upsert
affects: [292-02, 292-12]
status: complete
actuals:
  tokens: 6840
  tasks: 3
  commits: 3
plan_head_before: 90e1ce4033f6202e94a00b9d99179ba3f3ea63f2
plan_head_after: 1fc1c4adb3ae2733e17dc422d553ef22d6154c73
tech-stack:
  added: []
  patterns: ["venue-evidence branch (instType + market.inverse), never a symbol pattern", "static-reason refusal exception, copied from BybitPositionReadRefused"]
key-files:
  created: [analytics-service/tests/test_okx_inverse_positions.py]
  modified:
    - analytics-service/services/positions.py
    - analytics-service/services/allocator_positions.py
    - analytics-service/services/price_rule.py
    - analytics-service/tests/test_allocator_positions.py
    - analytics-service/tests/test_price_rule.py
key-decisions:
  - "USD value from the venue's notionalUsd (blank falls back to contracts x ctVal); coin upl converted at the row's own mark (CONTEXT lock)"
  - "The inverse branch keys on info.instType in {SWAP, FUTURES} and market['inverse'] is True; OPTION, MARGIN and rows with no instType keep today's path"
  - "unit_code_or_none is the one owner of ^[A-Z]{2,10}$ in the service; a refused code writes no unit"
requirements-completed: []
---

# Phase 292 Plan 01: OKX inverse positions in USD Summary

An OKX coin-margined swap read as markPx 100,000, 2 contracts, ctVal 100 USD is now stored as value_usd 200, quantity 0.002 BTC (quantity_unit BTC), unrealized_pnl_usd 22.2222 and symbol BTC-USD-SWAP, through the real ccxt `parse_market`/`parse_position`, the real normalizer, `fetch_positions` and `_fetch_derivative_rows`. On HEAD the same fixture gave size_usd 0.002.

## Resumed after outage

A previous executor was killed by a network outage (EHOSTUNREACH) after making no commits. Inherited, uncommitted, and kept:

- `services/positions.py` (+183): `unit_code_or_none`, `OkxPositionReadRefused` and its three reasons, `_okx_inverse_position`, the OKX branch in `_normalize_ccxt_position`, the `markets` keyword, `fetch_positions` reading `exchange.markets` after the awaited fetch, `POSITION_SNAPSHOT_COLUMNS` and the persist projection.
- `services/allocator_positions.py`: `_fetch_derivative_rows` copying `quantity_unit`.
- `tests/test_okx_inverse_positions.py` (302 lines): the Task 1 and Task 2 arms, written GREEN-first.

I reviewed all of it against the plan and found it correct; no inherited line was changed. Missing and done by me: Task 3 (OKX spot unit, price-rule docstring and census, three allocator arms, one price-rule arm), every PROOF-01 neuter, the HEAD baseline and the RED-on-HEAD evidence. One test arm (`test_okx_derivative_row_with_a_non_conforming_settle_writes_no_unit`) needed a different construction than first sketched, see Deviations.

Commit split: Task 1 and Task 2 touch the same `positions.py` and test file. To commit them atomically I staged a Task-1 blob of each file (via `git hash-object` and `update-index`, working tree untouched), committed, then added the full files for Task 2. The Task 1 blob of `positions.py` still contains the linear-unit hunk (`okx_unit`); only the persist allow-list is Task 2-exclusive.

## Step 0 baseline (HEAD 90e1ce403, clean `git archive` copy in scratch)

- `tests/test_positions.py tests/test_allocator_positions.py tests/test_allocator_positions_non_ccxt.py tests/test_price_rule.py`: `363 passed in 23.53s`
- mypy strict (CI path set): `Success: no issues found in 153 source files`
- `node scripts/verify-plan-anchors.mjs` on the plan: `OK: 1 plan file(s), no stale claims.` (16 claims)

## ccxt confirmation

`ccxt/async_support/okx.py`, `fetch_positions`: its first statement awaits `self.load_markets()` before the `privateGetAccountPositions` call and the parse, so `exchange.markets` is populated only after the awaited call. `parse_market` sets `inverse` to true when settle equals base (so BTC/USD:BTC is inverse), which is why the branch reads the market flag. The OKX doc field definitions were taken from RESEARCH Q1 as quoted; the live page was not re-read because no quoted definition was in doubt.

## RED first on HEAD (Task 1 and Task 2)

On a scratch copy of HEAD with only stubs for the new names and an ignored `market=` keyword (today's behaviour otherwise), the new file gave `12 failed, 3 passed`. The three Task 1 arms failed with today's values:

```
FAILED tests/test_okx_inverse_positions.py::test_inverse_swap_notional_is_usd_not_coin      (assert 0.002 == 200.0)
FAILED tests/test_okx_inverse_positions.py::test_inverse_swap_reaches_the_holdings_row_in_usd
FAILED tests/test_okx_inverse_positions.py::test_inverse_row_value_is_quantity_times_mark   (20000000.0 == 0.002)
```

Also RED there: the no-market refusal, the four mark arms, blank notional, short, linear unit, persist. The three passing arms (option/margin, non-OKX, Binance no markets) are regression guards; their neuters are N1-F and N1-M.

## PROOF-01 records

Method for every record: `cp` the file to `/private/tmp/claude-501/s/552213121432/scratchpad/292-p01/bk-<id>`, replace exactly one occurrence of the quoted text (asserted), run pytest, `cp` back, `cmp` byte-compare, run pytest again. Runner: `scratchpad/292-p01/neuter.py`, edit table `neuters.py`. Command per record: `python -m pytest <files> -q` from `analytics-service/`. "RED" is the first FAILED line plus the count.

| ID | File | Edit | Files run | First RED line | cmp | GREEN |
|---|---|---|---|---|---|---|
| N1-A | positions.py | `size_usd = abs(float(pos.get("notional") or 0))` inserted after the notional block in `_okx_inverse_position` | test_okx_inverse_positions.py | `FAILED ...::test_inverse_swap_notional_is_usd_not_coin` (5 failed, 10 passed) | identical | 15 passed |
| N1-B | positions.py | `"size_base": face_usd / mark` to `"size_base": face_usd` | same | `FAILED ...::test_inverse_swap_notional_is_usd_not_coin`, `...::test_inverse_row_value_is_quantity_times_mark` (4 failed, 11 passed) | identical | 15 passed |
| N1-C | positions.py | `fetch_positions`: read `exchange.markets` before the awaited `fetch_positions()` | same | `FAILED ...::test_inverse_swap_reaches_the_holdings_row_in_usd` (2 failed, 13 passed) | identical | 15 passed |
| N1-D | positions.py | no market returns today's row instead of raising | same | `FAILED ...::test_okx_swap_without_market_refuses_by_name` (1 failed, 14 passed) | identical | 15 passed |
| N1-E | positions.py | `**{col: snap[col] ...}` back to `**snap` | same | `FAILED ...::test_persist_snapshots_drops_quantity_unit` (1 failed, 14 passed) | identical | 15 passed |
| N1-F | positions.py | generic tail dict writes `quantity_unit = "BTC"` for every venue | same | `FAILED ...::test_okx_option_and_margin_keep_todays_path`, `...::test_non_okx_rows_carry_no_quantity_unit`, `...::test_fetch_positions_binance_passes_no_markets` (3 failed, 12 passed) | identical | 15 passed |
| N1-J | positions.py | mark is `float(pos.get("markPrice") or 0)`, no refusal | same | `FAILED ...::test_okx_inverse_unusable_mark_refuses[None]` (also `[0]`, `[-1]`, `[nan]`; 4 failed, 11 passed) | identical | 15 passed |
| N1-K | positions.py | refuse when `notionalUsd` is blank | same | `FAILED ...::test_okx_inverse_blank_notional_falls_back_to_the_face` (1 failed, 14 passed) | identical | 15 passed |
| N1-L | positions.py | `"side": side` to `"side": "long"` in `_okx_inverse_position` | same | `FAILED ...::test_okx_inverse_short_keeps_side_and_magnitude` (1 failed, 14 passed) | identical | 15 passed |
| N1-M | positions.py | instType test widened with `+ ("OPTION", "MARGIN")` | same | `FAILED ...::test_okx_option_and_margin_keep_todays_path` (1 failed, 14 passed) | identical | 15 passed |
| N1-G | allocator_positions.py | `if exchange_name == "okx":` to `if True:` in `_fetch_spot_rows` | test_allocator_positions.py | `FAILED ...::test_okx_spot_rows_carry_unit_bybit_does_not` (1 failed, 135 passed) | identical | 136 passed |
| N1-H | allocator_positions.py | `unit = unit_code_or_none(asset)` to `unit = asset` | same | `FAILED ...::test_okx_spot_row_with_a_non_conforming_asset_code_writes_no_unit[1INCH3L]` and `[ABCDEFGHIJK]` (2 failed, 134 passed) | identical | 136 passed |
| N1-I | positions.py | coin profit times `1.0` instead of `mark` | test_price_rule.py | `FAILED tests/test_price_rule.py::test_price_rule_okx_inverse_converts_at_the_row_mark` (1 failed, 33 passed) | identical | 34 passed |
| N1-N | positions.py | `quantity_unit` set to `market.get("settle")` with no guard | test_allocator_positions.py | `FAILED ...::test_okx_derivative_row_with_a_non_conforming_settle_writes_no_unit` (1 failed, 135 passed) | identical | 136 passed |

## Verification

- `pytest tests/test_positions.py tests/test_allocator_positions.py tests/test_allocator_positions_non_ccxt.py tests/test_price_rule.py tests/test_okx_inverse_positions.py -q`: `383 passed in 41.18s` (baseline 363 plus 20 new arms).
- mypy strict, CI path set: `Success: no issues found in 153 source files`.
- Full analytics-service pytest (`python -m pytest -q` from `analytics-service/`, the main checkout's venv): `20 failed, 23957 passed, 108 skipped, 7 xfailed in 950.34s`. All 20 failures are outside this plan's files and are environmental: the shared venv has ccxt 4.5.85 against the requirements pin 4.5.89 (`test_installed_ccxt_is_the_requirements_pin`), a quantstats version that is not the 0.0.86 pin (`test_rank05_quantstats_pin_is_still_0_0_86` and the 16 `test_metrics.py` / `test_qstats_gate.py` live-quantstats parity arms), and `test_xdist_group_is_real.py::test_shared_db_group_runs_on_one_worker_in_serial_order`. Re-run on the clean HEAD copy, five representative ones (the ccxt pin, the quantstats pin, `test_fig03_win_rate_is_nan_invariant`, `test_fig03_cvar_honours_prepare_returns_false`, the xdist arm) fail identically at the baseline. Note for the orchestrator: the venv's ccxt is 4.5.85, not the 4.5.89 that RESEARCH reproduced on; the real-parser arms here pass on 4.5.85.
- MT5 invariant: `git diff 90e1ce403..HEAD -- analytics-service/services/allocator_positions.py` exits 0 and `grep -a -c '^@@.*_fetch_mt5_account_rows'` prints `0`.
- Acceptance greps: `OkxPositionReadRefused` and `unit_code_or_none` counts above their minima in positions.py; `POSITION_SNAPSHOT_COLUMNS` at least 2; `\*\*snap` in positions.py is 0; `unit_code_or_none` in allocator_positions.py at least 2; `OKX inverse` in price_rule.py at least 1.

## Censuses updated

`grep -a -rn 'Deribit inverse' analytics-service/services analytics-service/tests` found two enumerations of the derivative paths: `services/price_rule.py` (the derivatives bullet, one sentence added) and `tests/test_price_rule.py` (module docstring path census, `7b OKX inverse` added). No other file enumerates them.

## Deviations from Plan

**1. [Test construction] Non-conforming settle arm edits the market.** The plan's arm "a normalized snapshot whose market settle fails the pattern" cannot use a real ccxt market: ccxt marks a market inverse only when settle equals base, so a real market with a bad settle is not inverse and takes the linear path with the base-coin unit. The arm parses the real BTC-USD-SWAP market and overrides `settle` to `1INCH3L` on a copy, asserting the copy is still `inverse is True`. The guard under test is unchanged. Rule 1-style test fix, no production change.

**2. [Commit split] Task 1's `positions.py` blob carries the linear-unit hunk** (see Resumed section). No behaviour consequence.

No other deviations; no auth gates.

## Findings (reported, not fixed)

1. **Strategy-side rows change shape.** `run_poll_positions_job` writes the normalizer's dict to `position_snapshots`. An OKX inverse leg's stored symbol (now BTC-USD-SWAP), `size_base`, `size_usd` and `unrealized_pnl` change at the next poll. No derived strategy figure moves because `_is_linear_usd_symbol` refuses both symbol forms; PROD held 0 such legs (CONTEXT "After phase research"). T-292-05, accepted.
2. **cost_basis_usd approximation.** For an inverse row it stays `entry x |quantity|` (0.002 x 90,000 = 180 against a $200 face). Nothing displays it; no basis was invented. Say so in the PR text.
3. **Column COMMENT unchanged.** `allocator_holdings.quantity_unit`'s COMMENT still says the unit is written for a native-unit MT5 row only; OKX rows now write it too. Changing it needs a migration (V-3) no requirement asks for.
4. **Mixed-key upsert batch.** `persist_allocator_holdings` sends one batch in which some rows have a `quantity_unit` key and others do not (already true with MT5). A row with no key gets NULL on conflict, which overwrites a previously stored unit with NULL for that row. This matches "stored OKX rows keep a NULL unit until their next poll".
5. **Non-inverse, non-linear OKX SWAP markets** (settle neither base nor quote) take today's row with the base-coin unit. PROD holds none; unprobed.
6. **PR membership.** PR-A with 292-02 and 292-12, not held under 155.2: no hunk in `_fetch_mt5_account_rows`.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema surface.

## Self-Check: PASSED

Files verified present: `analytics-service/tests/test_okx_inverse_positions.py`, the five modified files. Commits verified ancestors of HEAD: 1660dcb7f, b59b07ba0, 1fc1c4adb.
