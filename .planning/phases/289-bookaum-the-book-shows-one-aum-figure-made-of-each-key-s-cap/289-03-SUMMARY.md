---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 03
subsystem: analytics-service / AUM oracles (test only)
tags: [aum, oracles, okx, bybit, mt5, proof-01, key_terminals]
requires:
  - phase: 289-bookaum
    provides: key_terminals on every equity_curve payload (plan 01)
provides:
  - analytics-service/tests/test_aum_venue_oracles.py (13 tests; oracles A and B through the real venue read on OKX, Bybit and MT5)
  - derive_key_ccxt_real_read, build_okx / build_bybit / build_mt5, compose_book (test helpers that leave fetch_account_equity_and_upnl_usd real)
  - the per-venue P-3 equity rule written once, beside the tests, in the module docstring
affects: [289-02, 301 (Bybit anchor: these oracles read it read-only)]
tech-stack:
  added: []
  patterns: [fixture venue response driven through the real read, derive and compose, never a ready-made equity; neuter on a byte copy of the production file, restored with cp and cmp]
key-files:
  created:
    - analytics-service/tests/test_aum_venue_oracles.py
  modified: []
key-decisions:
  - "The oracles run the OKX and MT5 LIVE arm (no stored mark, read_key_marks patched to []) so the anchor really reads totalEq / account_info equity; Bybit runs its stored-mark arm because that is where Bybit's anchor is the venue equity."
  - "The key-order test composes an OKX, a Bybit and an MT5 key (three, not the plan's two), all with returns through 2026-03-10, so the book is not degraded and the terminals are all on the curve's last day."
status: complete
commits: 3
plan_head_before: b38fc5b3070c783bf1666b9eef6353325a10aa73
plan_head_after: f6d3a63a750112cf8f8e84d9e60092ff85f66190
actuals:
  tokens: 7700   # chars/4 over the realized diff (30,884 chars), plan_head_before..plan_head_after
  tasks: 3
  commits: 3
requirements-completed: [BAUM-02, EXPO-02, PROOF-01]
completed: 2026-12-20
---

# Phase 289 Plan 03: BAUM-02 oracles Summary

On OKX, Bybit and MT5 a position a hundred times the account's equity (and a 1,000,000 holdings row) never reaches a key's anchor, terminal or the curve's last point, open profit is counted once, and each of five neuters of the production read path turned named arms of the new file RED.

## What was built

`analytics-service/tests/test_aum_venue_oracles.py` (598 lines, test only; no file under `analytics-service/services/` changed, see the diff paste below).

- `derive_key_ccxt_real_read`: `derive_key_ccxt` from `test_nav_marks_compose_roundtrip.py` with exactly one patch removed, `services.exchange.fetch_account_equity_and_upnl_usd`. The fake exchange answers `private_get_account_balance` (OKX), `privateGetAccountPositions` (OKX option check: no option on `instType=OPTION`, one swap of notional 1,000,000 otherwise), `fetch_balance` / `privateGetV5AccountInfo` / `fetch_positions` (Bybit, `UtaVenue` subclass), and `account_info` / `positions_get` (MT5, `_FakeMt5Transport` subclass).
- `compose_book`: the real `run_derive_allocator_equity_job` over what each key's derive persisted, with an optional `allocator_holdings` table and a `reverse` switch for row order.
- 13 tests: `test_oracle_leveraged_perp_aum_equals_equity[okx|bybit|mt5]` (oracle A; the `[okx]` case is the Task 1 tracer), `test_oracle_no_double_count[...]` (oracle B), `test_an_account_with_no_open_position_counts_its_balance[...]`, `test_holdings_never_reach_the_composed_book[...]` (added arm, EXPO-02), `test_key_order_does_not_change_the_terminals`.

Module docstring first line (acceptance): `Phase 289 BOOKAUM plan 03 - the per-venue AUM rule (P-3) and the two BAUM-02 oracles.`

## Venue documents read

OKX fetched 2026-12-20T16:47:25Z; Bybit and MQL5 fetched 2026-12-20T16:59:50Z. Rows quoted verbatim from the fetched pages.

