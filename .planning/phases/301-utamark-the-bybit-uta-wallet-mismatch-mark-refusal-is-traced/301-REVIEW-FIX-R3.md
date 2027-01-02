---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
reviewed: 2026-12-21T06:25:25Z
depth: standard
files_reviewed: 4
files_reviewed_list:
  - analytics-service/services/equity_reconstruction.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_bybit_btc_anchor_derive.py
  - analytics-service/tests/test_nav_marks_bybit_uta.py
findings:
  critical: 0
  warning: 0
  info: 0
  total: 0
  necessity: 0
status: clean
---

# Phase 301: Code Review Report, round 3 (fix plans 02-05, after fix round 2)

**Reviewed:** 2026-12-21T06:25:25Z
**Depth:** standard
**Files Reviewed:** 4
**Status:** clean

The fix diff is `git diff 219d6b313..9ad27c1a4 -- analytics-service`: 4 files, +109 / -6. I read it against the whole phase change, `git diff 14834266a..9ad27c1a4 -- analytics-service` (10 files, +2297 / -2589). The phase change also contains the probe script and its test, which were deleted in plan 02 (`2a58368a0`), and `tests/fixtures/bybit_uta_rows.py`. Earlier rounds reviewed both, and neither consumes the new log lines. The severity mapping is the same as in rounds 1 and 2: HIGH goes to `critical:` and MEDIUM to `warning:`. The brief asked for MEDIUM and above, so LOW items appear only under "Considered and not reported". Items that earlier rounds recorded as LOW or as accepted limits are not raised again.

I also read these, because a verdict depended on them:
- `_read_bybit_uta_mark` and `_bybit_coin_level_wallet` in full, plus `_price_wallet_totals` and `_drop_bybit_dust_unpriced`
- `_read_marked_equity_once_per_day` and its call site, including the `_btc_close_source` deferral and the warning past the cutoff
- `_write_nav_mark_for_this_derive`
- `nav_marks.build_mark_read`, for the order of its refusal ladder
- `exchange.fetch_bybit_anchor_with_btc`
- the key_inputs ladder and the stale-mark carry at `job_worker.py:13568-13640`
- the signature of `compose_allocator_equity`

## Summary

**Verification run.** Every command ran from `analytics-service/` with `nice -n 19` and the main checkout's venv. No source was edited.

- These five test files: `test_nav_marks_bybit_uta`, `test_bybit_btc_anchor_derive`, `test_nav_marks_l4_read`, `test_upnl_venues` and `test_allocator_equity_native_unpriced`. Result: `256 passed in 56.95s`, which matches the fixer's 256.
- Every other test file that names these exits or the mark read: `test_bybit_first_mark_freeze`, `test_legacy_allocator_jobs_retired`, `test_nav_marks_option_value`, `test_nav_marks_reads`, `test_nav_marks_writer` and `test_price_rule`. Result: `190 passed`.
- The derive and mark files that use `caplog` on Bybit paths: `test_derive_broker_dailies_dualmode`, `test_nav_marks_derive_apply`, `test_nav_marks_refusal_record`, `test_nav_marks_compose_roundtrip`, `test_nav_marks_composite`, `test_key_mode_linked_strategy_recompute`, `test_exchange` and `test_nullanchor_bound`. Result: `620 passed`. So none of these 19 files asserts that a newly logging path stays silent. I did not run the rest of the `caplog` and Bybit set, for example `test_job_worker.py`. Those files name neither the mark read nor its tokens.
- `mypy --strict --follow-imports=silent` on `services/equity_reconstruction.py` and `services/job_worker.py`: `Success: no issues found in 2 source files`.
- **Independent neuter of the new caplog arm.** I left the source alone. Instead, a scratch pytest plugin in the session scratchpad, loaded with `-p r3_neuter`, replaced the module logger's `warning` with `debug`. Under it, `-k every_remaining_refusal_exit` gave `8 failed, 102 deselected`. Without the plugin, all 8 pass. So the arm can fail, which agrees with the fixer's PROOF-01.
- I read `necessity-review.md`. It gives no necessity finding. The diff adds no guard: it adds log calls on existing refusal exits, one test and a comment. The exits themselves judge venue-reply data, which is a trust boundary, and the rubric's negative space excludes those.

