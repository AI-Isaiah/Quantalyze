# Phase 301 UTAMARK — silent-failure hunt (plans 02-05), MEDIUM and above

Scope: `git diff 14834266a..HEAD -- analytics-service/services` at HEAD 132156da3, plus the tests in the same diff.
Method: read the three service diffs and CONTEXT / RESEARCH / SUMMARYs 04 and 05, then ran one scratch reproduction
(F1) against the committed test fixtures (nothing in the repo was edited; scratch file lives in the session scratchpad).

Verdict: no HIGH or CRITICAL. Four MEDIUM findings. The core error paths are sound: an unreadable close store is a
transient FAILED and never an absence, a missing close before 06:00Z defers and at or after it refuses `wallet_unpriced`
(never marks), a garbled BTC quantity in the anchor is `(None, True)` and never 0, a BTC row with any unreadable field in
the mark gate is `uta_totals_unreadable`, and a real BTC price disagreement still refuses `uta_wallet_mismatch` with the
unchanged tolerance. What follows are the places where the new code still lets a wrong figure through or loses the cause.

## F1 — MEDIUM (data integrity, one-way write-once mark): a BTC row priced 0 by Bybit marks a NAV with no BTC in it

`analytics-service/services/equity_reconstruction.py:878-883` (price rule), `:1036-1051` (consumers), existing
`_drop_bybit_dust_unpriced` at `:521-559`; test gap at `tests/test_nav_marks_bybit_uta.py:842`.

`_bybit_coin_level_wallet` accepts an implied price of exactly 0 as "a zero leg, not a refusal" (written for worthless
dust). That rule is applied to the BTC row too. When Bybit reports `usdValue "0"` for a held BTC row AND our own
`BTC/USDT` ticker read fails, `_drop_bybit_dust_unpriced` sizes BTC at 0, calls it dust and clears it. Both wallets then
exclude BTC and agree, the usdValue sum agrees with a `totalEquity` that also excludes BTC, and the new restatement
(`wallet_cmp = W_u - btc_leg + btc_qty x close`, `:1048-1054`) then ADDS the BTC back at the stored close for the
D-04 comparison. D-04 therefore compares an anchor that holds BTC with a comparator that holds BTC, passes, and the
mark stores a NAV that has no BTC in it.

Reproduced (scratch, fixtures from `test_nav_marks_bybit_uta.py`; USDT 25000 + 2.5 BTC row with `usdValue 0`,
`totalEquity 34000`, BTC ticker failing):

    read_marked_equity_usd(...) -> (34000.0, 9000.0, 149000.0)     # a tuple, so it marks
    same reply, ticker working   -> "uta_wallet_mismatch"           # refuses

The true NAV is about 159000. This is write-once (P-7), so a closed day cannot be corrected. Pre-phase the same input also
marked (against a stable-only anchor), but Q2 makes BTC part of the anchor, and the restatement now hides exactly the
discrepancy D-04 used to be able to surface. It needs a Bybit pricing glitch and our ticker failing together, so it is
unlikely, but the cost is a wrong stored mark.

Hidden errors: Bybit stale or zeroed `usdValue`, a coin-row price outage, `usdValue` sent as `"0"` for an unpriced coin.

Minimal fix (in `_bybit_coin_level_wallet`, after `price` is computed): a BTC row holding a non-zero quantity with
`price == 0.0` is `None` (so `uta_totals_unreadable`). Dust at 0 stays a zero leg for every other coin.

    if str(row.get("coin")).upper() == "BTC" and price == 0.0:
        return None

Test: add the BTC twin of `test_a_worthless_coin_at_zero_usd_value_still_marks`, reply with BTC `price="0"` and
`ticker_fails=frozenset({"BTC"})`, expect `"uta_totals_unreadable"`. Neuter the guard and watch it go RED.

## F2 — MEDIUM (a required field is no longer a check): `totalWalletBalance` can be arbitrarily wrong and the mark passes

`analytics-service/services/equity_reconstruction.py:1029-1031` (read, required finite) and `:1044` (the only comparison,
now W_u vs ours).

