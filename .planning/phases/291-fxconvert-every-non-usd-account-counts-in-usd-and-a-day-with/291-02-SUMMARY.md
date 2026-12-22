---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 02
subsystem: analytics-service holdings poll
tags: [fx, eur, holdings, allocator, price-rule, python]
status: complete

requires:
  - phase: 290-fxrates
    provides: fx_rates.read_eur_rates, FxRate, FxFixingsReadError (the stored ECB EUR fixings and the day rule)
provides:
  - EUR_PEGGED closed set {EUR, EURC, EURI}
  - the euro arm of _fetch_spot_rows (ECB rate, fixing day stored, named gap, transient retry)
  - EUR_RATES_UNREADABLE_NOTE (56 characters)
  - raw_payload.price_basis {unit, rate, fixing_day} on euro-valued holdings rows
affects: [291 holdings tab fixing-day label (UI-SPEC OI-5), 291 book/AUM plans that read holdings marks]

actuals:
  tokens: 4366          # chars/4 over the realized diff (17463 chars)
  tasks: 2
  commits: 2            # MEASURED: git rev-list --count ${PLAN_HEAD_BEFORE}..HEAD, taken before this SUMMARY's own commit
plan_head_before: e0641a46555a5b844bc1e4aa63d119e3f4fc1624
plan_head_after: e652bf67b51e7437c205bb395d2f7c892312e938

tech-stack:
  added: []
  patterns:
    - "A euro asset skips the venue ticker and is valued at the day's ECB rate; no rate is the shipped price_gap row"

key-files:
  created:
    - analytics-service/tests/test_fx03_eur_valuation.py
  modified:
    - analytics-service/services/closed_sets.py
    - analytics-service/services/allocator_positions.py
    - analytics-service/services/price_rule.py
    - analytics-service/tests/test_closed_sets.py
    - analytics-service/tests/test_price_rule.py

key-decisions:
  - "price_basis.rate stores the usable_price()-checked rate (identical to FxRate.rate for any stored fixing, which read_eur_fixings already guarantees finite and positive)"
  - "The EUR read happens before the ticker read and only when a euro asset is held; the failed-read arm re-raises when _must_reach_handler_unwrapped says so, as the BTC-closes arm does"

requirements-completed: [FX-03]
---

# Phase 291 Plan 02: EUR balances on exchanges at the ECB rate Summary

An exchange spot balance in EUR, EURC or EURI is now valued at the ECB EUR rate for the latest completed UTC day (1 EURC = 1 EURI = 1 EUR), stamped with the fixing's own date in `raw_payload.price_basis`, and never at $1 or the venue's `{asset}/USDT` ticker; no rate is the named `price_gap` row and an unreadable rate table is a transient retry.

## What changed

- `closed_sets.py`: `EUR_PEGGED = frozenset({"EUR", "EURC", "EURI"})`, outside `STABLECOINS` and `STABLECOINS_LONGEST_FIRST` (so `is_stable_value` is untouched); EURR is not a member (P-13).
- `allocator_positions.py`: `EUR_RATES_UNREADABLE_NOTE`; `_fetch_spot_rows` reads `read_eur_rates(day, day)` once, only when a euro asset is held, `day = latest_completed_close_day(_utc_now()).date()`; `need_tickers` skips `EUR_PEGGED`; a new loop arm values the asset at the rate (`price_basis` stored) or names the gap; `FxFixingsReadError` raises `AllocatorHoldingsSyncTransientError(EUR_RATES_UNREADABLE_NOTE)` with only the exception class name logged. `spot_row`, the OKX `quantity_unit` arm and `_cap_raw_payload` are unchanged.
- `price_rule.py`: one bullet in the one stated price rule naming the euro arm.
- Tests: `test_fx03_eur_valuation.py` (4 arms), `test_eur_pegged_is_exactly_the_three_euro_codes`, `test_price_rule_euro_pegged_assets_are_not_stable_value`.

No migration, no package install. No MT5 code touched, so this is PR-A and not held under 155.2 (P-12). Venue API docs: the plan changes no venue call (it removes a ticker request and reads only the stored ECB table), so no OKX or Bybit doc was needed; the `fetch_balance` totals shape used by the mocks is the one the existing tests already use.

## Verification

