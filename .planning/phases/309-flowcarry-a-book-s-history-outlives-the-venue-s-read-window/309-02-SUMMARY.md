---
phase: 309-flowcarry
plan: 02
status: complete
requirements-completed: [PROOF-01]
---

# Phase 309 Plan 02: Binance read whole, composites keep aged-out days (PR B)

PROD held no Binance key on 2026-12-22 and only Deribit composites, so nothing stored changes. No MT5 figure moves. Merged on 2026-12-24 as #1598, v0.133.162.129.

## What changed
- `analytics-service/services/exchange.py`: `read_wallet_balance` reads a Binance account as spot plus USDⓈ-M futures. The anchor, the mark, the holdings rows and the key card use it. A failed futures read raises.
- `analytics-service/services/job_worker.py`: the Binance anchor uses the stored BTC close and euro rate; a missing one stops the derive and names the key; `run_stitch_composite_job` keeps a member's aged-out rows inside its own window.
- Decisions D-11 to D-13 in `309-CONTEXT.md`.
- Added before the merge, on every venue: an account stored as empty that may hold money again is named `empty_unconfirmed`, where it used to leave the book without a word. A small Bybit or Binance balance is `dust` only when nothing says that the account holds more.

## PROOF-01
Byte backup, restore and compare as in plan 01.

| Neuter | RED arm |
|---|---|
| B1 the futures wallet is not added | `test_binance_wallets.py` and the cross-path arm of `test_upnl_venues_binance.py` |
| B2 a failed futures read is spot only | `test_a_futures_read_that_fails_is_never_a_spot_only_anchor`, 4 failed |
| B3 no close source for Binance | `test_binance_with_btc_is_anchored_and_marked_like_bybit`, 3 failed |
| B4 the mark is not restated at the close | the same arm, 1 failed |
| B5, B6 no Binance, no Bybit floor in the composite | `TestBinanceAndBybitMembersKeepTheRowsTheirReadLeftBehind`, 2 and 3 failed |
| B7 a part-read day overwrites | `test_bybits_part_read_first_day_fills_a_gap_and_never_replaces_a_stored_row`, 1 failed |
| B8 holdings read spot only | the cross-path arm `[with-futures]` |
| B9 the floor keeps every older row | `test_a_row_outside_the_members_window_goes_and_one_inside_it_stays`, 2 failed |
| B10 Binance publishes without its BTC | `test_binance_returns_are_never_built_on_an_anchor_without_its_coin`, 2 failed |
| B11, B12 the BTC stop, the euro stop, names nobody | the same test in key mode, 1 failed each |
| B13 no euro stop for a Binance key | the same test, 1 failed |

GREEN after the last restore: `252 passed` (the six files the last round touched). At `e704629e4` the verifier ran 15 touched files: `806 passed, 1 failed`.

That one failure is not this phase's: `test_ccxt_semantics_binance_portfolio_margin_total_includes_um_and_cm_unrealized` needs the pinned ccxt, which CI installs.

## Not measured
Whether Binance lets a key without the futures-trading permission read the futures balance. No key exists to ask. If it does not, the first such key fails loudly.
