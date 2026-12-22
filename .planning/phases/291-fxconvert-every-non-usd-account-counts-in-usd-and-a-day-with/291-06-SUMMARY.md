---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 06
subsystem: analytics-service Bybit derive anchor and mark
tags: [fx, eur, bybit, allocator, anchor, nav-mark, python]
status: complete

requires:
  - phase: 290-fxrates
    provides: fx_rates.read_eur_rates, FxRate, FxFixingsReadError (the stored ECB EUR fixings and the day rule)
  - plan: 291-04
    provides: EUR_PEGGED handling in _price_wallet_totals, with the UTA mark read on venue tickers
provides:
  - "exchange: the eur_rate_reader keyword of fetch_bybit_anchor_with_btc and fetch_account_equity_and_upnl_usd"
  - "equity_reconstruction: _BybitCoinLevelWallet.eur_leg_usd / eur_qty, the eur_rate keyword of _read_bybit_uta_mark and read_marked_equity_usd, the eur_zero_price refusal"
  - "job_worker: _BybitEurRateSource, _EUR_RATES_UNREADABLE_MESSAGE (291-07 reuses it), the _eur_rate_unpriced flag"
affects: [291-07]
requirements-completed: [FX-03, FX-06]

actuals:
  tokens: 11782          # chars/4 over the realized diff (47126 chars)
  tasks: 3
  commits: 6             # MEASURED: git rev-list --count ${PLAN_HEAD_BEFORE}..HEAD, before this SUMMARY's own commit
plan_head_before: e5b4ef07601cedc34481498e2e6000829bd7995c
plan_head_after: 3c657fe0084871d4d7a143a1ae3aa73c9e0bfaec
completed: 2026-12-21

tech-stack:
  added: []
  patterns:
    - "A Bybit euro leg is priced once per derive and the same value reaches the anchor and the mark comparator, as the BTC close does"

key-files:
  created:
    - analytics-service/tests/test_bybit_eur_anchor.py
  modified:
    - analytics-service/services/exchange.py
    - analytics-service/services/equity_reconstruction.py
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_bybit_btc_anchor_derive.py
    - analytics-service/tests/test_nav_marks_l4_read.py
    - analytics-service/tests/test_fx03_eur_valuation.py
    - analytics-service/tests/test_mt5_derive_branch.py

key-decisions:
  - "Coordinator decision A: the two shipped pins of the anchor call's keyword names now name eur_rate_reader too; no figure in those files changed"
  - "Coordinator decision: a held euro coin Bybit prices at zero is refused (eur_zero_price), as a BTC one is"
---

# Phase 291 Plan 06: the Bybit derive anchor counts euro at the ECB rate Summary

A euro balance (EUR, EURC, EURI) on a Bybit key now counts in its derive anchor at the ECB rate of the latest completed UTC day, the mark's D-04 comparator restates the euro leg at that same rate, and a missing or unreadable rate is judged by name instead of storing an anchor without the euro leg.

BASE (Task 1 Step 0, `git rev-parse HEAD`): `e5b4ef07601cedc34481498e2e6000829bd7995c`. `verify-plan-anchors.mjs`: `claims: 18 checked`, `OK: 1 plan file(s), no stale claims.` HEAD baseline (`tests/test_aum_venue_oracles.py tests/test_nav_marks_bybit_uta.py tests/test_bybit_first_mark_freeze.py`): `176 passed in 50.88s`.

## Commits

| Task | Commit | Subject |
|---|---|---|
| 1 RED | 1065352e5 | test(291-06): add failing arms for a euro balance in the Bybit derive anchor at the ECB rate |
| 1 GREEN | 9f6288e76 | feat(291-06): count a Bybit key's euro balance in its derive anchor at the ECB rate |
| 2 RED | f778b85a7 | test(291-06): add failing arms for the euro leg in the Bybit mark comparator |
| 2 GREEN | 643d64a68 | feat(291-06): restate the euro leg of the Bybit mark comparator at the anchor's ECB rate |
| 3 RED | dc5f55841 | test(291-06): add failing arms for an unreadable and a missing EUR rate in the Bybit derive |
| 3 GREEN | 3c657fe00 | feat(291-06): judge a missing and an unreadable EUR rate by name in the Bybit derive |

**Merge condition:** commit 9f6288e76 on its own passes the rate source into the anchor read without judging its state, so an unreadable or missing rate would store an anchor without the euro balance. 3c657fe00 closes that. This branch must not be merged at any commit between the two.

## What was built

