---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
plan: 02
subsystem: analytics-service Bybit UTA mark gate
tags: [bybit, uta, nav-mark, wallet-gate, proof-01, coin-level-wallet]

requires:
  - phase: 301-utamark plan 01
    provides: 301-PROBE-RESULT.md (verdict collateral_ratio_haircut, the measurement this plan implements)
  - phase: 167.2.1.1.1-navmtm
    provides: the gate being fixed, _read_bybit_uta_mark and _price_wallet_totals
provides:
  - "_bybit_coin_level_wallet and _BybitCoinLevelWallet in services/equity_reconstruction.py"
  - "_read_bybit_uta_mark(exchange, *, btc_close=None) comparing our wallet with W_u, open profit totalEquity - W_u, third element W_cmp"
  - "read_marked_equity_usd(..., btc_close=None), forwarded on the Bybit arm only"
  - "tests/fixtures/bybit_uta_rows.py (uta_coin, uta_item) for plans 02, 03 and 04"
affects: [301-03 BTC-aware anchor, 301-04 derive wiring and close wait, 301-05 marker and dry run, 301-06 PROD evidence]

actuals:
  tokens: 7683   # chars/4 over the added lines of the realized diff (30,731 chars); the deleted probe and its test are not counted
  tasks: 2
  commits: 2     # measured: rev-list --count plan_head_before..plan_head_after, before this SUMMARY's own commit
plan_head_before: c034b9663c4b97eea26139454ad40da54f79a718
plan_head_after: a1f97a181863069b9b4a2687d8a6ee482d9adecf

tech-stack:
  added: []
  patterns:
    - "wallet compared is Bybit's own unweighted coin-level wallet W_u = sum walletBalance x usdValue / equity, from the same reply"
    - "comparator wallet W_cmp restates the BTC leg at the caller's stored close, so D-04 compares one BTC price on both sides"
    - "guards fail closed by token (uta_totals_unreadable), never by exception; a zero implied price is a zero leg"

key-files:
  created:
    - analytics-service/tests/fixtures/bybit_uta_rows.py
  modified:
    - analytics-service/services/equity_reconstruction.py
    - analytics-service/tests/test_nav_marks_bybit_uta.py
    - analytics-service/tests/test_nav_marks_l4_read.py
  deleted:
    - analytics-service/scripts/utamark_probe.py
    - analytics-service/tests/test_utamark_probe.py

key-decisions:
  - "Q2 implemented: the comparator is W_u under the unchanged tolerance and token; a real mismatch still refuses uta_wallet_mismatch (G2 a and b)"
  - "Open profit is totalEquity - W_u, which on a reply with no options or dated futures equals the venue's own totalPerpUPL (G3)"
  - "totalWalletBalance stays required and finite and is no longer compared (plan check I1: known limit, no one-sided bound added)"
  - "An implied price of exactly 0 is a zero leg, not a refusal, so a worthless-token night still marks (G4 c)"

requirements-completed: []  # PROOF-01's plan 02 gates are proven; the requirement closes with the phase (plans 03 to 06)

status: complete
completed: 2026-12-21
---

# Phase 301 Plan 02: the UTA gate compares Bybit's unweighted coin-level wallet Summary

**The Bybit UTA mark gate now compares our ticker-priced wallet with W_u, the unweighted wallet Bybit's own coin rows report, instead of the collateral-weighted `totalWalletBalance`; a haircut-shaped reply (the live key's shape) marks with open profit equal to `totalPerpUPL`, a real price disagreement still refuses `uta_wallet_mismatch` under the unchanged tolerance, and ten neuters of the gates each went RED on their named arm.**

## What changed

- `analytics-service/services/equity_reconstruction.py`
  - New private NamedTuple **`_BybitCoinLevelWallet`** (fields `wallet_usd`, `btc_leg_usd`, `btc_qty`, `usd_sum`) and **`_bybit_coin_level_wallet(coins)`**, beside `_read_bybit_uta_mark`. Zero new venue calls, no log line.
  - `_read_bybit_uta_mark(exchange, *, btc_close=None)`: steps 1 to 7 byte-identical; then (8) the coin rows must be readable and their usdValue sum must match `totalEquity` within the unchanged tolerance expression, else `uta_totals_unreadable`; (9) our wallet against W_u under the unchanged tolerance and token `uta_wallet_mismatch`; (10) BTC held with no finite positive close is `wallet_unpriced` (judged after the mismatch check), else W_cmp = W_u - BTC leg + BTC qty x close; (11) returns `(totalEquity, totalEquity - W_u, W_cmp)`.
  - `read_marked_equity_usd(..., btc_close=None)` forwards it on the Bybit arm only; the Binance arm never reads it.
  - D-17 and D-18 quotes kept as lineage; a dated "Phase 301 UTAMARK (2026-12-20, founder Q2)" paragraph added to both docstrings. No tolerance constant added or widened (`grep -c '^+.*Final\[float\]'` on the diff prints 0; `_BYBIT_UPNL_TOLERANCE_REL: Final[float] = 0.005` count is 1).
