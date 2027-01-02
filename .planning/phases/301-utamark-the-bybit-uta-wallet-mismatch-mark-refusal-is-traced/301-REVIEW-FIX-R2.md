---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
reviewed: 2026-12-21T05:55:20Z
depth: standard
files_reviewed: 4
files_reviewed_list:
  - analytics-service/services/equity_reconstruction.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_bybit_btc_anchor_derive.py
  - analytics-service/tests/test_nav_marks_bybit_uta.py
findings:
  critical: 0
  warning: 2
  info: 0
  total: 2
  necessity: 0
status: issues_found
---

# Phase 301: Code Review Report, round 2 (fix plans 02-05, after fix round 1)

**Reviewed:** 2026-12-21T05:55:20Z

**Depth:** standard. The fix diff is `git diff c218d87d4..30ed85299 -- analytics-service`, read against the whole phase change `14834266a..30ed85299`. I opened these readers and callees because a verdict depended on them:
- `allocator_equity_compose.compose_allocator_equity`: the `native_unit_keys` / `native_unpriced_keys` / `omitted_by_name` buckets, the fourth bucket and the `unpriced_native_keys` builder
- `read_native_key_inputs`
- the compose job's key_inputs loader, departed-key reasons, stitch-source flows, no-capital candidates and empty-compose branch (`job_worker.py` about :21275-21860 and :22856)
- `allocator_equity_derive.refusal_payload`
- `_read_marked_equity_once_per_day`
- `_BybitBtcCloseSource`
- `fetch_bybit_anchor_with_btc` and the Bybit arm of `fetch_account_equity_and_upnl_usd`
- the frontend readers `queries.ts` (`readUnpricedNativeAccounts`, `classifyUnpricedEntry`, `untrustworthyRebuildReason`), `departed-history.ts` (`departedAnchorOf`), `degrade-warnings.ts` (`allocation.unpriced-whole`, `A-CONTACT-CHECK`) and `AllocationDashboardV2.tsx` (`isRebuilding`, `UnpricedAccountNote`)

**Files Reviewed:** 4

**Status:** issues_found

The severity mapping is the same as in `301-REVIEW-FIX.md`: HIGH goes to `critical:` and MEDIUM to `warning:`. The brief asked for MEDIUM and above only, so LOW items appear only under "Considered and not reported". New findings carry an `R2-` prefix so they do not collide with round 1's `WR-01..04`.

## Summary