- `services/exchange.py`: `fetch_bybit_anchor_with_btc` sums the held `EUR_PEGGED` quantities (signed, `math.fsum`) and adds them at `eur_rate_reader`'s rate. The reader is awaited only when the sum is not 0. A garbled euro quantity is `(None, True)`. `fetch_account_equity_and_upnl_usd` passes the reader through on the Bybit arm only.
- `services/equity_reconstruction.py`: the coin-level wallet carries the euro rows' USD leg and quantity; `_read_bybit_uta_mark` restates them at `eur_rate`, or returns `wallet_unpriced` without a usable one. A held euro coin at an implied price of 0 refuses `uta_totals_unreadable` (`eur_zero_price`). The cross-check keeps venue tickers (R-4).
- `services/job_worker.py`: `_BybitEurRateSource` (states unused, ok, missing, unreadable), built for `venue == "bybit"` only; `unreadable` returns a transient FAILED before the mark read; `_eur_rate_unpriced` is read beside `_btc_close_unpriced` at its three sites; the same rate value reaches the mark read.

The new attribute on the source is `rate_day`. The plan's phrase "`rate_day_for` the latest completed UTC day" names no existing symbol.

## Bybit doc re-read

https://bybit-exchange.github.io/docs/v5/account/wallet-balance, fetched with curl on 2026-12-21. The page states `usdValue` is "USD value of coin" and `walletBalance` is "Wallet balance of coin", and notes "Old walletBalance = New walletBalance - spotBorrow". It does not say `usdValue` is equity-based; that reading comes from the Phase 301 probe.

## Verification

- Touched files and every test file that names a changed function (32 files): `2044 passed, 1 skipped, 540 warnings in 76.41s`. The skip, read with `-rs`, is `tests/test_job_worker.py:4750`: `LANE_DB_URL unset (local dev)`.
- The other test files that read source (grep for the three service file names, `getsource` or `ast.parse`, plus `test_closed_sets.py`), 145 files:
  - under `python3`: `36 failed, 7074 passed, 35 skipped, 7 xfailed`;
  - under the pinned interpreter (quantstats 0.0.86, ccxt 4.5.89): `17 failed, 7093 passed, 35 skipped, 7 xfailed`. The difference is the quantstats mirror arms of `test_metrics.py` and `test_qstats_gate.py`.
- The 17, all subset effects, none from this diff:
  - 15 in `test_process_key_200_discriminator.py`: `RuntimeError: SUPABASE_URL and SUPABASE_SERVICE_KEY required`. Alone, with dummy loopback values: `17 passed`.
  - 2 in `test_process_key.py` (`test_process_key_route_registers_both_limits`: 6 limit groups where 3 are expected; `test_anon_bucket_exhausts_at_30_without_touching_a_tenant`: throttled at call 16). Alone: `118 passed`.
  - The 35 skips of this run were not read one by one.
- mypy (CI command, mypy 2.0.0): `Success: no issues found in 155 source files`.
- full suite: not run locally (machine load); left to CI on the PR. The plan's `<verification>` full-suite command is therefore unrun.

### Acceptance counts

| Reading | Value | Required |
|---|---|---|
| `eur_rate_reader` non-comment lines, exchange.py | 7 | >= 3 |
| `class _BybitEurRateSource` | 1 | 1 |
| `eur_leg_usd` non-comment lines, equity_reconstruction.py | 5 | >= 2 |
| `_EUR_RATES_UNREADABLE_MESSAGE` in test_mt5_derive_branch.py | 1 | >= 1 |
| `_EUR_RATES_UNREADABLE_MESSAGE` non-comment lines, job_worker.py | 2 | >= 2 |
| `_eur_rate_unpriced` non-comment lines | 4 | >= 4 |
| `_btc_close_unpriced` non-comment lines | 4 | 4 |

### Step 4 readings against BASE

- Removed lines in the six shipped BTC derive test files: **1** (the criterion asks for 0; see deviation 1). The line, from `test_bybit_btc_anchor_derive.py`:
  `-    assert anchor.kwargs == [{"btc_close_reader"}]`
  It pins the argument names of the anchor call and no figure.
- Removed lines of the `_btc_close_unpriced` definition in job_worker.py: `0`.

`test_nav_marks_l4_read.py` is not in Step 4's list. Its three removed lines, verbatim:

```
-    301 the Bybit call carries exactly one keyword, the stored-close reader (``btc_close_reader``,
-    CONTEXT Q2), and nothing else; the positional shape is unchanged."""
-    assert set(spy.await_args.kwargs) == {"btc_close_reader"}
```

The first two are docstring text and the third pins argument names; none pins a figure.

## PROOF-01 records