After plan 02 `total_wallet` is parsed and never used again. The independent venue-side wallet figure used to be the one
number that could contradict our pricing. Now both sides of the wallet check come from the same coin rows (W_u from
`walletBalance x usdValue/equity`, ours from the same `walletBalance` x ticker), so only the PRICE can disagree, and a
reply whose account-level wallet is far off (a half-written or stale account-level block, a different account's totals)
passes. The probe proves the weighted figure is below W_u by the haircut, so the relation is one-sided and checkable
without re-introducing the tolerance problem.

Hidden errors: stale or partial account-level totals, a reply stitched from two snapshots.

Minimal fix: keep the figure as a one-sided sanity cap with the existing tolerance (no widening). Collateral weighting
only removes value, so `totalWalletBalance` must not exceed W_u by more than the tolerance:

    if total_wallet - coin_level.wallet_usd > max(_BYBIT_UPNL_TOLERANCE_USD,
                                                  _BYBIT_UPNL_TOLERANCE_REL * abs(coin_level.wallet_usd)):
        return "uta_wallet_mismatch"

Check it against the probe fixture first (live reading `twb_vs_ours_all = -0.0168`, so total < W_u and it passes) and add
a test with `totalWalletBalance` typed above W_u. If the founder prefers to retire the field entirely, say so in the
docstring and stop requiring it finite (today it can still refuse `uta_totals_unreadable` for a field nothing uses).

## F3 — MEDIUM (cause dropped, the same blind spot that made this bug a three-week mystery)

Three places collapse distinct causes into one stored token with no log line:

1. `analytics-service/services/equity_reconstruction.py:840-889` and `:1038-1043`. `_bybit_coin_level_wallet` returns
   `None` for five different reasons (row not a dict, unreadable `walletBalance`/`equity`, unreadable `usdValue`, zero
   equity with a balance, non-finite or negative price) and the caller adds a sixth (usdValue sum off `totalEquity`). All
   give `uta_totals_unreadable`, and the docstring says "Logs nothing". PROD stores only the token (CONTEXT: "PROD stores
   only the refusal token, never Bybit's own totals"), so after the next unusual Bybit reply nobody can tell which branch
   fired without another probe run, which is exactly how 2026-11-30 to 2026-12-19 went unexplained.
2. `analytics-service/services/job_worker.py:5882-5909` (`_BybitBtcCloseSource.get`) logs only the `unreadable` state.
   The `missing` states (empty store, or still absent after the one writer request and re-read) log nothing, and past
   the 06:00Z cutoff the derive continues (`:11686`) and the mark refuses with the generic `wallet_unpriced`, the same
   token a failed ticker gives. The only deferral trace is `_defer_switch_close`'s info line; the final "gave up, close
   never arrived" has none.
3. `analytics-service/services/job_worker.py:5647` (marker warning): see F4.

Minimal fix: one closed-vocabulary reason, no coin symbol, no amount (T-13 holds). In `_read_bybit_uta_mark`, log
`logger.warning("bybit uta mark: refused token=%s reason=%s", token, reason)` where `reason` is one of
`row_shape | field_unreadable | price_undefined | usd_sum_off_equity | btc_close_unusable`, returned alongside the `None`
from the helper (for example a second tuple element or a small enum). In the derive, when `_btc_close_source.state ==
"missing"` and the clock is at or after `_switch_close_cutoff(close_day)`, log once at WARNING with `close_day` and
`reason=btc_close_missing_past_cutoff`. Add one caplog assertion per branch so the reason cannot be dropped silently.

## F4 — MEDIUM (user-facing basis marker, silent and unrecoverable on failure): `_record_basis_change_once`

`analytics-service/services/job_worker.py:5605-5649` (writer), call site `:8991-9001`, retry gap pinned by
`tests/test_bybit_btc_anchor_derive.py:518` (`test_a_found_stored_mark_writes_no_marker`) and the log pin at
`:484-506`.

Never-raising is right here: the mark is already stored and write-once, a raise would fail the derive, and the retry would
hit the W3 found-stored-mark branch and return before the marker anyway, so a raise buys nothing. The defect is what the
swallow leaves behind:

- A single failed write is never retried on the same night (the W3 branch returns before the call) and is not retried
  with the true day later. The next night's first newly stored mark writes the marker with ITS day, and
  `ignore_duplicates` then keeps that wrong day forever. A transient DB blip on the first night therefore misdates the
  P-7 / FX-07 marker permanently, with one WARNING and no signal that it happened. Phase 296 will draw the basis change
  on the wrong day, and the founder said this move is one-way.
- A persistent failure (permissions, FK on `allocator_id`, a renamed column) is logged every night as
  `error=<class>` with no rule, no day and no SQLSTATE, and never reaches Sentry, so the marker is simply absent when
  Phase 296 looks for it.
- The test at `:484-506` asserts the log drops the day and rule, which locks the blind spot in.

Hidden errors: `APIError` (any PostgREST code), timeouts, connection resets, a unique-key or FK refusal.

Minimal fix, no new abstraction:

1. On failure log at ERROR with the closed rule word, the day, and `getattr(exc, "code", None)` (all non-sensitive), and
   call the existing `_capture_read_failure(exc, job_id=...)` so it reaches Sentry; a founder can then backfill the true day.
2. Self-heal: in the Bybit W3 found-stored-mark branch (`_read_marked_equity_once_per_day`'s early return) also call
   `_record_basis_change_once(..., day=<stored mark's mark_day>)`. It is idempotent (`ignore_duplicates`), so it costs one
   no-op upsert on a retry and repairs the first-night failure with the true day. The only edge is a mark stored by
   pre-deploy code on the deploy day, which would date the marker one day early; say so in the CHANGELOG.

Update `test_a_found_stored_mark_writes_no_marker` accordingly (the retry writes the marker once, never moves it) and add
an ERROR-line assertion carrying the day.

## Checked and found sound (no action)

- `fetch_bybit_anchor_with_btc` (`exchange.py`): a PRESENT garbled BTC quantity is `(None, True)` and never 0; a missing
  or invalid close leaves the stable-only anchor with `balance_error False` by documented contract, and the only caller
  judges the source state straight after (`job_worker.py:11679-11695`). Residual, recorded in RESEARCH 3.5 and A-F8: a
  future caller passing a reader that returns `None` would get a silent stable-only anchor.
- `_BybitBtcCloseSource.get`: `read_btc_closes` converts every non-cancellation fault to `BtcClosesReadError`, and
  `_land_latest_switch_close` swallows only after logging and never decides, so no exception path turns an outage into a
  `missing` or an `ok`. Cancellation propagates.
- Ordering: unreadable and missing are judged before the mark read, so a deferral costs no venue read; at or after the
  cutoff the mark gets `btc_close=None`, `_read_bybit_uta_mark` returns `wallet_unpriced` for a held BTC, and the
  refusal row is written (`test_a_missing_close_at_the_cutoff_...`). No path stores a mark on a stable-only anchor while
  BTC is held.
- Anchor and mark use two separate `fetch_balance` replies. A BTC quantity that differs between them can only surface as
  `wallet_unpriced` (anchor had none, mark has BTC) or `wallet_basis_mismatch` (quantities differ), both refusals.
- A real wallet mismatch still refuses by name and the tolerance is unchanged
  (`test_a_real_price_disagreement_still_refuses_by_name`, judged before the close is needed).
- Residual accepted in RESEARCH (never-marked Bybit key past the cutoff flips series basis for one night): no such key
  on PROD, recorded; not re-raised.

## Not raised (LOW or below)

Marker is written for any Bybit mark even when no BTC is held (over-dating, harmless); `unreadable` store fails the
derive without consulting an already stored mark, unlike `missing` (consistent with the SFH-01 doctrine); the anchor's
wait is inside `_BROKER_CRAWL_TIMEOUT_S` so a slow writer reads as a venue timeout.
