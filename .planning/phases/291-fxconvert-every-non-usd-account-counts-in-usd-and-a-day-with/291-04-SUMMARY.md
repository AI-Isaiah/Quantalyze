---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 04
subsystem: analytics-service book valuation (flows, reconstruct anchor)
tags: [fx, eur, flows, equity-reconstruction, okx, price-rule, python]
status: complete

requires:
  - phase: 290-fxrates
    provides: fx_rates.read_eur_rates, FxRate, FxFixingsReadError
  - phase: 291-fxconvert (plan 02)
    provides: closed_sets.EUR_PEGGED {EUR, EURC, EURI}
provides:
  - the euro arm of _resolve_ccxt_flow_price_index (ECB rate of the flow's own day)
  - the euro arm of _price_wallet_totals (keyword euro_rate, sentinel _EuroPricing), used by _fetch_current_equity
  - the OKX totalEq no-double-conversion oracle
affects: [291-06 Bybit derive anchor, 289 AUM reads of euro flows and anchors]

actuals:
  tokens: 5866          # chars/4 over the realized diff (23464 chars)
  tasks: 3
  commits: 5            # MEASURED: git rev-list --count ${PLAN_HEAD_BEFORE}..HEAD, before this SUMMARY's own commit
plan_head_before: e63032a6be4cbf2ac2b3d07c2ffcd226b869ca3c
plan_head_after: 7f9cde735bfa96c2818570038ac2e1e9c71e728a

tech-stack:
  added: []
  patterns:
    - "Where the book values a per-currency figure itself, a euro code takes the stored ECB rate; where it reads a venue's USD equity, nothing is converted"

key-files:
  created: []
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/services/equity_reconstruction.py
    - analytics-service/tests/test_fx03_eur_valuation.py

key-decisions:
  - "_price_wallet_totals takes euro_rate: float | _EuroPricing; the default VENUE_TICKER leaves the Bybit UTA mark read unchanged (R-4), NO_RATE puts every held euro asset in the partial set"
  - "A failed EUR read in _fetch_current_equity is caught at the read and returns the advisory (None, set()) logging the exception class only"
  - "The euro codes leave needed_days before the OHLCV window is computed, so no venue or CoinGecko source is asked for them"

requirements-completed: [FX-03, FX-02]

duration: about 20 min
completed: 2026-12-21
---

# Phase 291 Plan 04: the book side of FX-03 and the OKX no-double-conversion oracle Summary

A EUR, EURC or EURI deposit, withdrawal or reconstruct-anchor balance is now valued at the stored ECB rate, never at a venue close or $1, and OKX `totalEq` is pinned as read once in USD with no EUR rate read.

## What changed

- `job_worker._resolve_ccxt_flow_price_index`: the `EUR_PEGGED` codes are split out of `needed_days`; `read_eur_rates` is awaited once over their combined day range; each `(day, ccy)` gets the rate, or no key when the day has none (so `ccxt_rows_to_dated_flows` refuses by name). `FxFixingsReadError` is not caught. Non-euro codes run unchanged.
- `equity_reconstruction._price_wallet_totals`: new keyword-only `euro_rate`. `_fetch_current_equity` (generic path) reads the rate for the latest completed UTC day only when a euro asset is held above 0. The OKX `totalEq` branch returns before this and is untouched.
- `read_marked_equity_usd` docstring: the Binance call list now names the euro arm.
- Tests: 10 new arms in `test_fx03_eur_valuation.py` (4 flow, 4 anchor, 2 OKX).

No migration, no package install. PR-A: no MT5 code and no BTC key-mode site is touched.

## Venue docs

Read on 2026-12-21:

- OKX API v5, Trading Account, Get balance (`okx.com/docs-v5/en/`): `totalEq` is "Total account assets denominated in `USD`" and `details.eqUsd` is "Equity in `USD` of currency". This is why `totalEq` is read as it is.
- Bybit V5, Wallet Balance (`bybit-exchange.github.io/docs/v5/account/wallet-balance`): `totalEquity` is "Account total equity (USD)", `coin[].usdValue` is "USD value of coin". The UTA cross-check compares against Bybit's own `usdValue`, so it keeps venue tickers.

## Commits

- `de9fe4488` test: failing arms for euro flows (Task 1 RED)
- `44ca670cd` feat: euro flows at the ECB rate of their own day (Task 1 GREEN)
- `a8492b236` test: failing arms for the reconstruct anchor (Task 2 RED)
- `366565733` feat: euro wallet balance in the reconstruct anchor (Task 2 GREEN)
- `7f9cde735` test: OKX `totalEq` is never converted again (Task 3)

## Verification

- `node scripts/verify-plan-anchors.mjs <plan>`: `OK: 1 plan file(s), no stale claims.`
- Step 0 HEAD baseline, `python3 -m pytest tests/test_fx03_eur_valuation.py tests/test_price_rule.py tests/test_aum_venue_oracles.py -q -p no:cacheprovider`: `52 passed in 14.51s`.
- Task 1 verify (5 files): `180 passed`; re-run after the commit as the tracer gate (auto mode): `180 passed in 15.95s`.
- Task 2 verify (4 files): `179 passed in 87.79s`.
- Task 3 verify (3 files): `49 passed in 15.87s`.
- `tests/test_native_price_census.py`: `5 passed`.
- mypy (CI command): `Success: no issues found in 155 source files`.
- Full suite (run by the phase agent on `7f9cde735`, 2026-12-22, `pytest -q -p no:cacheprovider -n 7 --dist loadgroup`, an interpreter with ccxt 4.5.85 and quantstats 0.0.81): `20 failed, 24266 passed, 108 skipped, 7 xfailed, 1295 warnings in 451.34s (0:07:31)`. The failures are in `test_ccxt_implicit_contract.py` (the pin check), `test_metrics.py`, `test_qstats_gate.py` and `test_xdist_group_is_real.py`. Those four files re-run on the same commit in an environment built from `requirements.txt` and `requirements-dev.txt` (ccxt 4.5.89, quantstats 0.0.86): `390 passed, 32 warnings in 228.69s (0:03:48)`. So the failures came from the interpreter's older packages, not from this plan.

Grep acceptance: `EUR_PEGGED` non-comment lines 3 in `job_worker.py` and 4 in `equity_reconstruction.py`; `read_eur_rates` 2 in `equity_reconstruction.py`; `def test_okx_total_eq_is_not_converted_twice` 1.

## PROOF-01 records

Each backup was copied to a scratch directory outside the repo, restored with `cp` and checked with `cmp`. No git checkout, restore or stash was used. Every command below is run from `analytics-service/`.

### Step 1 RED on the pre-fix code

Command: `python3 -m pytest tests/test_fx03_eur_valuation.py -q -p no:cacheprovider`. Both RED records were also run with `--junitxml` and classified by `gsd-tools check tdd-red-evidence`: `RED_EVIDENCE_OK`, `target_test_failed`. In each the named target failed on the planned assertion.

Task 1 (flow index):

```
E       AssertionError: assert {('2026-12-19', 'EURC'): 1.05} == {('2026-12-18...URC'): 1.0842}
FAILED tests/test_fx03_eur_valuation.py::test_eur_pegged_flow_is_valued_at_its_days_ecb_rate
FAILED tests/test_fx03_eur_valuation.py::test_eur_pegged_flow_with_no_rate_refuses_by_name
FAILED tests/test_fx03_eur_valuation.py::test_eur_pegged_flow_read_failure_propagates
FAILED tests/test_fx03_eur_valuation.py::test_eur_pegged_flow_beside_a_coin_flow_leaves_the_coin_on_ohlcv
4 failed, 4 passed in 12.44s
```

Task 2 (reconstruct anchor; HEAD's file plus only the `read_eur_rates` import so the arms can patch the name):

```
E       assert 1060.0 == 1636.3000000000002 ± 0.0016363
E       AssertionError: assert {'EUR'} == {'EUR', 'EURC'}
E       assert 1060.0 is None
FAILED tests/test_fx03_eur_valuation.py::test_reconstruct_anchor_values_euro_balances_at_the_ecb_rate
FAILED tests/test_fx03_eur_valuation.py::test_reconstruct_anchor_with_no_rate_skips_the_anchor
FAILED tests/test_fx03_eur_valuation.py::test_reconstruct_anchor_rate_read_failure_is_advisory
3 failed, 9 passed in 80.11s (0:01:20)
```

### N4-A: euro codes go back to OHLCV

Edit (`services/job_worker.py`): the `euro_days = {ccy: needed_days.pop(ccy) for ccy in sorted(needed_days.keys() & EUR_PEGGED)}` statement became `euro_days: dict[str, set[str]] = {}`.

```
E       AssertionError: assert {('2026-12-19', 'EURC'): 1.05} == {('2026-12-18...URC'): 1.0842}
FAILED tests/test_fx03_eur_valuation.py::test_eur_pegged_flow_is_valued_at_its_days_ecb_rate
4 failed, 4 passed in 12.19s
restored-A (cmp clean)
```

GREEN (after N4-A to N4-C were restored): `8 passed in 11.80s`.

### N4-B: no rate becomes 1.0

Edit: after `price_index[(d, ccy)] = rate.rate` added `else: price_index[(d, ccy)] = 1.0`.

```
E       AssertionError: assert {('2026-12-19', 'EURC'): 1.0} == {}
FAILED tests/test_fx03_eur_valuation.py::test_eur_pegged_flow_with_no_rate_refuses_by_name
1 failed, 7 passed in 11.65s
restored-B (cmp clean)
```

GREEN: `8 passed in 11.80s`.

### N4-C: a failed read is swallowed

Edit: the `read_eur_rates` await was wrapped in `try: ... except FxFixingsReadError: return price_index`.

```
E       Failed: DID NOT RAISE <class 'services.fx_rates.FxFixingsReadError'>
FAILED tests/test_fx03_eur_valuation.py::test_eur_pegged_flow_read_failure_propagates
1 failed, 7 passed in 11.27s
restored-C (cmp clean)
```

GREEN: `8 passed in 11.80s`.

### N4-D: the UTA cross-check priced at the ECB rate

Edit (`services/equity_reconstruction.py`, `_read_bybit_uta_mark`): before its `_price_wallet_totals` call added `_day = latest_completed_close_day(datetime.now(timezone.utc)).date()` and `_rate = (await read_eur_rates(_day, _day))[_day]`, and passed `euro_rate=_rate.rate`.

```
E       AssertionError: assert 'uta_wallet_mismatch' == (2050.0, 0.0, 2050.0)
FAILED tests/test_fx03_eur_valuation.py::test_uta_cross_check_still_uses_venue_tickers
1 failed, 11 passed in 56.80s
restored-D (cmp clean)
```

GREEN (after N4-D and N4-E were restored): `12 passed in 56.05s`.

### N4-E: no rate values euro assets at 1.0

Edit (`_price_wallet_totals`): `partial_unpriced.add(asset_upper)` in the `NO_RATE` arm became `total += q * 1.0`.

```
E       AssertionError: assert set() == {'EUR', 'EURC'}
FAILED tests/test_fx03_eur_valuation.py::test_reconstruct_anchor_with_no_rate_skips_the_anchor
1 failed, 11 passed in 55.23s
restored-E (cmp clean)
```

GREEN: `12 passed in 56.05s`.

### N4-F: OKX totalEq converted a second time

Edit (`services/exchange.py`, `fetch_okx_total_equity_and_upl_usd`): before the final return added a read of the patched rate (`_rate = (await _read(_day, _day))[_day]`, `_read` imported from `services.fx_rates`) and `eq += sum(float(d["eqUsd"]) * (_rate.rate - 1.0) for d in (row.get("details") or []) if d.get("ccy") in ("EUR", "EURC"))`. Command: `python3 -m pytest tests/test_fx03_eur_valuation.py -q -p no:cacheprovider -k okx`.

```
E       assert ([26369.8446,...6369.8446], 3) == ([25000.5, 25..., 25000.5], 0)
E         At index 0 diff: [26369.8446, 26369.8446, 26369.8446] != [25000.5, 25000.5, 25000.5]
E       assert [26369.8446, 25000.5] == [25000.5, 25000.5]
FAILED tests/test_fx03_eur_valuation.py::test_okx_total_eq_is_not_converted_twice
FAILED tests/test_fx03_eur_valuation.py::test_okx_mark_nav_is_unchanged_with_euro_details
2 failed, 12 deselected in 17.72s
restored-F (cmp clean)
```

The first tuple element shows the moved equity and the second (`3` against `0`) the awaited rate spy. GREEN: `49 passed in 15.87s` (with `test_aum_venue_oracles.py` and `test_okx_unit_switch_fetch.py`).

Task 3 has no RED step by design: it pins a field already read correctly, so N4-F is what shows it can fail.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The UTA arm as described could not go RED**
- **Found during:** Task 2
- **Issue:** the plan's `test_uta_cross_check_still_uses_venue_tickers` calls `_price_wallet_totals` directly, but N4-D edits `_read_bybit_uta_mark`, which that call never reaches.
- **Fix:** the arm drives the real `_read_bybit_uta_mark` with a EURC-holding UTA account, and keeps the direct call as a second assertion.
- **Commit:** `a8492b236`

**2. [Rule 2 - Missing critical] The read failure is caught at the read, not left to the blanket handler**
- **Found during:** Task 2
- **Issue:** the blanket handler logs the exception message and not the class name; the plan's behaviour asks for the class name only.
- **Fix:** `except FxFixingsReadError` at the read logs the class name and returns the same advisory `(None, set())`.
- **Commit:** `366565733`

**3. [Rule 1 - Bug] The OKX mark arm failed for the wrong reason under N4-F**
- **Found during:** Task 3
- **Issue:** unpatched, it went RED only because the neuter hit an unconfigured store.
- **Fix:** both OKX arms patch the rate reader, so they fail on the figure.
- **Commit:** `7f9cde735`

### Process note

The executor's per-commit branch allow-list expects an `agent-*` branch. The launch instruction named `phase-291-p04` (a hand-made plan worktree), so commits went there; it is not a protected branch.

## TDD Gate Compliance

Tasks 1 and 2 each have a `test(291-04)` RED commit followed by a `feat(291-04)` GREEN commit. Task 3 is a single `test` commit (pin, see above).

## Known limits

- The Binance NAV mark reads through `_fetch_current_equity` (L4: "read the way the reconstruct anchor reads it"), so it now values a euro balance at the ECB rate too, and a failed EUR read there refuses the mark `balance_error`. PROD holds no euro balance.
- The shipped dust rule still applies on the Bybit and Binance paths: a euro balance with no rate that the venue or the newest holdings row sizes below the dust floor leaves the partial set (with the shipped warning), and is then not in the total.
- A EURC or EURI depeg is invisible (1:1 with EUR by decision).

## Known Stubs

None.

## Threat Flags

None. The only new data path is a read of the stored ECB rows through `fx_rates.read_eur_rates` (T-291-12 to T-291-15 mitigated and each pinned by a neuter above).

## Self-Check: PASSED

- FOUND: analytics-service/tests/test_fx03_eur_valuation.py, services/job_worker.py, services/equity_reconstruction.py
- FOUND commits de9fe4488, 44ca670cd, a8492b236, 366565733, 7f9cde735, all ancestors of HEAD