Method: byte backup of the touched file to a directory outside the repo, scripted neuter, run of the named arm, `cp` restore, `cmp` (silent, then `cmp-ok` echoed). Neuters ran under the shared heavy-work lock. One GREEN run per task covers that task's restores. No git checkout, restore or stash was used. Runner: `python3 -m pytest <ids> -q -p no:cacheprovider` from `analytics-service/`.

### Task 1

- **RED before code** (`tests/test_bybit_eur_anchor.py`): `TypeError: fetch_bybit_anchor_with_btc() got an unexpected keyword argument 'eur_rate_reader'`; `assert [(1000.0, False, 0.0, False)] == [(2084.2, False, 0.0, False)]`; `6 failed in 105.16s`.
- **GREEN** (with `test_aum_venue_oracles.py`, `test_bybit_first_mark_freeze.py`, `test_bybit_btc_anchor_derive.py`, `test_nav_marks_l4_read.py`, `test_native_price_census.py`): `171 passed in 254.61s`.
- **N6-A** (`total += euro_qty * float(rate)` becomes `total += euro_qty * 1.0`), arm `test_bybit_anchor_counts_euro_at_the_ecb_rate`: `assert (8000.0, False) == (8084.2, False)`, `1 failed in 7.49s`, `cmp-ok N6-A`.
- **N6-B** (`if euro_qty != 0.0 and eur_rate_reader is not None:` becomes `if eur_rate_reader is not None:`), arm `test_bybit_anchor_reads_no_rate_for_a_key_without_euro`: `AssertionError: Expected mock to not have been awaited. Awaited 1 times.`, `1 failed in 6.74s`, `cmp-ok N6-B`.
- GREEN after restores: `2 passed in 6.54s`.

### Task 2