OKX Get balance, https://www.okx.com/docs-v5/en/#trading-account-rest-api-get-balance (response parameters):
- `totalEq` String: "Total account assets denominated in USD"
- `adjEq` String: "Adjusted equity in USD : totalEq minus haircut discounts applied to non-stablecoin collateral assets. This is the operative value used in the margin ratio calculation ( mgnRatio = adjEq / mmr )."
- `notionalUsd` String: "Gross notional value of all open derivative positions converted to USD. Linear contracts: sz × ctVal × markPx. Inverse contracts: sz × ctVal (USD-denominated face value). Gross = long and short are not netted. Applicable to Spot mode / Multi-currency margin / Portfolio margin"
- `notionalUsdForSwap` String: "Notional value of positions for Perpetual Futures in USD Applicable to Multi-currency margin / Portfolio margin"
- `upl` String: "Unrealized PnL across all open cross-margin positions at the account level, in USD . Calculated using mark price (not last trade price). Positive = unrealized gain; negative = unrealized loss. Returns empty string in Simple mode and Single-currency margin mode. Applicable to Multi-currency margin / Portfolio margin"
- `details[].eq` "Equity of currency"; `details[].cashBal` "Cash balance"; `details[].eqUsd` "Equity in USD of currency"; `details[].upl` "The sum of the unrealized profit & loss of all margin and derivatives positions of currency. Applicable to Futures mode / Multi-currency margin / Portfolio margin"
- The page does not say in words that `totalEq` contains `upl` (RESEARCH A6, the premise of oracle B for OKX: the oracle asserts the field is used as it is, with `upl` only deriving the realized terminal).
- The positions endpoint also carries `notionalUsd` ("Notional value of positions in USD"), which is the field the planted swap position carries.

Recorded answer, `tests/cassettes/okx/happy.yaml`, `uri: https://www.okx.com/api/v5/account/balance`, account-level keys (values not copied): `adjEq, availEq, borrowFroz, delta, deltaLever, deltaNeutralStatus, details, imr, isoEq, mgnRatio, mmr, notionalUsd, notionalUsdForBorrow, notionalUsdForFutures, notionalUsdForOption, notionalUsdForSwap, ordFroz, totalEq, uTime, upl`. So `notionalUsd` (RESEARCH A3, previously `[ASSUMED]`) is confirmed by both the docs and the recorded answer, and the fixture plants the size in `notionalUsd` and `notionalUsdForSwap` (both) and in the swap position's `notionalUsd`.

Bybit, https://bybit-exchange.github.io/docs/v5/account/wallet-balance:
- `totalEquity` string: "Account total equity (USD): ∑Asset Equity By USD value of each asset"
- `totalWalletBalance` string: "Account wallet balance (USD): ∑Asset Wallet Balance By USD value of each asset"
- `totalMarginBalance` string: "Account margin balance (USD): totalWalletBalance + totalPerpUPL"
- `totalPerpUPL` string: "Account Perps and Futures unrealised p&l (USD): ∑Each Perp and USDC Futures upl by base coin"

Bybit position info, https://bybit-exchange.github.io/docs/v5/position: `positionValue` string: "Position value"; `unrealisedPnl` string: "Unrealised PnL".

MQL5 `account_info`, https://www.mql5.com/en/docs/python_metatrader5/mt5accountinfo_py: the sample record lists `balance=99511.4 credit=0.0 profit=41.82 equity=99553.22 margin=98.18 margin_free=99455.04 ...` (99511.4 + 41.82 = 99553.22, so equity = balance + profit there, credit 0). Constants, https://www.mql5.com/en/docs/constants/environment_state/accountinformation: "ACCOUNT_BALANCE: Account balance in the deposit currency", "ACCOUNT_CREDIT: Account credit in the deposit currency", "ACCOUNT_PROFIT: Current profit of an account in the deposit currency", "ACCOUNT_EQUITY: Account equity in the deposit currency", "ACCOUNT_MARGIN: Account margin used in the deposit currency", "ACCOUNT_LEVERAGE: Account leverage".

## Task commits

1. **Task 1 (tracer): OKX oracle A through the real balance read** - `1da7bd609` (test)
2. **Task 2: oracle A on Bybit and MT5, oracle B, empty account, key order, holdings** - `a584fa395` (test)
3. **Task 3: per-venue rule docstring** - `f6d3a63a7` (docs)

## Acceptance greps (pasted)