- HEAD baseline (Step 0), `python3 -m pytest tests/test_allocator_positions.py tests/test_closed_sets.py tests/test_price_rule.py -q -p no:cacheprovider`: `196 passed in 18.89s`.
- `node scripts/verify-plan-anchors.mjs <plan>`: `OK: 1 plan file(s), no stale claims.`
- Final targeted run (`test_fx03_eur_valuation.py test_price_rule.py test_closed_sets.py test_allocator_positions.py test_allocator_positions_non_ccxt.py`): `294 passed in 42.04s`.
- mypy (CI command): `Success: no issues found in 154 source files`.
- Wider subset, every `tests/test_*.py` that mentions `allocator_positions`, `closed_sets`, `price_rule` or `fx_rates` (54 files): `3337 passed, 2 skipped, 1546 warnings in 96.54s`.
- The full `python3 -m pytest` of the whole suite did not finish inside the 590 s tool limit in this worktree (reached about 70 percent, all dots, no failure seen); it is NOT claimed as run. The 54-file subset above covers every module this plan touches or imports.

## PROOF-01 records

Backups were copied to a scratch directory outside the repo and restored with `cp`, each followed by `cmp` (silent = identical). No git checkout, restore or stash was used.

### Step 1: RED on today's code (SC-2)

HEAD's `allocator_positions.py` with only two NAME scaffolds so the file collects (the `read_eur_rates` / `FxFixingsReadError` import and `EUR_RATES_UNREADABLE_NOTE`, no behaviour). Command: `python3 -m pytest tests/test_fx03_eur_valuation.py -q -p no:cacheprovider`.

```
E           AssertionError: EURC
E           assert 1.05 == 1.0842
E       AssertionError: assert 0 == 1
E        +  where 0 = <AsyncMock id='4826115984'>.await_count
E           AssertionError: EURC
E           assert 1.05 == 0.0
E       Failed: DID NOT RAISE <class 'services.allocator_positions.AllocatorHoldingsSyncTransientError'>
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_pegged_balance_is_valued_at_the_ecb_rate
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_rate_is_read_once_and_not_for_a_usdt_only_key
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_with_no_rate_is_a_named_gap_never_one
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_read_failure_retries_and_writes_nothing
4 failed in 11.37s
```

`EURC` read the venue's 1.05 instead of 1.0842; the rate was never read. The scaffold was restored with `cp` and `cmp` against the HEAD copy; GREEN after the implementation: `4 passed in 11.47s`. (The EUR / EURI-as-gap half of the premise is not visible in this RED because the plan's arm `mark_price` assertion stops at the first asset, EURC; RESEARCH Q3 recorded EUR and EURI as gaps with no ticker.)

### N2S-A: EURC back on the ticker path

Edit: `EUR_PEGGED` replaced by `(EUR_PEGGED - {'EURC'})` in the `need_tickers` skip and in the `elif asset in ...` euro arm. Command: `python3 -m pytest tests/test_fx03_eur_valuation.py -q -p no:cacheprovider`.

```
E           AssertionError: EURC
E           assert 1.05 == 1.0842
E           AssertionError: EURC
E           assert 1.05 == 0.0
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_pegged_balance_is_valued_at_the_ecb_rate
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_with_no_rate_is_a_named_gap_never_one
2 failed, 2 passed in 11.78s
```

Restored with `cp`, `cmp` clean (`restored-A`); GREEN `4 passed`.

### N2S-B: fixing_day stamped with the read day

Edit: `"fixing_day": eur_rate.fixing_date.isoformat(),` became `"fixing_day": eur_day.isoformat(),`.

```
E           AssertionError: EURC
E           assert {'fixing_day'...'unit': 'EUR'} == {'fixing_day'...'unit': 'EUR'}
E             Differing items:
E             {'fixing_day': '2026-12-20'} != {'fixing_day': '2026-12-18'}
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_pegged_balance_is_valued_at_the_ecb_rate
1 failed, 3 passed in 11.53s
```

Restored with `cp`, `cmp` clean (`restored-B`).

### N2S-C: rate read per asset instead of once

Edit: after `eur_rate = eur_rates.get(eur_day)` added `for _extra in [a for a in non_zero if a in EUR_PEGGED][1:]: eur_rate = (await read_eur_rates(eur_day, eur_day)).get(eur_day)`.

