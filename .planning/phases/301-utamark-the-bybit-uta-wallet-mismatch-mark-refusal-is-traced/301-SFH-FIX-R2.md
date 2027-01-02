# Phase 301 UTAMARK, silent-failure hunt round 2 (fix diff c218d87d4..HEAD), MEDIUM and above

Scope: `git diff c218d87d4..HEAD -- analytics-service` at HEAD 30ed85299 (services and tests), against the round-1 report
`301-SFH-FIX.md` and the decisions in `301-CONTEXT.md` ("Phase-agent decisions at code review round 1").
Method: read the diff and the code around it, ran `tests/test_nav_marks_bybit_uta.py` and `tests/test_bybit_btc_anchor_derive.py`
(128 passed), and ran one scratch derive reproduction in the session scratchpad (nothing in the repo was edited).

Verdict: no HIGH or CRITICAL. One MEDIUM (N1). F1 to F4 are fixed; F3 is fixed for the causes it named and leaves one
class of the same blind spot open (N1).

## Part 1 - F1..F4

| Finding | Status | Evidence |
|---|---|---|
| F1 (BTC row priced 0 marks a NAV with no BTC) | Fixed | `equity_reconstruction.py` `_bybit_coin_level_wallet`: `is_btc and price == 0.0` returns `None` and logs `btc_zero_price`. The guard sits after the `qty == 0` skip and the zero-equity check, so only a HELD BTC row is refused and every other coin keeps the zero-leg rule. Test `test_a_held_btc_priced_at_zero_is_unreadable_not_a_mark` passes. |
| F2 (`totalWalletBalance` no longer compared) | Fixed as a one-sided cap | `total_wallet - W_u > max($1, 0.5 % x W_u)` refuses `uta_wallet_mismatch`. Sound against the probe (`twb_vs_ours_all` -0.0168, so `totalWalletBalance` sits BELOW W_u by the collateral haircut and passes). Residual, deliberate and LOW: nothing bounds it from below, so a stale or zero account-level figure still passes (the test pins "far below" as a pass). |
| F3 (cause dropped) | Fixed for what it named | Five coin-level causes and the usdValue-sum cause each log one WARNING with a closed reason word and no symbol or amount (`_BYBIT_COIN_ROWS_REFUSED`). The missing-close-past-the-cutoff WARNING exists (`job_worker.py` after the `_defer_switch_close` branch, one line, `close_day` and `api_key`). Part 3 is F4. Open class: N1. |
| F4 (marker write silent and unrecoverable) | Fixed | The failure logs ERROR with rule, day and `getattr(exc, "code", None)` and reaches Sentry through `_capture_read_failure`. The W3 found-stored-mark branch now writes the marker with the stored mark's day, so a failed first write is healed on the next derive of the same night and an earlier day is kept (`ignore_duplicates`). Both call sites use the same allocator id (`ctx.key_row["user_id"]`). |

### Answers to the questions in the brief

**New `native_unpriced` arm (`job_worker.py` `_btc_close_unpriced`, ladder and carry).**
- Can it hide a real read failure? No. `_BybitBtcCloseSource.state` can only become `missing` inside `get()`, and `get()` is
  awaited by `fetch_bybit_anchor_with_btc` only AFTER a clean stable read and a clean BTC quantity. Every `(None, True)` exit
  there returns before the reader is called, so `missing` implies `balance_error False`. An unreadable store is state
  `unreadable` and fails the derive transiently before the ladder. The arm therefore never replaces a `balance_error`.
- Can it apply when BTC is not held? No. A USDT-only key never calls `get()`, state stays `unused`. The arm does apply to a
  key holding any non-zero BTC quantity, dust included (no materiality floor): on a close-missing night past the cutoff a
  dust-BTC key with no stored mark is left out of the book by name, where it used to anchor on its stable sum. Disclosed in
  the REVIEW-FIX note, none on PROD, LOW.
- Does the stale-carry change carry a mark when it should not? Only in the way the existing carry already does (no age bound).
  The new condition `_anchor_null_reason is None or _btc_close_unpriced` additionally skips the `nonfinite`, `nonpositive`
  and `dust` judgements of the stable-only live sum, which is the intent (that sum is not the capital). It also skips
  `flow_drop` (a non-finite flow dropped from the replay), which is NOT about the live sum. I could not make this reachable
  on Bybit: the Unified flow reader (`bybit_unified_flows._amount_of`) refuses a non-finite amount, so only a mispriced
  non-stable flow could produce one. Scratch derive with a NaN flow beside a stored mark carried 150000.0 with reason None and
  no flag. LOW, not raised; if touched, the minimal guard is `and _skipped_nonfinite_flows == 0` on the carry condition.
