---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
plan: 03
subsystem: analytics-service Bybit derive anchor
tags: [bybit, uta, anchor, btc, proof-01, d-04]

requires:
  - phase: 301-utamark plan 02
    provides: "_read_bybit_uta_mark's comparator wallet W_cmp (BTC leg restated at the caller's close), read_marked_equity_usd(btc_close=), tests/fixtures/bybit_uta_rows.py"
provides:
  - "fetch_bybit_anchor_with_btc(exchange, btc_close_reader) in services/exchange.py"
  - "_fetch_bybit_stable_sum: the shared fetch-and-stable-parse helper both Bybit readers call"
  - "fetch_account_equity_and_upnl_usd(exchange, venue, *, btc_close_reader=None)"
affects: [301-04 derive wiring (passes the reader for Bybit only), 301-05, 301-06]

actuals:
  tokens: 5293   # chars/4 over the added lines of the realized diff (21,174 chars)
  tasks: 2
  commits: 2     # measured: rev-list --count plan_head_before..plan_head_after, before this SUMMARY's own commit
plan_head_before: 760ace0410a3a91bfe71d999ab3f6c87a33d7cd7
plan_head_after: fa2b0558221709a0fa159ef374fdeb430a39fdf1

tech-stack:
  added: []
  patterns:
    - "sibling reader beside the stable reader, both on one private parse helper, so the two cannot disagree on which coins count or how a malformed stable quantity reads"
    - "the BTC close is asked for lazily: a USDT-only key makes no database read"
    - "a garbled BTC quantity is unreadable (None, True), never a smaller anchor; a missing close is today's stable-only anchor, never balance_error"

key-files:
  created: []
  modified:
    - analytics-service/services/exchange.py
    - analytics-service/tests/test_upnl_venues.py
    - analytics-service/tests/test_nav_marks_bybit_uta.py

key-decisions:
  - "Q2 anchor half implemented: with a reader, anchor = signed stable sum S + q_btc x stored close; only the code exactly BTC counts, ETH and the rest stay out (D-04 refuses a material one by name)"
  - "The default (no reader) path is byte-identical for every other caller: stitch composite member, fetch_account_equity_usd, scripts/bybit_reconcile.py"

requirements-completed: []  # PROOF-01 closes with the phase (plans 04 to 06)

status: complete
completed: 2026-12-21
---

# Phase 301 Plan 03: the Bybit derive anchor counts BTC at the stored close Summary

**With a `btc_close_reader` passed, the Bybit derive anchor is the signed stable-coin sum plus the BTC quantity at the stored daily close (one `fetch_balance`, no ticker, no positions read, close asked for only when BTC is held), and `build_mark_read`'s unchanged D-04 then compares one BTC price on both sides, marking through a 0.8% BTC move while a material ETH balance still refuses `wallet_basis_mismatch`; seven neuters each went RED on their named arm.**

## What changed

- `analytics-service/services/exchange.py`
  - New private **`_fetch_bybit_stable_sum(exchange)`** (the shared helper): one `fetch_balance`, the per-coin `is_stable_value` filter, the `None` collection, the finite check and the `math.fsum` signed sum, with both original log lines moved verbatim. Returns `(stable_sum, totals)` or `None` (already logged).
  - `fetch_bybit_stable_wallet_with_status` now calls it; signature, docstring contract, return values and both log texts unchanged (`tests/test_exchange.py` green with no edit).
  - New **`fetch_bybit_anchor_with_btc(exchange, btc_close_reader)`**: the contract of the plan's `<context>` steps 1 to 6. A present BTC quantity that is `None`, not numeric or not finite is `(None, True)` logged by exception class only (no amount, no coin code). The reader is awaited only when q_btc is not 0 and never after an unreadable read. A close that is `None`, non-numeric, non-finite or not positive leaves the stable-only total with `balance_error` False.
  - `fetch_account_equity_and_upnl_usd(exchange, venue, *, btc_close_reader=None)`: the Bybit arm calls the sibling only when a reader is passed; OKX and Binance arms and `fetch_account_equity_usd` / `fetch_usdt_balance_with_status` untouched. `Awaitable` added to the `collections.abc` import.