**A real wallet mismatch still refuses.** The price check (`abs(W_u - our_wallet)` against `max($1, 0.5 % x |our_wallet|)`) is byte-unchanged in condition, tolerance and token. It still runs before the `totalWalletBalance` cap and before the BTC close check. Fix round 2 only added a `logger.warning` ahead of each `return`. These pass:
- `test_a_real_price_disagreement_still_refuses_by_name`, both cases (with and without a close)
- the five `test_wallet_cross_check_tolerance_edges` cases, including the `608.1` and `591.9` refusals on each side
- the new `price-disagreement` case, which asserts both the `uta_wallet_mismatch` token and the `price_disagreement` reason

### Round-2 findings: are they fixed, and do they match the decisions?

| Finding | Verdict | Evidence |
|---|---|---|
| **R2-WR-02** (`uta_wallet_mismatch` has two causes and neither is logged) | **Fixed. Matches CONTEXT** ("The two `uta_wallet_mismatch` causes log separate reasons: `price_disagreement` and `total_wallet_above_coin_level`"). | `equity_reconstruction.py:1092` logs `price_disagreement` and `:1097` logs `total_wallet_above_coin_level`. Both use `_BYBIT_WALLET_MISMATCH = "bybit uta mark: uta_wallet_mismatch reason=%s"`. The token in each line equals the token returned. The format takes one closed word only, so no amount, symbol or key id can reach the line (T-13). Each exit logs exactly once: the arm asserts `lines == [exact line]`. |
| **N1** (other `_read_bybit_uta_mark` exits with no log) | **Fixed for every exit N1 listed. The CONTEXT sentence is wider than what shipped.** CONTEXT says "Every refusal exit of `_read_bybit_uta_mark` logs a closed reason". These exits still log nothing: two `balance_error` shape exits (`:1031-1032`, `:1033-1040`), `account_mode_unsupported`, `isolated_margin_unsupported`, `borrow_present` and the BTC-close `wallet_unpriced` (`:1101`). I rate the gap LOW, not MEDIUM; the evidence is in the first LOW below. The phase agent should either amend "every" to "every exit whose token has more than one cause" or add one closed word to the two `balance_error` shape exits. | New lines: `margin_mode_unknown` (`:1049`), `coin_list_shape` (`:1054`, `:1059`), `borrow_amount_unreadable` (`:1063`), `totals_missing` (`:1073`) and `ticker_unpriced` (`:1079`, a new sibling format `_BYBIT_WALLET_UNPRICED`). `coin_level is None` (`:1082`) stays without a line of its own, and that is correct: `_bybit_coin_level_wallet` logs one reason on every `None` it returns, so the exit logs once. The `usd_sum_vs_total_equity` exit already logged. The fixer left some tokens unlogged and gave a reason for each in the REVIEW-FIX-R2 record; see the first LOW below. |
| **R2-WR-01** (a book whose only key is left out goes to the rebuilding panel with the key unnamed) | **Fixed as option (a). Matches CONTEXT** ("pinned by a one-key compose test"; no compose or frontend change). | `test_a_one_key_book_whose_only_key_is_left_out_has_no_curve_that_night` runs the real derive at `T_CUTOFF` with `WITHOUT_CLOSE` and the $25,000 shape. It asserts `anchor_usd is None` and `anchor_null_reason == "native_unpriced"`. It then feeds those values through the real `compose_allocator_equity` with the documented positional signature (`returns, flows, anchors, null_reasons`) and asserts `curve == []`, `degrade_reasons == ["no_anchored_keys"]` and the `native_unpriced_key_omitted` flag. By reasoning, not by a neuter I ran (the fixer did not run PROOF-01 on this arm either), the test goes RED in two cases. It goes RED if the anchor arm is removed: round 1 recorded exactly that neuter as `assert 25000.0 is None` on the sibling arm with the same derive shape. It also goes RED if the compose stops treating `native_unpriced` as a by-name omission, because `degrade_reasons` would then carry more than `no_anchored_keys`. The corrected comment at `job_worker.py:13570-13575` now matches the code: `_btc_close_unpriced` requires `_anchor_mark is None`, and a stored label-day mark anchors on itself. The CHANGELOG and SUMMARY lines that record the limit are deferred to the ship step. The fixer says so in its record, and CLAUDE.md's CHANGELOG rule puts the entry in the release commit. That is an open record item for `/gsd-ship`, not a source defect. |

### Fix diff in the context of the whole phase: new MEDIUM+ issues

None found. I checked these:

- **Can a new log line change a refusal or a mark?** No. Every addition is a `logger.warning(...)` directly ahead of an existing `return`. No condition, order, tolerance or token moved. The comment edit in `job_worker.py` touches no code.
- **Can a new line leak an amount, a symbol or a key id?** No. All three formats take a single literal reason word. None of the new call sites passes a variable.
- **Can a new line raise?** No. The `%s` takes a literal string, and the module logger is a plain `logging.Logger`. A broken log handler cannot reach the derive differently than the round-1 lines already could.
- **Is a new reason word misleading?** I checked whether `wallet_unpriced` can come from the BTC-close exit (`:1101`, still silent), so that a missing `ticker_unpriced` line would point the wrong way. `btc_close=None` with BTC held in the coin rows has three possible sources:
  - The `_btc_close_source` state is `missing` past the cutoff. That night logs `bybit btc close still missing past the cutoff`.
  - The state is `missing` before the cutoff with the day already marked. Then `_read_marked_equity_once_per_day` returns the stored row and never calls the read.
  - The anchor read failed, so the state stays `unused`. Then `build_mark_read` returns `balance_error` ahead of the caller's token (`nav_marks.py`, `if balance_error ...` is judged before `refusal`), so `wallet_unpriced` is never stored for that night.

  So a stored `wallet_unpriced` with no `ticker_unpriced` line does mean the close was missing. The only gap is a key that changes its holdings between the anchor read and the mark read seconds later, which is not a realistic case.
- **Do the new arms test what they say?** The parametrised cases reach the intended exits. Each asserts the returned token as well as the line, so a case that hit an earlier exit would fail on the token. The forbidden-substring check is redundant with the exact-line assertion, but harmless.

## Narrative Findings (AI reviewer)

No MEDIUM, HIGH or CRITICAL findings.

### Considered and not reported (LOW or below)

- **CONTEXT says "every refusal exit" logs, but some exits still log nothing.** Silent exits remain:
  - two `balance_error` exits: the reply-shape `KeyError`/`TypeError` exit and the empty or non-dict list exit
  - `account_mode_unsupported`, `isolated_margin_unsupported` and `borrow_present`
  - `wallet_unpriced` for a held BTC with no usable close

  The fixer gave a reason for each in the REVIEW-FIX-R2 record. That reason holds for the single-cause tokens and for the BTC-close exit (see the bullet on reason words above). For `balance_error` I traced every producer of a stored Bybit `balance_error`, to decide whether this is the F3/N1 class (MEDIUM: the causes cannot be told apart):
  - **Producers that log:** the anchor read's failures (`_fetch_bybit_stable_sum` logs each of its three `None` exits, and a malformed BTC leg logs an ERROR); a raised mark read (`bybit uta mark: venue read failed exc_class=...`); a 429 on the mark read (`nav mark read rate limited`).
  - **Producers that log nothing:** the mark read's two reply-shape exits, and `build_mark_read`'s `usdt_wallet_usd is None` arm. That arm is a clean anchor read whose total is at or below 0, which is an empty account.
  - **Can the two silent producers be told apart?** Yes. The `usdt_wallet_usd is None` night also stores `anchor_null_reason = "balance_error"` with a null anchor in the key's `key_inputs` row (`_anchor_basis is None`). On a shape-exit night the anchor is present.

  So every stored `balance_error` can be pinned to one cause from the log plus the `key_inputs` row. That is weaker than a reason word, but it is not the blind spot F3 and N1 were rated for, and neither token is the one this phase traced. LOW.
- **The R2-WR-01 test docstring claims more than the test checks.** It says the test "goes RED only if the limit changes (option (b), carrying the key into the refusal payload, ...)". Option (b) would change the job's `compose_empty` refusal payload (`allocator_equity_derive.refusal_payload` via `job_worker.py`'s empty-compose branch). The test asserts only `compose_allocator_equity`'s output, which option (b) need not change. So the user-visible half of the limit (the rebuilding panel, with the key unnamed) is described but not pinned. If option (b) ever lands, this test stays green and the recorded limit goes stale quietly. That is the harmless direction, because the outcome improves. LOW.
- **`ticker_unpriced` can come with a second WARNING.** On a raised ticker read, `_price_wallet_totals` already logs `fetch_ticker failed (<class>)`, so that refusal produces two lines. The arm filters on the `bybit uta mark:` prefix, so "one line" holds within that prefix. The two lines carry different facts: the exception class, and the refusal reason. Not a defect.

---

_Reviewed: 2026-12-21T06:25:25Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
