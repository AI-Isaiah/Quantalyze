# Phase 301 UTAMARK, silent-failure hunt round 3 (fix round 2 diff 219d6b313..HEAD), MEDIUM and above

Scope: `git diff 219d6b313..HEAD -- analytics-service` at HEAD 9ad27c1a4 (4 files: `equity_reconstruction.py`,
`job_worker.py` comment only, two test files), read in the context of the whole phase diff
`git diff 14834266a..HEAD -- analytics-service`. Inputs read: `301-SFH-FIX-R2.md` (N1), `301-REVIEW-FIX-R2.md`
(R2-WR-01, R2-WR-02, `## Fix round 2`) and the CONTEXT section "Phase-agent decisions at code review round 2".
Ran `tests/test_nav_marks_bybit_uta.py` and `tests/test_bybit_btc_anchor_derive.py`: 137 passed. No source edited.

## Verdict

No CRITICAL, HIGH or MEDIUM finding. N1 and R2-WR-02 are fixed. Nothing new at MEDIUM or above in the fix diff.

## Part 1 - N1 and R2-WR-02

Every exit of `_read_bybit_uta_mark` (`equity_reconstruction.py:922-1107`), by stored token:

| Exit | Token | Log | Verdict |
|---|---|---|---|
| raised read | `balance_error` | WARNING, exception class only | already logged |
| reply shape (`KeyError`/`TypeError`, non-list, empty list, non-dict) | `balance_error` | none | pre-existing, LOW, see below |
| `unifiedMarginStatus` not 5/6 | `account_mode_unsupported` | none | token names the cause alone |
| `ISOLATED_MARGIN` | `isolated_margin_unsupported` | none | token names the cause alone |
| `marginMode` unknown or absent (:1049) | `uta_totals_unreadable` | `margin_mode_unknown` | fixed (N1) |
| `coin` not a list (:1053), a row not a dict (:1058) | `uta_totals_unreadable` | `coin_list_shape` | fixed (N1) |
| `borrowAmount` unreadable (:1062) | `uta_totals_unreadable` | `borrow_amount_unreadable` | fixed (N1) |
| any non-zero borrow | `borrow_present` | none | token names the cause alone |
| `totalEquity` or `totalWalletBalance` missing (:1073) | `uta_totals_unreadable` | `totals_missing` | fixed (N1) |
| ticker unpriced after the dust drop (:1078) | `wallet_unpriced` | `ticker_unpriced` | fixed (new) |
| coin rows unreadable (five causes) | `uta_totals_unreadable` | one closed reason each, inside `_bybit_coin_level_wallet` | fixed in round 1 |
| usdValue sum off `totalEquity` | `uta_totals_unreadable` | `usd_sum_vs_total_equity` | fixed in round 1 |
| our wallet vs W_u (:1092) | `uta_wallet_mismatch` | `price_disagreement` | fixed (R2-WR-02) |
| `totalWalletBalance` above W_u (:1097) | `uta_wallet_mismatch` | `total_wallet_above_coin_level` | fixed (R2-WR-02) |
| BTC held, no usable `btc_close` | `wallet_unpriced` | none here; the caller logs | see "Residual" |

All reason words are string literals of a closed vocabulary. No format argument is a symbol, quantity, amount or key id (T-13 holds).
Each `return` logs exactly once. The test `test_every_remaining_refusal_exit_logs_one_closed_reason` (8 cases) asserts the exact
line, the single line, and the absence of `BTC`, `USDT` and the amounts; it passes, and the fixer's recorded PROOF-01 (calls demoted
to `debug` go RED 8 failed, restored by `cmp`) is credible: the assertion reads `caplog` at WARNING.

R2-WR-01 (option (a)): the new test composes the real derive output through the real `compose_allocator_equity` and pins
`curve == []`, `["no_anchored_keys"]` and the `native_unpriced_key_omitted` flag. It fails if the limit changes, which is its stated purpose. The
`job_worker.py` comment now matches the code (`state == "missing"` and no label-day mark anchored).

## Part 2 - new silent failures in the fix diff

None at MEDIUM or above.

- The added `ticker_unpriced` line double-logs beside `_price_wallet_totals`'s own ticker-failure line in the raised-read case. That is intended
  (the inner line covers a raise only, not a ticker that answers without a usable price) and is harmless.
- The fix diff adds only `logger.warning` calls with literals, a comment edit and tests. It adds no new `except`, no fallback, no default value and no
  changed control flow, so it cannot hide an error.

## Residual, not raised (LOW or accepted; recorded so the next reader does not re-derive them)

1. `balance_error` from the reply-shape exits (the `KeyError`/`TypeError` block and the `not isinstance(...)` block, `equity_reconstruction.py:1027-1040`) logs
   nothing, while the raised-read `balance_error` does. Pre-existing before this phase (not in `14834266a..HEAD`), and the absence of the
   `venue read failed` line is itself the distinguishing signal. If touched: `logger.warning("bybit uta mark: balance_error reason=reply_shape")`.
2. The BTC-held-without-close `wallet_unpriced` exit (:1103) relies on the caller's "close still missing past the cutoff" WARNING. That line fires only when
   `_btc_close_source.state == "missing"`. If the anchor's `fetch_balance` saw no BTC (state stays `unused`) and the mark's separate `fetch_balance`, a
   moment later, saw BTC, the mark refuses `wallet_unpriced` with no line at all. It needs BTC to arrive between two reads seconds apart, so LOW.
   If touched: log `reason=btc_close_unusable` at :1103.
3. The past-cutoff missing-close WARNING also fires when the day's mark is already stored and no mark read is made (a stale-sounding line, harmless).