- The compose treats `native_unpriced` with no native fields as by-name and non-blocking (confirmed in
  `allocator_equity_compose.py` `native_unpriced_keys` / `omitted_by_name`, and exercised through the real compose in
  `test_a_missing_close_past_the_cutoff_with_no_stored_mark_leaves_the_key_out_by_name`).

**Marker write ERROR log and Sentry capture.**
- Right helper: `_capture_read_failure(exc, job_id=...)` is the file's standard capture (18 uses), tags `compute_job_id`, and
  runs through `sentry_init._redact_before_send`. The log line carries the rule word, an ISO day, the exception class and the
  exception's `code` attribute only: no key id, amount or exception text. No leak found.
- Never-raising holds: `except Exception` does not catch `asyncio.CancelledError` (a `BaseException`), and the log call and
  the capture cannot raise on these inputs. Note (LOW): the default Sentry `LoggingIntegration` turns the `logger.error` into
  an event as well, so one failure is two Sentry events. Harmless.

**Closed-reason logs.** No coin symbol, quantity or amount in any new line. One WARNING per refusal because each `return None`
logs once. The `api_key=%s` in the missing-close line contradicts the class docstring's "no log line carries a key id"
(`_BybitBtcCloseSource`), but key ids are logged elsewhere in this derive; LOW.

**One-sided `totalWalletBalance` cap.** Correct direction and tolerance, ordered after the price comparison. It shares the
token `uta_wallet_mismatch` with the price disagreement and logs nothing (N1).

**Tight usdValue-sum tolerance.** Goes the safe way (refuses `uta_totals_unreadable` by name, now with a logged reason).

## N1 - MEDIUM (cause dropped, the round-1 F3 class, still open for two tokens)

`analytics-service/services/equity_reconstruction.py`, `_read_bybit_uta_mark`, the exits that return a stored token with no
log line:

1. NEW in this diff: the `totalWalletBalance` cap (`return "uta_wallet_mismatch"` after the `our_wallet` comparison). It stores
   the same token as the real price disagreement, so a night refused because the account-level wallet is above W_u looks like
   a ticker-vs-Bybit price mismatch in the refusal row. PROD stores only the token (CONTEXT), so nobody can tell which branch
   fired without another probe run, which is how 2026-11-30 to 2026-12-19 went unexplained.
2. Pre-existing and left by fixer A on scope grounds (REVIEW-FIX says so): the early `uta_totals_unreadable` exits for an
   unknown `marginMode` (a new Bybit margin mode such as portfolio margin is the foreseeable one), a non-list `coin`, an
   unreadable `borrowAmount`, and a missing `totalEquity` or `totalWalletBalance`. They share the token with the five logged
   coin-level causes, so the logged reasons now only explain part of the token.
3. The `our_wallet` vs W_u comparison (`uta_wallet_mismatch`, the price disagreement itself) is also silent.

Hidden errors: a Bybit reply with a new margin mode, a partial or stale account-level block, a coin-list shape change, a real
ticker disagreement; all land on two tokens with no way to separate them after the fact.

User impact: a key refused every night with a token that cannot be diagnosed from PROD.

Minimal fix (same pattern the diff already uses, one WARNING each, closed vocabulary, no values): reuse
`_BYBIT_COIN_ROWS_REFUSED` or add a sibling format `"bybit uta mark: %s reason=%s"` and log before each return, for example
`reason=margin_mode_unknown | coin_list_shape | borrow_amount_unreadable | totals_missing | wallet_vs_ticker |
total_wallet_over_unweighted`. Add one parametrised caplog test beside `test_each_unreadable_totals_cause_logs_one_closed_reason`
asserting each line and the absence of symbols and amounts, and watch it go RED with the calls demoted to `debug`.

## Not raised (LOW or below)

- F1 guard covers an implied BTC price of exactly 0 only. A BTC row with a tiny non-zero `usdValue` plus a failing BTC ticker
  can still be cleared as dust by `_drop_bybit_dust_unpriced`; needs a gross Bybit price fault and a ticker failure together.
- The combine still reads the stable-only `equity` as the realized-series base on a close-missing night when the realized era
  is not frozen (never-marked key). Pre-existing, outside WR-01's ladder scope, none on PROD.
- `totalWalletBalance` has no lower bound (see F2 row).
- Marker dated by a mark the OLD worker stored on the deploy day: accepted in CONTEXT, needs the CHANGELOG line.