```
E           AssertionError: Expected mock to have been awaited once. Awaited 3 times.
E       AssertionError: assert 3 == 1
E        +  where 3 = <AsyncMock id='4797312912'>.await_count
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_pegged_balance_is_valued_at_the_ecb_rate
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_rate_is_read_once_and_not_for_a_usdt_only_key
2 failed, 2 passed in 13.64s
```

Restored with `cp`, `cmp` clean (`restored-C`).

### N2S-D: EURR added to EUR_PEGGED

Edit (`closed_sets.py`, sed): `frozenset({"EUR", "EURC", "EURI"})` became `frozenset({"EUR", "EURC", "EURI", "EURR"})`. Command: `python3 -m pytest tests/test_closed_sets.py -q -p no:cacheprovider`.

```
E       AssertionError: assert frozenset({'E...URI', 'EURR'}) == frozenset({'E...URC', 'EURI'})
E         Extra items in the left set:
E         'EURR'
FAILED tests/test_closed_sets.py::test_eur_pegged_is_exactly_the_three_euro_codes
1 failed, 26 passed in 13.46s
```

Restored with `cp`, `cmp` clean (`restored-D`).

### N2S-E: no rate becomes $1 instead of the gap (the never-$1 gate)

Edit: in the euro arm, `mark_price = 0.0` / `price_gap = True` replaced by `mark_price = 1.0`.

```
E           AssertionError: EURC
E           assert 1.0 == 0.0
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_with_no_rate_is_a_named_gap_never_one
1 failed, 3 passed in 27.77s
```

Restored with `cp`, `cmp` clean (`restored-E`).

### N2S-F: a failed read falls through to gap rows

Edit: `raise AllocatorHoldingsSyncTransientError(EUR_RATES_UNREADABLE_NOTE) from exc` replaced by `eur_rates = {eur_day: None}`.

```
E       Failed: DID NOT RAISE <class 'services.allocator_positions.AllocatorHoldingsSyncTransientError'>
FAILED tests/test_fx03_eur_valuation.py::test_spot_eur_read_failure_retries_and_writes_nothing
1 failed, 3 passed in 12.51s
```

Restored with `cp`, `cmp` clean (`restored-F`).

### N2S-G: EURC added to STABLECOINS

Edit (`closed_sets.py`, sed): `STABLECOINS` set gained `"EURC"`. Command: `python3 -m pytest tests/test_price_rule.py -q -p no:cacheprovider`.

```
E           AssertionError: EURC
E           assert True is False
E            +  where True = is_stable_value('EURC')
FAILED tests/test_price_rule.py::test_price_rule_euro_pegged_assets_are_not_stable_value
1 failed, 34 passed in 25.20s
```

Restored with `cp`, `cmp` clean (`restored-G`); GREEN final targeted run `294 passed`.

## Deviations from Plan

None - plan executed as written, with two notes:

- The Task 2 poll arms (`..._no_rate_is_a_named_gap_never_one`, `..._read_failure_retries_...`) were written in Task 1's test file, since they share its helpers and the RED run needed all four; the Task 2 commit carries the price-rule test and docstring. N2S-E and N2S-F were run after Task 2 as planned.
- Step 1's RED needed name scaffolds in the HEAD file (import and note constant) because the test module imports `EUR_RATES_UNREADABLE_NOTE`; the scaffold added no behaviour and was removed by `cp`/`cmp`.

## Known Stubs

None.

## Threat Flags

None. The only new data path is a read of the already-stored `benchmark_prices` EUR rows through `fx_rates.read_eur_rates` (Phase 290), and the only new stored text is the numeric `price_basis` object. The sync note is fixed text of 56 characters and the log line carries the exception class name only (T-291-06, -07, -08 mitigated).

## Open limits (carried from the plan)

- A EURC or EURI depeg is invisible (1:1 with EUR by decision); name it in the CHANGELOG at ship time.
- RESEARCH A1: whether OKX and Bybit list EURC / EURI in `fetch_balance` totals is unmeasured; if not, the arm is dead code there.
- UI-SPEC OI-4: euro rows still read `Spot`, not `Cash`, on the exposure card.

## Self-Check: PASSED

- FOUND: analytics-service/tests/test_fx03_eur_valuation.py
- FOUND commit e71abdfab (feat) and e652bf67b (test), both ancestors of HEAD
- `EUR_PEGGED` present in closed_sets.py, allocator_positions.py and price_rule.py; `price_basis` present in allocator_positions.py