```
grep -a -c 'def derive_key_ccxt_real_read'  -> 1
grep -a -c 'def test_oracle_no_double_count' -> 1
grep -a -c 'def test_key_order_does_not_change_the_terminals' -> 1
grep -a -c 'totalEquity' -> 6 (>= 2)
grep -a -n 'fetch_account_equity_and_upnl_usd' analytics-service/tests/test_aum_venue_oracles.py
  (hits are docstring or comment lines only; no `patch(` targets it)
```

`git diff --stat "$(git merge-base HEAD origin/main)" -- analytics-service/services/` (only files of plans 289-01 and 289-04):

```
 .../services/allocator_equity_compose.py | 92 +++++++++++++++++++++-
 .../services/allocator_equity_derive.py  | 14 +++-
 analytics-service/services/allocator_positions.py | 19 ++++-
 3 files changed, 122 insertions(+), 3 deletions(-)
```

`git diff --stat b38fc5b30 HEAD -- analytics-service/services/` (this plan alone): empty.

## PROOF-01 records

Every neuter was applied to a byte copy kept in the session scratch directory, run, restored with `cp`, and checked with `cmp` (no output, `cmp ok` printed). No `git checkout`, `restore` or `stash`. Commands from `analytics-service/`: `python3 -m pytest tests/test_aum_venue_oracles.py -q -p no:cacheprovider`. After each restore the file was `cmp`-equal to the pre-neuter copy and `git status --short` showed only the test file.

| Id | Neuter (production file, byte copy) | First RED line and arms | After `cp` + `cmp` |
|---|---|---|---|
| N3-A size read as equity | `exchange.py`, `fetch_okx_total_equity_and_upl_usd`: `raw_eq = row.get("totalEq")` became `row.get("notionalUsd")` | At the Task 1 state (1 test): `E       assert 1000000.0 == 10000.0`, `FAILED ...::test_oracle_leveraged_perp_aum_equals_equity[okx]`, `1 failed in 78.43s`. Re-run on the final 13-test file: `E   assert 1000000.0 == 10000.0` (twice), `E   assert None == 8000.0`; `FAILED ...::test_oracle_leveraged_perp_aum_equals_equity[okx]`, `::test_oracle_no_double_count[okx]`, `::test_an_account_with_no_open_position_counts_its_balance[okx]`, `::test_key_order_does_not_change_the_terminals`; `4 failed, 9 passed in 11.23s` | `cmp ok`, `13 passed in 11.26s` |
| N3-B open profit twice | `job_worker.py` epilogue: `_anchor_usd = _anchor_basis + float(open_unrealized_usd)` (the name both the ccxt and the MT5 key-mode branch assign) | `E assert 10500.0 == 10000.0` at `test_aum_venue_oracles.py:442` (x2) and `:474` (x2); `FAILED ...::test_oracle_no_double_count[okx]` and `[mt5]` (both RED, as the plan asked to confirm), also `test_oracle_leveraged_perp_aum_equals_equity[okx]` and `[mt5]`, and `::test_key_order_does_not_change_the_terminals` (obtained `key-okx: 10500.0`); `5 failed, 5 passed in 12.06s`. Bybit stayed GREEN by construction: its anchor is the stored mark's `totalEquity` and its wedge is a hard 0.0. | `cmp ok`, back to the original |
| N3-C holdings sum into the anchor | `job_worker.py` compose job, after `anchors_by_key[api_key_id] = ...`: add the key's `allocator_holdings` `value_usd` sum read from the job's supabase client | Task 1 state: `E   assert 1010000.0 == 10000.0 ± 1.0e-06` at `test_aum_venue_oracles.py:287`, the TERMINAL assertion (`terminal["level_usd"]`), `1 failed in 66.08s`. Final 13-test file: `6 failed, 7 passed in 11.39s`: `test_oracle_leveraged_perp_aum_equals_equity[bybit|mt5|okx]` and `test_holdings_never_reach_the_composed_book[bybit|mt5|okx]` | `cmp ok`, `13 passed` |
| N3-D Bybit size read as NAV | `equity_reconstruction.py`, end of `_read_bybit_uta_mark`: `total_equity` replaced by the sum of `positionValue` from `fetch_positions()` | `E   assert 1000000.0 == 10000.0` at `:442` (the VALUE; the anchor), `FAILED ...::test_oracle_leveraged_perp_aum_equals_equity[bybit]`, also `::test_oracle_no_double_count[bybit]`, `::test_an_account_with_no_open_position_counts_its_balance[bybit]` (on the no-positions-call assertion: `assert 1 == 0` on `fetch_positions_calls`), `::test_key_order_does_not_change_the_terminals`; `4 failed, 6 passed in 12.18s` | `cmp ok` |
| N3-E MT5 margin read as equity | `job_worker.py` MT5 key-mode branch: `_mt5_equity = float(_mt5_info["margin"]) * float(_mt5_info["leverage"])` | `E   assert 4500000.0 == 10000.0` at `:442` (anchor), `FAILED ...::test_oracle_leveraged_perp_aum_equals_equity[mt5]`, `::test_oracle_no_double_count[mt5]`, `::test_an_account_with_no_open_position_counts_its_balance[mt5]` (`assert None == 8000.0`), `::test_key_order_does_not_change_the_terminals`; `4 failed, 6 passed in 12.35s` | `cmp ok`, `10 passed in 12.10s` (the file then held 10 tests) |

## Census

- Compose census (`grep -lE 'compose_allocator_equity|run_derive_allocator_equity_job|allocator_equity_compose' tests/*.py`, 24 files incl. this plan's file): `1069 passed, 11 warnings in 27.77s` (plan 01's 22-file figure was 1056; +13 new tests, no failure).
- Derive census (`grep -l 'run_derive_broker_dailies_job' tests/*.py`, 60 files incl. this plan's file; the plan counted 59): `2619 passed, 1 skipped, 685 warnings in 119.67s`. The one skip is the plan's HEAD figure's skip (`2596 passed, 1 skipped` at 41e89204f); the 23 extra passes are this plan's 13 plus plans 01 and 04's tests. No source changed, so no failure is possible from a code change.
- mypy strict (`services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 152 source files`.
- `node scripts/verify-plan-anchors.mjs` (Task 1 precondition) was not re-run; plan 289-01's SUMMARY exists and `key_terminals` is on the payload (read live in every test here).
- The full `pytest tests` run was not made (the plan's gate for Task 2 is the two censuses plus this file; see plan 01's note on the full-suite duration).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Harness] The first OKX fixture degraded the book**
- **Found during:** Task 2 (key-order test).
- **Issue:** with `apply_nothing=True`, `okx_flows()` and the realized returns ending 2026-03-05, the live anchor sits on 03-10 while the realized terminal day is 03-05, so the single-key compose carried `key_inputs_mismatch` and `out_of_window_flow`. The 10000.0 value held, but the fixture was a degraded book.
- **Fix:** `OKX_RETURNS` runs through 03-10 (the day the derive labels) with no flows; the MT5 ledger (`march_deals`) is dated 2026-03-01..03-10 with a clock of 2026-03-11 so all three keys share one window. The key-order test asserts `degrade_reasons == []` and `is_trustworthy is True`.
- **Files modified:** `analytics-service/tests/test_aum_venue_oracles.py` (before the Task 2 commit).

**2. [Rule 2 - Coverage] Added `test_holdings_never_reach_the_composed_book` (3 tests)**
- The plan's verify gate requires at least 12 passed ("oracle A on 3 venues, oracle B on 3, empty account on 3, the order arm, plus Task 1's"). Task 1's tracer is the `[okx]` case of oracle A in this file, so those arms total 10. Three real arms were added instead of counting the tracer twice: the same key composed with and without a 1,000,000 `allocator_holdings` row must write the same payload (ignoring `inputs.composed_at`). Neutered by N3-C (RED on all three venues).

**3. [Rule 3 - Blocking] The MT5 transport double has no positions call**
- `_FakeMt5Transport` answers `account_info` and the deal history only. `Mt5WithPositions` adds `positions_get`, which records the call in `transport.calls` and returns one position, so a reader that took the size would both find it and be seen. The assertion is `"positions_get" not in transport.calls`.

### Notes on the plan's text, not deviations

- The plan's `must_haves` lists a statement ("venue order does not change any key's terminal", `verification: backstop`) described as "also authored as a backstop marker below". Nothing below defines a marker, and no backstop convention exists in `analytics-service/tests` (`grep -rn "verification: backstop"` finds only the plan frontmatter). The order arm is authored as an ordinary test, `test_key_order_does_not_change_the_terminals`, and no marker was invented.
- The key-order test uses an OKX, a Bybit and an MT5 key (three) rather than OKX and MT5, because an MT5 ledger and an OKX series dated differently produced a degraded, window-truncated book.
- N3-B's first RED: oracle A and oracle B both go RED for OKX and MT5 under that neuter (oracle A also asserts the anchor), so the "first" line is the same assertion in both.

## Findings

- No real finding: the P-3 property holds at the base for OKX, Bybit (stored-mark arm) and MT5 on every arm, and no expected value was adjusted.
- **Bybit live arm is not oracled.** With no stored mark the Bybit anchor is the stable-coin wallet (`fetch_bybit_stable_wallet_with_status`), which does not contain open profit. That is the wallet-only arm Phase 301 owns; these oracles run the stored-mark arm and the file's docstring says so. If 301 changes that arm, its PR should keep these 13 tests green or say why.
- Deribit and Binance are not oracled here (P-13).

## Threat Flags

None. Fixtures are synthetic (the cassette was read for key shape only, no value copied). No network call, no new endpoint, no source change.

## Known Stubs

None.

## Self-Check: PASSED

- File exists: `analytics-service/tests/test_aum_venue_oracles.py` (598 lines).
- Commits are ancestors of HEAD: 1da7bd609, a584fa395, f6d3a63a7.
- Services untouched by this plan (`git diff --stat b38fc5b30 HEAD -- analytics-service/services/` empty); `STATE.md` and `ROADMAP.md` not modified.