- **RED before code**: `TypeError: _read_bybit_uta_mark() got an unexpected keyword argument 'eur_rate'`, `6 failed, 6 passed in 8.43s`.
- **GREEN** (with `test_fx03_eur_valuation.py`, `test_nav_marks_bybit_uta.py`, `test_nav_marks_l4_read.py`, `test_price_rule.py`, `test_native_price_census.py`, `test_mt5_parity_purity.py`, `test_nav_mark_before_refusal.py`): `266 passed in 10.41s`.
- **N6-C** (the euro restatement line becomes `wallet_cmp = wallet_cmp`), arm `test_bybit_mark_restates_euro_at_the_anchor_rate`: `AssertionError: wallet_basis_mismatch`, `1 failed in 7.73s`, `cmp-ok N6-C`.
- **N6-D** (the cross-check's `_price_wallet_totals` is given `euro_rate=eur_rate or _EuroPricing.VENUE_TICKER`), arms `test_bybit_mark_cross_check_is_given_no_euro_rate` and `test_uta_cross_check_still_uses_venue_tickers`: `assert {'euro_rate': 1.0842} == {}` and `assert 'uta_wallet_mismatch' == (2050.0, 0.0, 2084.2 ± 0.0020842)`, `2 failed in 7.50s`, `cmp-ok N6-D`.
- **N6-H** (`if (is_btc or is_eur) and price == 0.0:` becomes `if is_btc and price == 0.0:`), arm `test_bybit_mark_refuses_a_euro_coin_bybit_prices_at_zero`: `assert (25000.0, 0.0, 26084.2) == 'uta_totals_unreadable'`, `1 failed in 8.05s`, `cmp-ok N6-H`.
- GREEN after restores: `12 passed in 7.69s`.

### Task 3

- **RED before code** (`tests/test_bybit_eur_anchor.py` and the classifier census arm): `assert <DispatchOutcome.DONE: 'done'> == <DispatchOutcome.FAILED: 'failed'>` (unreadable); `assert 'balance_error' == 'native_unpriced'` (missing, EURC only, no stored mark); `assert 25000.0 is None` (missing, USDT 25000, no stored mark: the persisted anchor_usd); `assert None == 1120.0` (missing, EURC only, stored mark); `AttributeError: ... '_EUR_RATES_UNREADABLE_MESSAGE'`; `5 failed, 16 passed in 9.94s`.
  The stored-mark `usdt-25000` shape passed before the fix: the shipped stale-mark carry already covers a key whose stable part is judged as capital.
- **Guard arm before code** (`test_no_euro_source_leaves_every_shipped_derive_unchanged`): `4 passed in 9.07s`. Its first run failed on the MT5 case for a harness reason (this module's autouse real mark writer, which the shipped MT5 arms do not use); the case now puts conftest's stand-in writer back.
- **GREEN** (13 files: the plan's verify list plus `test_fx03_eur_valuation.py`, `test_nav_marks_bybit_uta.py`, `test_nav_marks_l4_read.py`, `test_price_rule.py`, `test_native_price_census.py`, `test_mt5_parity_purity.py`): `750 passed, 78 warnings in 27.16s`.
- **N6-E** (the unreadable arm of `_BybitEurRateSource.get` sets `missing`), arm `test_bybit_eur_rate_unreadable_fails_transient_before_the_mark`: `assert <DispatchOutcome.DONE: 'done'> == <DispatchOutcome.FAILED: 'failed'>`, `1 failed in 10.25s`, `cmp-ok N6-E`.
- **N6-F** (`_eur_rate_unpriced` dropped from the three sites), the two `missing` arms: `assert 'balance_error' == 'native_unpriced'`, `assert 25000.0 is None`, `assert None == 1120.0`, `3 failed, 1 passed in 8.99s`, `cmp-ok N6-F`.
- **N6-G** (the flag becomes `(_eur_rate_source is None or _eur_rate_source.state != "ok") and _anchor_mark is None`), the guard arm: `assert (None, 'native_unpriced') == (72600.0 ± 1.0e-09, None)` (case a), `assert (None, 'native_unpriced') == (1000.0, None)` (case b), `2 failed, 2 passed in 8.69s`, `cmp-ok N6-G`.
- **N6-I** (added: the derive passes `eur_rate=None` to the mark read), the stored-mark arm: `KeyError: ('key-1', '2026-02-28')` (no mark stored), `2 failed in 8.22s`, `cmp-ok N6-I`.
- GREEN after restores: `20 passed in 9.60s`.

## Deviations from Plan

**1. [Plan contradiction, coordinator decision A] Two shipped pins of the anchor call's keyword names edited.**
The plan adds `eur_rate_reader` to `_anchor_kwargs` for every Bybit derive, and also requires the shipped BTC derive tests to gain lines only. `test_bybit_btc_anchor_derive.py` and `test_nav_marks_l4_read.py` pin that keyword set exactly, so both cannot hold. Both pins now name both readers, and the l4 docstring no longer says "exactly one keyword". Step 4a therefore reads 1, not 0. Commit 9f6288e76.

**2. [Coordinator decision] `test_uta_cross_check_still_uses_venue_tickers` (plan 291-04) updated.**
It called the mark read on a EURC holding with no rate, which Task 2 makes `wallet_unpriced`. It now passes `eur_rate=EUR_USD` and expects the comparator `2050 - 1050 + 1000 x EUR_USD`; its second assertion is unchanged. N6-D turns it RED. Commit f778b85a7.

**3. [Rule 2, coordinator decision] A held euro coin at price 0 is refused (`eur_zero_price`).**
The dust drop would clear it and the restatement would add it back, marking a NAV without it. The existing BTC condition is extended; one arm and N6-H added. Commits f778b85a7 and 643d64a68.

**4. [Extra] N6-I** proves the mark read receives the anchor's rate (the plan's key link).

The open-profit element of two new comparator arms is compared with a tolerance (`-1.5e-11` float rounding); the comparator itself is compared exactly.

## Known limits

- With a fixing missing, the returns combine still receives the live equity without its euro leg as `account_balance` (by reading `_combine_balance = equity`), in key and strategy mode. This is the shipped missing-BTC-close path, where a Phase 301 arm pins the stable-only figure. The persisted anchor is protected; the returns base that night is not. Not changed here.
- A Bybit key left out for a missing fixing is named `day_unknown`; its missing input is not named (plan's known limit).
- Assumption A-5 (euro joins the Bybit anchor at the ECB rate) is still for the founder to confirm.

## Plan claims that did not hold

- "The shipped BTC derive test files gain lines only" cannot hold beside the new keyword (deviation 1).
- Task 2's "no rate is `wallet_unpriced`" made a plan 291-04 arm fail (deviation 2).
- "`rate_day_for`" names no existing symbol.
- The guard arm did not pass as written on the first try: its MT5 case needed conftest's stand-in mark writer.
- `files_modified` lists 5 files; 8 changed. The three it does not list are `test_bybit_btc_anchor_derive.py`, `test_nav_marks_l4_read.py` and `test_fx03_eur_valuation.py`.

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None: no new endpoint, auth path, file access or schema change. T-291-19 to -22 are mitigated and proven by N6-A, N6-C to N6-G. No package installed.

## Self-Check: PASSED

FOUND: analytics-service/tests/test_bybit_eur_anchor.py and the three modified service files; commits 1065352e5, 9f6288e76, f778b85a7, 643d64a68, dc5f55841, 3c657fe00 are ancestors of HEAD.