- `analytics-service/tests/test_upnl_venues.py`: the Phase 231 pin renamed `test_without_a_reader_the_bybit_anchor_is_unchanged` (docstring says the scope note is superseded for the derive by CONTEXT Q2 and the arm now pins every no-reader caller; assertions kept); the tracer `test_btc_counts_in_the_bybit_anchor_at_the_stored_close`; G5 arms `test_eth_stays_out_of_the_bybit_anchor`, `test_a_garbled_btc_quantity_is_unreadable` (text, None, NaN, inf), `test_a_usdt_only_bybit_anchor_never_asks_for_a_close` (BTC absent and BTC at 0), `test_a_missing_close_leaves_the_stable_anchor_and_no_balance_error` (None, 0, negative, NaN), `test_a_btc_only_bybit_account_anchors_on_btc`, `test_a_non_positive_total_is_no_anchor_but_not_an_error`, `test_okx_and_binance_never_await_the_close_reader`.
- `analytics-service/tests/test_nav_marks_bybit_uta.py`: new Phase 301 plan 03 section with `test_btc_priced_at_one_price_on_both_sides_marks_through_a_move`, `test_a_material_eth_balance_still_refuses_wallet_basis_mismatch`, `test_binance_with_btc_still_refuses_wallet_basis_mismatch`; one `UtaVenue` serves both the anchor's `total` and the mark's coin rows.
- Untouched (guard `git diff --quiet <merge-base> HEAD -- services/nav_marks.py services/job_worker.py supabase src` exits 0): `nav_marks.py`, `job_worker.py`, `supabase/`, `src/`. No STATE.md or ROADMAP.md change (orchestrator's). `tests/test_nav_marks_l4_read.py` not touched (the dry-run rows moved to plan 04, per the plan).

## Commits

- `fa50ec4d6` feat(301-03): Bybit derive anchor counts BTC at the stored close when a reader is passed (Task 1: tracer)
- `fa2b05582` test(301-03): the BTC anchor edges and D-04 composition on one BTC price (Task 2 arms)

## Verification

- Task 1 command (`tests/test_upnl_venues.py`, `tests/test_exchange.py`): **235 passed**; the two named node ids: **2 passed**.
- Task 2 command (ten files, `test_installed_ccxt_is_the_requirements_pin` deselected, the local-only red): **859 passed, 1 deselected**.
- mypy strict (CI command): `Success: no issues found in 153 source files`.
- `node scripts/verify-plan-anchors.mjs <plan>`: `OK: 1 plan file(s), no stale claims.`
- Acceptance greps: `def fetch_bybit_anchor_with_btc` count 1; `btc_close_reader` count 8 (at least 3); the old pin's name count 0.
- Tracer RED (keyword absent, `services/exchange.py` untouched): `E       TypeError: fetch_account_equity_and_upnl_usd() got an unexpected keyword argument 'btc_close_reader'`; `1 failed in 84.79s (0:01:24)`.

## PROOF-01 (SC-4): seven gates, each RED on its named arm first, restored with cp, cmp identical, GREEN

Method, same for all seven: byte backup of the committed `services/exchange.py`, `services/equity_reconstruction.py` and `services/nav_marks.py` in the session scratch directory outside the repo; apply the neuter (exactly one occurrence replaced); run the RED command from `analytics-service/` as `nice -n 19 <py> -m pytest <node id> -q -p no:cacheprovider`; restore with `cp`; `cmp` backup against the working file (no output, exit 0); `git status --short -- services` empty; run the same node id again for GREEN. The `diff` lines are `diff <committed> <neutered>`. One GREEN run per neuter (not batched, unlike plan 02).

### G5 (a): the sibling drops the BTC term

```
neutered G5a
4461c4461
<             total = stable_sum + btc_qty * float(close)
---
>             total = stable_sum
RED: pytest tests/test_upnl_venues.py::test_btc_counts_in_the_bybit_anchor_at_the_stored_close -q -p no:cacheprovider
E       assert (1000.0, False, 0.0, False) == (7000.0, False, 0.0, False)
FAILED tests/test_upnl_venues.py::test_btc_counts_in_the_bybit_anchor_at_the_stored_close
1 failed in 35.37s
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 34.64s
```

### G5 (b): a non-numeric BTC quantity is read as 0

```
neutered G5b
4451c4451
<             return None, True
---
>             btc_qty = 0.0
RED: pytest tests/test_upnl_venues.py::test_a_garbled_btc_quantity_is_unreadable -q -p no:cacheprovider
E       assert (1000.0, False, 0.0, False) == (None, True, 0.0, False)
FAILED tests/test_upnl_venues.py::test_a_garbled_btc_quantity_is_unreadable[text]
FAILED tests/test_upnl_venues.py::test_a_garbled_btc_quantity_is_unreadable[none]
FAILED tests/test_upnl_venues.py::test_a_garbled_btc_quantity_is_unreadable[nan]
FAILED tests/test_upnl_venues.py::test_a_garbled_btc_quantity_is_unreadable[inf]
4 failed in 33.51s
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
4 passed in 34.62s
```

### G5 (c): the reader is awaited before the q_btc test

```
neutered G5c
4451a4452
>     close = await btc_close_reader()
4454d4454
<         close = await btc_close_reader()
RED: pytest tests/test_upnl_venues.py::test_a_usdt_only_bybit_anchor_never_asks_for_a_close -q -p no:cacheprovider
E       AssertionError: Expected mock to not have been awaited. Awaited 2 times.
FAILED tests/test_upnl_venues.py::test_a_usdt_only_bybit_anchor_never_asks_for_a_close
1 failed in 36.70s
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 36.38s
```

### G5 (d): every non-stable coin's quantity added at the reader's close, not only BTC

```
neutered G5d
4451a4452,4454
>     for _c, _q in totals.items():
>         if not is_stable_value(str(_c)) and str(_c) != "BTC" and _q:
>             btc_qty += float(_q)
RED: pytest tests/test_upnl_venues.py::test_eth_stays_out_of_the_bybit_anchor -q -p no:cacheprovider
E       assert (127000.0, False, 0.0, False) == (7000.0, False, 0.0, False)
FAILED tests/test_upnl_venues.py::test_eth_stays_out_of_the_bybit_anchor - as...
1 failed in 20.58s
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 34.88s
```

### G6 (a): `_read_bybit_uta_mark` returns the unrestated W_u as the comparator wallet (in `services/equity_reconstruction.py`)

```
neutered G6a
1055c1055
<     return total_equity, total_equity - coin_level.wallet_usd, wallet_cmp
---
>     return total_equity, total_equity - coin_level.wallet_usd, coin_level.wallet_usd
RED: pytest tests/test_nav_marks_bybit_uta.py::test_btc_priced_at_one_price_on_both_sides_marks_through_a_move -q -p no:cacheprovider
E       AssertionError: wallet_basis_mismatch
E       assert not True
FAILED tests/test_nav_marks_bybit_uta.py::test_btc_priced_at_one_price_on_both_sides_marks_through_a_move
1 failed in 35.15s
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 38.96s
```

### G6 (b): `build_mark_read`'s `wallet_basis_mismatch` condition replaced by `False` (working copy of `services/nav_marks.py`; the committed file is byte-restored, and the merge-base diff guard exits 0)

```
neutered G6b
383,385c383
<         if abs(marked_wallet - usdt_wallet_usd) > max(
<             _BYBIT_UPNL_TOLERANCE_USD, _BYBIT_UPNL_TOLERANCE_REL * abs(usdt_wallet_usd)
<         ):
---
>         if False:
RED: pytest tests/test_nav_marks_bybit_uta.py::test_a_material_eth_balance_still_refuses_wallet_basis_mismatch -q -p no:cacheprovider
E       AssertionError: assert MarkRead(venue='bybit', mark_day=datetime.date(2026, 3, 1), ... nav_native=106640.0, open_pnl_native=0.0, native_unit='USD', price_day=None, native_detail=None) == 'wallet_basis_mismatch'
FAILED tests/test_nav_marks_bybit_uta.py::test_a_material_eth_balance_still_refuses_wallet_basis_mismatch
1 failed in 42.99s
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 38.92s
```

### P13: `fetch_account_equity_and_upnl_usd` awaits the reader once at the top, for every venue

```
neutered P13
4691a4692,4693
>     if btc_close_reader is not None:
>         await btc_close_reader()
RED: pytest tests/test_upnl_venues.py::test_okx_and_binance_never_await_the_close_reader tests/test_nav_marks_bybit_uta.py::test_binance_with_btc_still_refuses_wallet_basis_mismatch -q -p no:cacheprovider
E       AssertionError: Expected mock to not have been awaited. Awaited 2 times.
E       AssertionError: Expected mock to not have been awaited. Awaited 1 times.
FAILED tests/test_upnl_venues.py::test_okx_and_binance_never_await_the_close_reader
FAILED tests/test_nav_marks_bybit_uta.py::test_binance_with_btc_still_refuses_wallet_basis_mismatch
2 failed in 45.97s
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
2 passed in 45.15s
```

(The plan's second RED line for the Binance composition arm is the second FAILED line above, in the same block.)

## Deviations from Plan

1. **[Plan addition, test-only] Two extra parametrizations and one extra arm.** `test_a_garbled_btc_quantity_is_unreadable` also covers `inf`; `test_a_missing_close_leaves_the_stable_anchor_and_no_balance_error` covers a zero, negative and NaN close beside None (the contract's "not a finite positive float"); `test_a_non_positive_total_is_no_anchor_but_not_an_error` pins the contract's step 6 `(None, False)` case, which the plan named in its truths but listed no arm for. No source change.
2. **[Process] PROOF-01 driver script.** The first driver run died after G5 (a) on a shell quirk (`echo ======` is a zsh expansion error); G5 (a) had completed cleanly and the tree was clean. The remaining six ran from a second script. No neuter was run twice and every restore was cmp-verified.
3. No gap was found in the sibling by the Task 2 arms, so `services/exchange.py` was not changed after Task 1.

Otherwise: plan executed as written.

## Notes for the reviewer

- **The reader is allowed to raise.** `fetch_bybit_anchor_with_btc` awaits `btc_close_reader()` without a guard, so a raising reader propagates to the caller (fail loud) rather than reading as a stable-only anchor. The contract names only a `None` close as the soft path. Plan 04 owns the reader and should decide whether its derive wraps the call.
- `fetch_account_equity_usd`, `fetch_usdt_balance_with_status` and `scripts/bybit_reconcile.py` keep the stable-only anchor and will differ from the derive for a BTC-holding key (LOW, recorded here only, per the plan).
- Inert until plan 04: nothing passes `btc_close_reader` yet, so no runtime path changed; 02 to 05 ship as one PR.
- A BTC held with no close wired would make the mark refuse `wallet_unpriced` (plan 02's pin) while the anchor stays stable-only; plan 04's close wait closes that window.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path, file access or schema surface. The only new log line is the BTC-leg class-name line (T-301-13), which carries no amount and no coin code.

## Self-Check: PASSED

- `grep -c 'def fetch_bybit_anchor_with_btc'` = 1; `grep -c btc_close_reader` = 8 in `services/exchange.py`: FOUND
- `fa50ec4d6` and `fa2b05582` are ancestors of HEAD: FOUND
- `services/nav_marks.py`, `services/job_worker.py`, `supabase`, `src` unchanged against the merge-base: confirmed (guard exits 0)
- working tree byte-identical to the committed service files after every neuter (cmp exit 0 each time)