- `analytics-service/tests/fixtures/bybit_uta_rows.py` (new): `uta_coin`, `uta_item`; invented figures only, totals typed by each test.
- `analytics-service/tests/test_nav_marks_bybit_uta.py`: `_item`, `_dust_coins`, the ownership-table arms re-driven on coherent rows with typed literals; new Phase 301 section with the tracer, G2, G3, G4, P9 and P13 arms (9 new test functions, 17 collected items counting parametrization).
- `analytics-service/tests/test_nav_marks_l4_read.py`: `_bybit` builds coherent coin rows with `uta_coin`; the two Bybit BTC expectations (`[btc-holding]`, `[mixed-basis]`) are now `wallet_unpriced` (final until plan 04 wires a close), Binance rows unchanged.
- **Deleted (superseded): plan 01's `analytics-service/scripts/utamark_probe.py` and `analytics-service/tests/test_utamark_probe.py`.** Their gate-replay arm asserts the pre-fix refusal and `gate_replay_consistent` re-derives the old comparison, so both go RED on the fix; a repo-wide search found no importer (CHANGELOG prose and `.planning` only). `301-PROBE-RESULT.md` stays the record. Phase verification reads plan 01's artifact list as superseded here, not missing.
- Untouched: `services/nav_marks.py`, `services/exchange.py`, `services/job_worker.py`, `supabase/`, `src/` (guard `git diff --quiet <merge-base> HEAD -- ...` exits 0). No STATE.md or ROADMAP.md change (orchestrator's).

## Commits

- `2a58368a0` fix(301-02): compare our wallet with Bybit's unweighted coin-level wallet; open profit from the coin rows (Task 1: source, fixture, re-driven arms, tracer, G3, probe deleted)
- `a1f97a181` test(301-02): a real mismatch refuses by name, guards fail closed, BTC without a close is unpriced (Task 2 arms)

## Verification

- Baseline at HEAD `c034b9663`, the seven Task 1 files: **305 passed**. After Task 1: **307 passed** (meets `>= 307`).
- Task 2 automated command (ten files, `test_installed_ccxt_is_the_requirements_pin` deselected, the local-only red): **355 passed, 1 deselected** (run with `-v`; all 17 PROOF-01 node ids PASSED).
- mypy strict (CI command): `Success: no issues found in 153 source files`.
- `node scripts/verify-plan-anchors.mjs <plan>`: `OK: 1 plan file(s), no stale claims.`
- Tracer RED on the pre-fix gate (re-driven test files, untouched source): `E       TypeError: read_marked_equity_usd() got an unexpected keyword argument 'btc_close'` for both `test_a_haircut_totalwalletbalance_no_longer_refuses` and `test_open_profit_equals_total_perp_upl_not_the_haircut_gap`; `2 failed in 170.26s`.

## PROOF-01 (SC-4): ten gates, each RED on its named arm first, restored with cp, cmp identical, GREEN

Method, same for all ten: byte backup of the committed `services/equity_reconstruction.py` in a session scratch directory outside the repo; apply the neuter; run the RED command from `analytics-service/` as `nice -n 19 "$PY" -m pytest <node id> -q -p no:cacheprovider`; restore with `cp`; `cmp` backup against the working file (no output, exit 0); `git status --short -- services/equity_reconstruction.py` empty. The `diff` lines below are the neuter edit as `diff <committed> <neutered>` prints it. The GREEN line for each is from ONE batched run after all ten restores (see Deviations): the full Task 2 verify command with `-v`, whose line for the node id is quoted.

### G1 (haircut marks): compare with `totalWalletBalance` instead of W_u

```
neutered G1
1044c1044
<     if abs(coin_level.wallet_usd - our_wallet) > max(
---
>     if abs(total_wallet - our_wallet) > max(
RED: pytest tests/test_nav_marks_bybit_uta.py::test_a_haircut_totalwalletbalance_no_longer_refuses -q -p no:cacheprovider
E       AssertionError: assert 'uta_wallet_mismatch' == (159000.0, 9000.0, 149000.0)
FAILED tests/test_nav_marks_bybit_uta.py::test_a_haircut_totalwalletbalance_no_longer_refuses
1 failed in 68.28s (0:01:08)
cmp: identical (exit 0)
GREEN: tests/test_nav_marks_bybit_uta.py::test_a_haircut_totalwalletbalance_no_longer_refuses PASSED
```

### G2 (a): the step-9 comparison replaced by `False`

```
neutered G2a
1044,1046c1044
<     if abs(coin_level.wallet_usd - our_wallet) > max(
<         _BYBIT_UPNL_TOLERANCE_USD, _BYBIT_UPNL_TOLERANCE_REL * abs(our_wallet),
<     ):
---
>     if False:
RED: pytest tests/test_nav_marks_bybit_uta.py::test_a_real_price_disagreement_still_refuses_by_name -q -p no:cacheprovider
E       AssertionError: assert (165250.0, 9000.0, 149000.0) == 'uta_wallet_mismatch'
E       AssertionError: assert 'wallet_unpriced' == 'uta_wallet_mismatch'
FAILED tests/test_nav_marks_bybit_uta.py::test_a_real_price_disagreement_still_refuses_by_name[with-a-close]
FAILED tests/test_nav_marks_bybit_uta.py::test_a_real_price_disagreement_still_refuses_by_name[no-close]
2 failed in 63.76s (0:01:03)
cmp: identical (exit 0)
GREEN: tests/test_nav_marks_bybit_uta.py::test_a_real_price_disagreement_still_refuses_by_name[with-a-close] PASSED
       tests/test_nav_marks_bybit_uta.py::test_a_real_price_disagreement_still_refuses_by_name[no-close] PASSED
```

### G2 (b): the relative term of the step-9 tolerance times 20 (0.005 becomes 0.1; the imported constant untouched)

```
neutered G2b
1045c1045
<         _BYBIT_UPNL_TOLERANCE_USD, _BYBIT_UPNL_TOLERANCE_REL * abs(our_wallet),
---
>         _BYBIT_UPNL_TOLERANCE_USD, _BYBIT_UPNL_TOLERANCE_REL * 20 * abs(our_wallet),
RED: pytest tests/test_nav_marks_bybit_uta.py::test_a_real_price_disagreement_still_refuses_by_name -q -p no:cacheprovider
E       AssertionError: assert (165250.0, 9000.0, 149000.0) == 'uta_wallet_mismatch'
E       AssertionError: assert 'wallet_unpriced' == 'uta_wallet_mismatch'
FAILED tests/test_nav_marks_bybit_uta.py::test_a_real_price_disagreement_still_refuses_by_name[with-a-close]
FAILED tests/test_nav_marks_bybit_uta.py::test_a_real_price_disagreement_still_refuses_by_name[no-close]
2 failed in 61.15s (0:01:01)
cmp: identical (exit 0)
GREEN: both parameters PASSED (lines under G2 (a))
```

### G3 (open profit is the venue's own totalPerpUPL): return `totalEquity - totalWalletBalance`

```
neutered G3
1055c1055
<     return total_equity, total_equity - coin_level.wallet_usd, wallet_cmp
---
>     return total_equity, total_equity - total_wallet, wallet_cmp
RED: pytest tests/test_nav_marks_bybit_uta.py::test_open_profit_equals_total_perp_upl_not_the_haircut_gap -q -p no:cacheprovider
E       AssertionError: assert 11500.0 == 9000.0
FAILED tests/test_nav_marks_bybit_uta.py::test_open_profit_equals_total_perp_upl_not_the_haircut_gap
1 failed in 71.74s (0:01:11)
cmp: identical (exit 0)
GREEN: tests/test_nav_marks_bybit_uta.py::test_open_profit_equals_total_perp_upl_not_the_haircut_gap PASSED
```

### G4 (a): the step-8 completeness comparison deleted (the four-line `if` and its `return "uta_totals_unreadable"`)

```
neutered G4a
1039,1042d1038
<         return "uta_totals_unreadable"
<     if abs(coin_level.usd_sum - total_equity) > max(
<         _BYBIT_UPNL_TOLERANCE_USD, _BYBIT_UPNL_TOLERANCE_REL * abs(total_equity),
<     ):
RED: pytest tests/test_nav_marks_bybit_uta.py::test_a_coin_row_that_does_not_sum_to_total_equity_is_unreadable -q -p no:cacheprovider
E       AssertionError: assert (160000.0, 10000.0, 149000.0) == 'uta_totals_unreadable'
FAILED tests/test_nav_marks_bybit_uta.py::test_a_coin_row_that_does_not_sum_to_total_equity_is_unreadable
1 failed in 79.14s (0:01:19)
cmp: identical (exit 0)
GREEN: tests/test_nav_marks_bybit_uta.py::test_a_coin_row_that_does_not_sum_to_total_equity_is_unreadable PASSED
```

(`diff` prints the deletion offset by one line; the deleted block is the `if abs(coin_level.usd_sum - total_equity) > max(...):` statement with its `return`.)

### G4 (b): in the helper, a zero equity treated as a price of 0.0 instead of refusing

```
neutered G4b
876,878c876
<         if equity == 0.0:
<             return None
<         price = usd_value / equity
---
>         price = usd_value / equity if equity != 0.0 else 0.0
RED: pytest tests/test_nav_marks_bybit_uta.py::test_a_coin_with_wallet_and_an_undefined_price_is_unreadable -q -p no:cacheprovider
E       AssertionError: assert 'uta_wallet_mismatch' == 'uta_totals_unreadable'
FAILED tests/test_nav_marks_bybit_uta.py::test_a_coin_with_wallet_and_an_undefined_price_is_unreadable[zero-equity]
1 failed, 4 passed in 132.31s (0:02:12)
cmp: identical (exit 0)
GREEN: tests/test_nav_marks_bybit_uta.py::test_a_coin_with_wallet_and_an_undefined_price_is_unreadable[zero-equity] PASSED
```

### G4 (c): in the helper, a price of exactly 0 refused too (`price < 0.0` widened to `price <= 0.0`)

```
neutered G4c
879c879
<         if not math.isfinite(price) or price < 0.0:
---
>         if not math.isfinite(price) or price <= 0.0:
RED: pytest tests/test_nav_marks_bybit_uta.py::test_a_worthless_coin_at_zero_usd_value_still_marks -q -p no:cacheprovider
E       AssertionError: assert 'uta_totals_unreadable' == (159000.0, 9000.0, 149000.0)
FAILED tests/test_nav_marks_bybit_uta.py::test_a_worthless_coin_at_zero_usd_value_still_marks
1 failed in 72.09s (0:01:12)
cmp: identical (exit 0)
GREEN: tests/test_nav_marks_bybit_uta.py::test_a_worthless_coin_at_zero_usd_value_still_marks PASSED
```

### G4 (d): in the helper, the negative-price condition deleted (zero-equity and non-finite kept)

```
neutered G4d
879c879
<         if not math.isfinite(price) or price < 0.0:
---
>         if not math.isfinite(price):
RED: pytest tests/test_nav_marks_bybit_uta.py::test_a_coin_with_wallet_and_an_undefined_price_is_unreadable -q -p no:cacheprovider
E       AssertionError: assert 'uta_wallet_mismatch' == 'uta_totals_unreadable'
FAILED tests/test_nav_marks_bybit_uta.py::test_a_coin_with_wallet_and_an_undefined_price_is_unreadable[negative-price-sum-holds]
1 failed, 4 passed in 77.06s (0:01:17)
cmp: identical (exit 0)
GREEN: tests/test_nav_marks_bybit_uta.py::test_a_coin_with_wallet_and_an_undefined_price_is_unreadable[negative-price-sum-holds] PASSED
```

The plain `negative-usd-value` parameter still refuses under this neuter (through the completeness sum), which is why only `negative-price-sum-holds` can prove this guard: it is the only failing parameter.

### P9 (a BTC holding with no usable close refuses `wallet_unpriced`): W_cmp falls back to W_u instead of refusing

```
neutered P9
1051c1051
<             return "wallet_unpriced"
---
>             return total_equity, total_equity - coin_level.wallet_usd, coin_level.wallet_usd
RED: pytest tests/test_nav_marks_bybit_uta.py::test_a_btc_holding_with_no_usable_close_refuses_wallet_unpriced -q -p no:cacheprovider
E       AssertionError: assert (159000.0, 9000.0, 150000.0) == 'wallet_unpriced'
FAILED tests/test_nav_marks_bybit_uta.py::test_a_btc_holding_with_no_usable_close_refuses_wallet_unpriced[none]
FAILED tests/test_nav_marks_bybit_uta.py::test_a_btc_holding_with_no_usable_close_refuses_wallet_unpriced[zero]
FAILED tests/test_nav_marks_bybit_uta.py::test_a_btc_holding_with_no_usable_close_refuses_wallet_unpriced[negative]
FAILED tests/test_nav_marks_bybit_uta.py::test_a_btc_holding_with_no_usable_close_refuses_wallet_unpriced[nan]
4 failed in 66.18s (0:01:06)
cmp: identical (exit 0)
GREEN: all four parameters ([none], [zero], [negative], [nan]) PASSED
```

### P13 (Binance unchanged at the mark read): the Binance arm returns `wallet_unpriced` whenever a close is passed

```
neutered P13
1321a1322,1323
>     if btc_close is not None:
>         return "wallet_unpriced"
RED: pytest tests/test_nav_marks_bybit_uta.py::test_binance_never_reads_the_btc_close -q -p no:cacheprovider
E       AssertionError: assert 'wallet_unpriced' == (7025.0, 25.0, 7000.0)
FAILED tests/test_nav_marks_bybit_uta.py::test_binance_never_reads_the_btc_close
1 failed in 35.44s
cmp: identical (exit 0)
GREEN: tests/test_nav_marks_bybit_uta.py::test_binance_never_reads_the_btc_close PASSED
```

## Deviations from Plan

1. **[Process] GREEN lines come from one batched run, not one run per neuter.** Each pytest start costs about 1 to 3 minutes of import time on the loaded machine (load average above 10, the founder asked for lower priority), so ten more single-node GREEN runs were replaced by the full Task 2 verify command run once with `-v` after the tenth restore. Every restore was cmp-verified and `git status` empty first, so the batched run exercises the byte-identical committed file. Nothing else about PROOF-01 changed.
2. **[Rule 3 - test harness] `_bybit` leaves `usdValue` off a coin it has no ticker for.** With coherent rows a ticker-less BTC row got `usdValue` 0, which `_drop_bybit_dust_unpriced` sizes as dust and clears, turning `test_the_wrapper_maps_each_anchor_outcome_to_its_token`'s `ticker_fails` case from `wallet_unpriced` into a mark. A venue that cannot be priced is also one Bybit does not size, so the fake omits the field and the dust rule cannot clear it. Test-only, `tests/test_nav_marks_l4_read.py`.
3. **[Plan wording] G4 (c) fixture builds its worthless coin with `ticker_fails={"DUST"}`** instead of relying on a missing ticker key (a `KeyError` inside the fake), so the unpriced path is the ordinary logged NetworkError path.
4. **[Plan wording] G4 (a)'s neuter deletes the block** (rather than replacing the condition); same effect.
5. No gap was found in the helper by the Task 2 arms, so the helper was not changed after Task 1 (`git diff 2a58368a0 a1f97a181 -- services/` is empty).

Otherwise: plan executed as written.

## Known limit (carried from plan check I1, not changed)

`totalWalletBalance` is read for finiteness only; a garbled but finite value reaches no stored figure and is not caught here. A one-sided bound was considered and not added (its premise was measured on one key and one night). Revisit if a later phase reads it again.

## Notes for the reviewer

- With BTC held and no close wired, the derive would now refuse `wallet_unpriced` instead of `uta_wallet_mismatch` (the Bybit harness arms `[btc-holding]` and `[mixed-basis]` pin that interim state); plans 03, 04 and 05 complete the change and 02 to 05 ship as ONE PR.
- A BTC-holding stored-mark derive is plan 04's tracer: this harness's anchor is a mock that never asks for a close.
- The `CHANGELOG.md` entry that names the deleted probe is plan 01's release note and was left as history.
- Measured float behaviour: on the tolerance-edge rows (BTC quantity 0.0625, a power of two) W_cmp comes out as exactly 1600.0 and the boundary rows sit at exactly 8.0, as the plan predicted; the base fixture's 0.01 goes through a division and is compared with `pytest.approx(abs=1e-9)`.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path, file access or schema surface; no log line added; no amount, coin symbol or key id in any tracked text.

## Self-Check: PASSED

- `analytics-service/tests/fixtures/bybit_uta_rows.py`: FOUND
- `grep -c 'def _bybit_coin_level_wallet'` = 1; `grep -c btc_close` in `services/equity_reconstruction.py` = 9
- `2a58368a0` and `a1f97a181` are ancestors of HEAD: FOUND
- probe script and test out of the index: confirmed
- `services/nav_marks.py`, `services/exchange.py`, `services/job_worker.py`, `supabase`, `src` unchanged against the merge-base: confirmed