**Verification run (from `analytics-service/`, `nice -n 19`, the main checkout's venv):**
- The test files `test_nav_marks_bybit_uta`, `test_bybit_btc_anchor_derive`, `test_nav_marks_l4_read`, `test_upnl_venues` and `test_allocator_equity_native_unpriced`: `247 passed in 47.47s`.
- Two scratch drivers outside the repo, with no source edited. One ran the real compose with a one-key book (R2-WR-01). The other ran the real `read_marked_equity_usd` on the cap and price-disagreement replies (R2-WR-02).
- `necessity-review.md` was read. It gives no necessity finding: every new guard is on venue-reply data, which is a trust boundary.

### Round-1 findings: are they fixed?

| Finding | Verdict | Evidence |
|---|---|---|
| WR-01 (a) stored-mark key | Fixed, matches CONTEXT | `_btc_close_unpriced` (`job_worker.py:13575`) is true only when `_btc_close_source.state == "missing"` and no label-day mark is anchored. The close reader is awaited only after a clean stable read with a non-zero BTC quantity (`fetch_bybit_anchor_with_btc`). The Bybit arm of `fetch_account_equity_and_upnl_usd` returns that function's `balance_error` unchanged (`exchange.py:4700-4707`). So `missing` implies BTC is held and `balance_error` is False, and the new arm cannot relabel a read failure. The carry then runs with the reason cleared (`:13621`, `:13638`). The arm `..._with_a_stored_mark_carries_the_last_mark` covers BTC only, $50 and $25,000. |
| WR-01 (b) never-marked key | Fixed for a book with at least one other counted key; **gap for a book whose every key is omitted (R2-WR-01)** | `native_unpriced` puts the key into `native_unpriced_keys`, hence `omitted_by_name`. That keeps it out of `unanchored_return_keys` and `null_anchor_without_returns`, so neither `NO_ANCHOR` nor `DROPPED_KEY` is raised. The key does not reach the no-capital exit (`_NO_CAPITAL_ANCHOR_REASONS` is `dust` and `nonpositive`). `read_native_key_inputs` returns `None` for a payload with no native fields, so the MT5 T1 branch is skipped. The list entry is `{"day": None, "reason": "day_unknown"}`, which `classifyUnpricedEntry` reads as `whole`. The departed reader words `native_unpriced` by name. |
| WR-01: non-Bybit and no-BTC paths | Unchanged | Off Bybit, `_btc_close_source` is `None` (initialised at `:8857`). A Bybit key with no BTC leaves it `unused`. An unreadable store returns FAILED before the ladder. In each case `_btc_close_unpriced` is False, the carry condition reduces to the original `_anchor_null_reason is None`, and the new `if` is a no-op. |
| WR-02 / F4 marker heal | Fixed, matches CONTEXT | The W3 branch calls `_record_basis_change_once` for Bybit with `_stored_nav_mark.mark_day`. `_read_marked_equity_once_per_day` only ever returns the row for `mark_day_for(_utc_now())`, the closed day, so an older row cannot be written and then kept by `ignore_duplicates`. A failure is now an ERROR with rule, day and `code`, sent to Sentry. **Residual, recorded rather than raised:** the heal needs a second derive on the same label day. Where none runs, the next night's new-mark branch still dates the marker a day late. That failure is now loud and backfillable. |
| WR-03 tight usdValue-sum tolerance | Fixed, matches CONTEXT | The tolerance is `max(0.01, 1e-6 x |TE|)`. The one measured reading (`301-PROBE-RESULT.md` k5, `usd_sum_vs_total_equity` -6.59e-14) sits far inside it. Every fixture passes. No concrete legitimate reply that fails was found, and a failure is a named refusal, never a wrong mark. CONTEXT accepts that, so it is not a finding. |
| F1 BTC at price 0 | Fixed | The `btc_zero_price` arm sits after `qty == 0.0: continue`, so only a held BTC row refuses. Other coins keep the zero-leg rule. |
| F2 totalWalletBalance cap | Fixed in logic; **its refusal cannot be told apart from the price check (R2-WR-02)** | The cap is one-sided, uses the existing wallet tolerance, and is judged after the price check. The live reading (`twb_vs_ours_all` -0.0168) passes it. No legitimate reply above W_u was found: the weighting only removes value, on the same index price. |
| F3 log causes | Fixed for the five `uta_totals_unreadable` causes and the missing close past the cutoff | Both have caplog arms. |
| WR-04 G10 | Fixed; the test can fail | The arm feeds a realized record dated 2026-02-27 and asserts `account_balance == 150000.0` against a live anchor of `149000.0`. The neuters recorded in `301-REVIEW-FIX.md` go RED at 149000.0 (freeze ignored) and 159000.0 (base on `nav`). The three figures differ, so each wrong base is caught. `more_patches` is applied after the default patches, so the trades patch takes effect. |

**A real wallet mismatch still refuses.** `abs(W_u - our_wallet)` uses the unchanged tolerance and runs before the cap and the BTC close check. `test_a_real_price_disagreement_still_refuses_by_name` still passes. Its `totalWalletBalance` (150000) is below W_u (156250), so that arm passes on the price check alone. A scratch run confirmed it: `price disagreement -> uta_wallet_mismatch`.

**Considered and not reported (LOW or below, or not traced):**
- **The new arm sits ahead of `flow_drop`, and a successful carry clears the reason.** A $25,000-shape key with a dropped non-finite flow would now end anchored where it used to end null. The epilogue's own comment says such flows "already passed the honest core" (`validate_flow_shape` rejects non-finite), so I found no reachable producer.
- **`_btc_usd_item` types `totalWalletBalance` 1600.4.** That is above W_u in the `wallet-mismatch-low` arm (`test_nav_marks_bybit_uta.py:383`, W_u 1590), so that arm passes on the cap as well as on the price check. The low-side price check is still pinned alone by the `591.9` arm of `test_wallet_cross_check_tolerance_edges`, whose `totalWalletBalance` is now 1590.
- **The F3 warning past the cutoff logs `api_key=<id>`.** The `_BybitBtcCloseSource` docstring says no line carries a key id, but the derive's own lines routinely carry `api_key`.
- **The comment at `job_worker.py:13569-13573`** says `_btc_close_unpriced` covers the case where the day's mark is already stored. That case anchors on the stored mark and does not set the flag.
- **`allocation.unpriced-whole` ends with `A-CONTACT-CHECK`** ("Use the contact form to have it checked."). For a Bybit close that lands the next night, a wait action would be the true one. This is copy only.
- **Not traced:** MT5 keys also get a poll-side `native_unpriced:<key>` marker row, and this Bybit omission writes none. The holdings, exposure and scenario surfaces therefore still count the Bybit key on a night the book omits it. I did not trace whether any surface assumes the two travel together. The book's own note names the key, except in R2-WR-01's shape.

## Narrative Findings (AI reviewer)

## Warnings

### R2-WR-01 (MEDIUM, user-facing): a book whose only key is a never-marked BTC Bybit key past the cutoff goes to the rebuilding panel with the key unnamed, against CONTEXT's "never takes the book down (P-9)"

**File:** `analytics-service/services/job_worker.py:13600-13605` (the new `native_unpriced` arm), `analytics-service/services/allocator_equity_compose.py:656-666` (`omitted_by_name`), `analytics-service/services/job_worker.py:22856-22876` (empty-compose branch), `analytics-service/services/allocator_equity_derive.py:308` (`refusal_payload`, `flags: []`), `src/lib/queries.ts` `untrustworthyRebuildReason` (`compose_empty` alone maps to `awaiting_derivation`), `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx:142` and `:341` (the note is gated on `!isRebuilding`)

**Issue:** The CONTEXT decision for WR-01 reads: "A key with no stored mark is left out of the book BY NAME and never takes the book down (P-9)". P-9 reads: "It never puts the whole book into 'rebuilding'". The fixer's proof composes the omitted key beside a priced USD key, and in that shape the claim holds.

When the omitted key is the book's only key, or every other key is also omitted, nothing is left to compose. I drove the real compose with key B alone, `native_unpriced`:

```text
curve_len 0 trust True degrade ['no_anchored_keys'] flags ['honest_empty', 'native_unpriced_key_omitted'] unpriced [{'api_key_id': 'B', 'day': None, 'reason': 'day_unknown'}]
```

With an empty curve the job does not persist that payload. It writes the `compose_empty` refusal row (`:22856`, since `is_trustworthy` is True). `refusal_payload` writes `flags: []` and no key list. The reader maps `compose_empty` alone to `awaiting_derivation`, which is not `ready`, so `isRebuilding` is true, and `UnpricedAccountNote` renders only when `!isRebuilding`. The owner sees the whole book as rebuilding with no account named, which is the outcome P-9 forbids.

Before the fix round, and after it, per shape (real compose, one-key book with returns):

| Shape | Before (stable-only ladder) | After (`native_unpriced`) |
|---|---|---|
| BTC only | `balance_error`: `dropped_key, no_anchor, no_anchored_keys`, so a rebuilding panel | rebuilding panel |
| $50 USDT | `dust` with returns: `dropped_key, no_anchor, no_anchored_keys`, so a rebuilding panel | rebuilding panel |
| $25,000 USDT | anchored 25000.0: a curve (`curve_len 3`, trustworthy), at a level understated by the BTC leg | **rebuilding panel** |

For the BTC-only and $50 shapes the panel is not new. For the $25,000 one-key book this fix round turns a drawn curve, which was understated, into the rebuilding panel. That is a behaviour change for the night, and it is user-facing. It mirrors MT5's accepted MR-FR-01 handling of an all-omitted book (`compose_empty` is a wait). Reaching it needs a never-marked BTC-holding Bybit key, the close still missing past 06:00Z, and no other counted key. CONTEXT says no such key is on PROD.

The finding is MEDIUM rather than LOW for two reasons. The phase now claims P-9 for this case, in CONTEXT and in the `301-REVIEW-FIX.md` record, and the claim is false for this shape. And nothing pins or records the shape.

**Fix:** Pick one:
- **(a) Record it and pin it.** Add the all-omitted shape as a known limit in the ship CHANGELOG and the phase SUMMARY: "a book whose only counted key is left out reads as rebuilding for that night, as MR-FR-01 does for MT5". Correct the CONTEXT and REVIEW-FIX sentences that claim P-9 here. Add an arm that runs the real compose with the omitted key alone and asserts `no_anchored_keys` with an empty curve, so the limit cannot change silently.
- **(b) Keep the name on the empty path.** Pass `unpriced_native_keys` and `native_unpriced_key_omitted` into the `compose_empty` refusal payload. Then let the rebuilding panel render the `allocation.unpriced-whole` sentence. This needs new reader work, so it is the larger change.

(a) is the minimal closure consistent with the existing MT5 decision. Either way it amends a CONTEXT claim, so the phase agent or the founder should rule.

### R2-WR-02 (MEDIUM, diagnosability, same class as round-1 F3): `uta_wallet_mismatch` now has two causes, and neither logs which one fired

**File:** `analytics-service/services/equity_reconstruction.py:1075-1082`. The price check and the new F2 cap both `return "uta_wallet_mismatch"` with no log line.

**Issue:** Before the fix round, `uta_wallet_mismatch` meant one thing: Bybit's coin-level wallet W_u disagrees with our ticker-priced wallet. F2 adds a second, unrelated cause behind the same token: `totalWalletBalance` above W_u by more than the wallet tolerance, which signals a stale or stitched account-level block. Neither return logs a reason. The derive's refusal line (`nav mark refused (token=uta_wallet_mismatch ...)`) and the owner-only refusal row carry only the token. CONTEXT records that PROD stores only the token, never Bybit's totals.

Reproduced on the real `read_marked_equity_usd`, with the root logger at DEBUG:

```text
twb 151000 -> uta_wallet_mismatch            # the cap; no log line
price disagreement -> uta_wallet_mismatch    # the price check; no log line
```

This phase exists because `uta_wallet_mismatch` refused id-17-BYBIT-1 for three weeks (2026-11-30 to 2026-12-19), and a production probe was needed to learn why. Round 1 rated the identical blind spot on `uta_totals_unreadable` MEDIUM (F3), and the fixer closed it there with a closed-vocabulary reason for each cause. The F2 cap re-opens that blind spot on the very token this phase was about. CONTEXT's F3 bullet was scoped to `uta_totals_unreadable` because the cap did not exist when it was written.

**Fix:** One WARNING per return, with a closed reason word and no coin symbol or amount (T-13), in the shape of `_BYBIT_COIN_ROWS_REFUSED`:

```python
_BYBIT_WALLET_MISMATCH: Final[str] = "bybit uta mark: uta_wallet_mismatch reason=%s"
...
if abs(coin_level.wallet_usd - our_wallet) > max(...):
    logger.warning(_BYBIT_WALLET_MISMATCH, "price_disagreement")
    return "uta_wallet_mismatch"
if total_wallet - coin_level.wallet_usd > max(...):
    logger.warning(_BYBIT_WALLET_MISMATCH, "total_wallet_above_coin_level")
    return "uta_wallet_mismatch"
```

Add a caplog arm with one case per reason. It should assert the exact line and the absence of amounts, in the style of `test_each_unreadable_totals_cause_logs_one_closed_reason`. Run the PROOF-01 neuter: demote the two calls to `debug` and watch the arm go RED.

---

_Reviewed: 2026-12-21T05:55:20Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Fix round 2

Fixer: Claude (gsd-code-fixer), 2026-12-21, on branch `phase-301-utamark`. Decisions applied as written in `301-CONTEXT.md`, "Phase-agent decisions at code review round 2". Minimal fixes; the round-2 LOW items were not touched.

### R2-WR-02 and N1 (`uta_wallet_mismatch` has two causes, other refusal exits log nothing): fixed

**Commit:** `b4f006b38`. **Files:** `analytics-service/services/equity_reconstruction.py`, `analytics-service/tests/test_nav_marks_bybit_uta.py`.

Every remaining silent refusal exit of `_read_bybit_uta_mark` now logs one WARNING with a closed reason word and no coin symbol, quantity or amount:

| Stored token | Reason word | Exit it names |
|---|---|---|
| `uta_wallet_mismatch` | `price_disagreement` | our ticker-priced wallet disagrees with Bybit's coin-level wallet W_u |
| `uta_wallet_mismatch` | `total_wallet_above_coin_level` | `totalWalletBalance` above W_u beyond the wallet tolerance (the F2 cap) |
| `uta_totals_unreadable` | `margin_mode_unknown` | `marginMode` absent or not a known mode |
| `uta_totals_unreadable` | `coin_list_shape` | `coin` is not a list, or a row is not a dict |
| `uta_totals_unreadable` | `borrow_amount_unreadable` | a `borrowAmount` missing or not finite |
| `uta_totals_unreadable` | `totals_missing` | `totalEquity` or `totalWalletBalance` missing or not finite |
| `wallet_unpriced` | `ticker_unpriced` | a held coin left unpriced after the dust drop. It had no line of its own: `_price_wallet_totals` logs only a raised ticker read, not a ticker that answers without a usable price. |

Formats: the existing `_BYBIT_COIN_ROWS_REFUSED` for the four `uta_totals_unreadable` reasons, plus two siblings `_BYBIT_WALLET_MISMATCH` (`"bybit uta mark: uta_wallet_mismatch reason=%s"`) and `_BYBIT_WALLET_UNPRICED`. The other `uta_totals_unreadable` exits (coin-level causes and `usd_sum_vs_total_equity`) already logged. The `wallet_unpriced` exit for a BTC holding with no usable close was left alone: its caller (`job_worker.py`, the close-missing arm) logs the missing close past the cutoff, and before the cutoff the derive defers and does not read the mark. The tokens `balance_error`, `account_mode_unsupported`, `isolated_margin_unsupported` and `borrow_present` name their cause already and were left alone.

**Test:** `test_every_remaining_refusal_exit_logs_one_closed_reason` (8 parametrised cases, one per exit above, `coin_list_shape` twice for the two shapes), beside `test_each_unreadable_totals_cause_logs_one_closed_reason`. It asserts the exact line and the absence of symbols and amounts.

**PROOF-01** (byte backup `er.fixed1.py` of the fixed source, outside the repo; the eight new calls demoted from `warning` to `debug` with sed):

- RED: `8 failed, 5 passed, 97 deselected in 34.46s` (`pytest tests/test_nav_marks_bybit_uta.py -k closed_reason`; the 8 failures are exactly the new test's 8 cases, the 5 passes are round 1's test)
- Restore: `cp` from the backup, then `cmp` printed `CMP_OK`
- GREEN: `13 passed, 97 deselected in 32.83s`

### R2-WR-01 (all-omitted one-key book reads as rebuilding, key unnamed): fixed as option (a), test and comment only

**Commit:** `364349f2f`. **Files:** `analytics-service/tests/test_bybit_btc_anchor_derive.py`, `analytics-service/services/job_worker.py`. No compose or frontend change.

- **Test:** `test_a_one_key_book_whose_only_key_is_left_out_has_no_curve_that_night`. The only key is a never-marked BTC-holding Bybit key ($25,000 USDT beside the BTC) whose close is missing past the cutoff. It is put through the real derive (as fixer B's WR-01 tests do), then the real `compose_allocator_equity`. It asserts the documented limit: `curve == []`, `degrade_reasons == ["no_anchored_keys"]` and the `native_unpriced_key_omitted` flag. The docstring cites the CONTEXT round-2 decision and MR-FR-01.
- **PROOF-01: not run, by choice.** The test pins an accepted limit, not a gate, and it fails when the limit changes by construction (it asserts the two outcomes the limit consists of). Result: `1 passed` in the targeted run.
- **Comment:** `job_worker.py` (the `_btc_close_unpriced` block, WR-01) no longer says the flag covers a day whose mark is already stored. It now says the flag is set when the close is missing and the label-day mark is not anchored, and that a stored day mark anchors on that mark and leaves the flag off.
- **Not done here, by CONTEXT:** the CHANGELOG and SUMMARY lines recording the limit belong to the ship step. The founder may overrule under P-9.

### Verification

- `tests/test_nav_marks_bybit_uta.py`, `tests/test_bybit_btc_anchor_derive.py`, `tests/test_nav_marks_l4_read.py`, `tests/test_upnl_venues.py`, `tests/test_allocator_equity_native_unpriced.py`: `256 passed in 82.81s` (247 before, plus 9 new).
- CI mypy strict (`--strict --follow-imports=silent`, the CI file list): `Success: no issues found in 153 source files`.
