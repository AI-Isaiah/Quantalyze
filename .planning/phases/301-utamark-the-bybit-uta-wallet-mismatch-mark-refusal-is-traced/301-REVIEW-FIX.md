---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
reviewed: 2026-12-21T04:54:44Z
depth: standard
files_reviewed: 8
files_reviewed_list:
  - analytics-service/services/equity_reconstruction.py
  - analytics-service/services/exchange.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/fixtures/bybit_uta_rows.py
  - analytics-service/tests/test_bybit_btc_anchor_derive.py
  - analytics-service/tests/test_nav_marks_bybit_uta.py
  - analytics-service/tests/test_nav_marks_l4_read.py
  - analytics-service/tests/test_upnl_venues.py
findings:
  critical: 0
  warning: 4
  info: 0
  total: 4
  necessity: 0
status: issues_found
---

# Phase 301: Code Review Report (fix plans 02-05)

**Reviewed:** 2026-12-21T04:54:44Z
**Depth:** standard. Scope is `git diff 14834266a..132156da3 -- analytics-service`. Callees and readers were opened where a finding depended on them: `nav_marks.build_mark_read`, `native_to_usd.price_live_balance`, `benchmark.read_btc_closes`, `_realized_era_frozen_at_first_mark`, the key_inputs anchor ladder, `allocator_equity_compose` null-anchor buckets and the compose's `_load_key_inputs`.
**Files Reviewed:** 8. Deleting `scripts/utamark_probe.py` and `tests/test_utamark_probe.py` is intended, and no live reference to either remains outside CHANGELOG history.
**Status:** issues_found

Plan 01's review stays in `301-REVIEW.md` and is not touched here. Severity mapping matches that file: HIGH goes to `critical:` and MEDIUM to `warning:`. The brief asked for MEDIUM and above only, so no LOW or INFO item is listed.

## Summary

**Sources read:**
- `301-CONTEXT.md` (Q1, Q2, W3)
- `301-RESEARCH.md` `## Fix research`, with the pre-ship reads P1-P3
- `301-PROBE-RESULT.md`
- `.planning/REQUIREMENTS.md` P-1..P-17
- the `must_haves` truths of plans 02-05
- the deviation and known-limit sections of the 02-05 SUMMARYs
- `necessity-review.md`, which gave no necessity finding

**What holds (traced, not taken on trust):**
- **Cause fix (Q2).** The gate compares our ticker wallet with W_u = sum(walletBalance x usdValue/equity) from the same reply. The tolerance and the token are unchanged. Both sides take quantities from `walletBalance`, so the check is our ticker price against Bybit's index price. A coverage difference between ccxt's `total` and the raw rows still shows up as a mismatch. A real price disagreement refuses by name, and the 8.0/8.1 edge arms would catch a widened constant.
- **Open profit.** `totalEquity - W_u` is on `totalEquity`'s own price basis, so `nav - open_pnl = W_u`. NAV stays `totalEquity` (P-3).
- **One-price D-04.** W_cmp restates only the BTC leg, at the close the anchor uses. `build_mark_read` is unedited, ETH still refuses `wallet_basis_mismatch`, and Binance is pinned.
- **Close wait.** An unreadable store is FAILED transient. A missing close before 06:00Z with no stored mark defers, claim-fenced, with no mark venue read. At or after 06:00Z the derive completes with a named `wallet_unpriced` row and `balance_error` False. The `T_CUTOFF` boundary is pinned.
- **Write-once marker.** It uses `ignore_duplicates=True` on PK `(allocator_id, kind)` (baseline `allocator_equity_derived_pkey`). The compose's orphan sweep reads only `key_inputs:%`. The only SQL delete on the table touches `equity_curve` and `key_inputs:<id>`. `FakeDb.insert_mark` honours `ignore_duplicates`, so G8 can fail.
- **Binance and OKX.** The new keywords are consumed only on the Bybit arms, and the derive passes neither keyword for another venue.

**Verification:**
- Phase files: 290 passed (`test_nav_marks_bybit_uta`, `test_nav_marks_l4_read`, `test_upnl_venues`, `test_bybit_btc_anchor_derive`, `test_bybit_first_mark_freeze`, `test_price_rule`).
- Wider set from the RESEARCH validation table: 856 passed, 1 skipped, 1 deselected (`test_exchange`, `test_derive_broker_dailies_dualmode`, `test_job_worker`, `test_job_worker_flipretry`, `test_stitch_composite_job`, `test_nav_marks_composite`, `test_nav_marks_option_value`, `test_ccxt_implicit_contract` with the pin deselected, `test_legacy_allocator_jobs_retired`, `test_nav_marks_writer`, `test_nav_marks_derive_apply`).
- CI mypy strict: `Success: no issues found in 153 source files`.
- Everything ran from `analytics-service/` under `nice -n 19`.
- WR-01, WR-03 and WR-04 were reproduced with throwaway drivers outside the repo. No source was edited.

**Considered and not reported:**
- The completeness slack lands in open profit by identity, inside the unchanged tolerance. The defect in that guard is WR-03.
- Dust-sized BTC now waits for the close (a recorded known limit, `301-04-SUMMARY.md`).
- A Bybit strategy-mode derive now FAILS on an unreadable store (the W3 one-anchor decision).
- `test_non_usdt_wallet_holdings_refuse_the_mark` pins a state production cannot reach (LOW).

**Impact on the live key.** No finding touches id-17-BYBIT-1 on its measured composition: about $27.6k of stable coin plus BTC, with stored marks. That is why none is HIGH. Each one is reachable by a Bybit key the code accepts today.

## Narrative Findings (AI reviewer)

## Warnings

### WR-01 (MEDIUM, user-facing / data-integrity): past the cutoff with no close, a BTC-heavy Bybit key with little stable coin is stamped `balance_error` or `dust`, the stale-mark carry is skipped, and the whole book degrades (P-9)

**File:** `analytics-service/services/exchange.py:4452-4464` (`fetch_bybit_anchor_with_btc`, the stable-only fallback), `analytics-service/services/job_worker.py:11673-11697` (the state judgement continues past the cutoff), `analytics-service/services/job_worker.py:13557-13590` (the key_inputs anchor ladder and the stale-mark carry gated on `_anchor_null_reason is None` at :13573)

**Issue:** Plan 04 decided that past the cutoff "the anchor is today's stable-only value and balance_error stays False". P-9 says: "A missing price ... marks that day incomplete, naming the key ... It never puts the whole book into 'rebuilding'". The decision was only shown for an account with material stable coin.

The key_inputs ladder then judges that stable-only sum as if it were the key's capital:
- **BTC only:** `(None, False)` becomes `anchor_null_reason = "balance_error"`. A missing close is named as a read failure, which is the label research 3.5 forbids.
- **Stable at or below `DUST_NAV_FLOOR` ($100):** `"dust"`.

Either way `_anchor_null_reason` is set, so the MARKSOURCE stale-mark carry is skipped even when the key has stored marks. In `allocator_equity_compose.py` (the `unanchored_return_keys` bucket, about :661-680), a key with returns and a null anchor raises `NO_ANCHOR` plus `DROPPED_KEY`, which is blocking, so the book is untrustworthy for the night. A dust null with no returns is omitted silently (about :706-708).

For a never-marked key with material stable, `anchor_usd` is the stable-only figure and understates the key by its BTC leg with no signal. Research 3.5 records the history flip for this case, but no SUMMARY carries it. `301-04`/`05-SUMMARY.md` record only the deploy-time re-roll.

Reproduced through the real derive: the plan 04 harness `_run`, BTC 2.5 at 50000, `now=T_CUTOFF`, closes without 2026-03-01. The second set seeds a stored mark for 2026-02-28 by a prior run at 2026-03-01T00:10:30Z.

```text
no prior mark:
  btc-only    anchor=(None, False, 0.0, False)    anchor_usd=None     null_reason=balance_error refusal=wallet_unpriced
  usdt-50     anchor=(50.0, False, 0.0, False)    anchor_usd=None     null_reason=dust          refusal=wallet_unpriced
  usdt-25000  anchor=(25000.0, False, 0.0, False) anchor_usd=25000.0  null_reason=None          refusal=wallet_unpriced
prior stored mark (2026-02-28):
  btc-only    anchor_usd=None      null_reason=balance_error   (stale-mark carry skipped)
  usdt-50     anchor_usd=None      null_reason=dust            (stale-mark carry skipped)
  usdt-25000  anchor_usd=150000.0  null_reason=None            (carry works: the id-17 shape)
```

So a $125k key, marked or not, reads for the night as a failed read or as no capital. The pinning arm, `test_a_missing_close_at_the_cutoff_completes_and_refuses_wallet_unpriced_with_the_row`, uses 25000 USDT and cannot see this. Before the phase such a key was in this state every night, so this is not a regression against the old code. It is a gap in the missing-close contract this phase adds and claims under P-9.

**Fix:** The direction is that, when `_btc_close_source.state == "missing"` at or past the cutoff and BTC was held, the stable-only live read must not judge the key_inputs anchor. The recommended option, smallest and already used for id-17's shape, is to treat the live read as not judging, so the existing stale-mark carry supplies the last stored mark. A never-marked key then needs a by-name null reason rather than `balance_error` or `dust`. Its compose readers have not been traced in this review, so the planner chooses the token; `native_unpriced` plus `unpriced_close_day` is a candidate, but its departed-end rule in the compose must be checked first. Add at-cutoff arms for a BTC-only key and a $50-USDT key, with and without a prior stored mark.

### WR-02 (MEDIUM, data-integrity): a failed first marker write is swallowed and never healed, so `from_mark_day` is recorded one or more nights late, permanently

**File:** `analytics-service/services/job_worker.py:5605-5650` (`_record_basis_change_once`), `:8879-8886` (the W3 branch returns before any marker write), `:8996-9001` (the only call)

**Issue:** The marker is Q2's dated P-7/FX-07 record of the change day, and `ignore_duplicates=True` makes the first successful write final.

The write runs once, after a newly stored Bybit mark. Any exception is a WARNING with the class name only, and it is swallowed. Every later same-day derive finds the stored mark and returns through the W3 branch, which writes no marker, as plan 05's truth decides ("a found stored mark ... write[s] none").

So a single transient database error on the change night, after `write_nav_mark` succeeded, makes the next stored mark's day the permanent `from_mark_day`. Nothing retries it and nothing flags it. Phase 296 would show that date as the day the rule applies from. `test_a_failing_basis_change_write_logs_the_class_only_and_never_raises` pins the swallow, and no arm pins recovery.

For the live key, plan 06's Q3 read (`rule_from_mark_day` against the first new `mark_day`) would detect a late date after the fact. For any other allocator, nothing would.

**Fix:** Heal on the same day. In the W3 branch, for `venue == "bybit"`, call the idempotent writer with `_stored_nav_mark.mark_day`. `DO NOTHING` keeps any earlier day, so this cannot move a recorded date. This reverses plan 05's truth "a found stored mark writes none" and turns `test_a_found_stored_mark_writes_no_marker` red, so the planner must re-decide that truth and rewrite the arm. The rewritten arm should be: the first derive's marker upsert raises, and the second same-day derive writes the row with the same `mark_day`.

One edge to rule on: if a deploy lands mid-night after the old worker already stored that day's mark under the old rule, this heal would date the marker one day early. The live key had no old-rule marks after 2026-11-29.

### WR-03 (MEDIUM, data-integrity / money-math): the completeness guard does not prove `usdValue` is equity-based when open profit is under about 0.5% of equity, so a semantic drift would store a wrong open profit and pass every gate

**File:** `analytics-service/services/equity_reconstruction.py:1037-1044` (the `usd_sum` vs `totalEquity` guard), `:840-874` (`_bybit_coin_level_wallet`, price = usdValue / equity)

**Issue:** The whole derivation rests on A-F1: `usdValue` is the coin's EQUITY in USD. That was measured for two coins on one key on one day and is `[ASSUMED]` for every other coin, key and day. Research section 1 says the guard "proves `usdValue` is the equity-based figure", and the `_read_bybit_uta_mark` docstring repeats the claim.

That holds only when the open profit exceeds the guard's tolerance, `max($1, 0.5% x |totalEquity|)`. If `usdValue` were wallet-based, the sum of usdValue would differ from `totalEquity` by exactly the open profit, which passes whenever |UPL| < 0.5% of TE. The implied price then shrinks by wallet/equity, the gate and D-04 both stay inside their 0.5%, and the open profit comes out about doubled.

Reproduced on the real `read_marked_equity_usd`, USDT only: wallet 100000, `unrealisedPnl` 400, `equity` 100400, `usdValue` "100000" (wallet-based), `totalEquity` 100400, `totalPerpUPL` 400.

```text
(100400.0, 798.4063745019957, 99601.593625498)   # open 798.4 against a venue-reported totalPerpUPL of 400
```

The figure goes into the write-once `open_pnl_usd`, and `nav - open_pnl` (99601.6) is the Phase 300 freeze base for a future key's first mark. The error is bounded by about |UPL|, which is at most 0.5% of NAV, and it appears only if A-F1 fails somewhere. That is why this is MEDIUM and not HIGH.

**Fix:** Give the completeness guard its own NARROWER tolerance. This conflicts with plan 02's truth ("within the unchanged tolerance") and research section 1 ("no new tolerance" for the guards). Narrowing is not the widening the founder forbade, but it is a planner or founder call. The value is also the planner's: the probe measured `usd_sum_vs_total_equity` at -6.59e-14 on ONE key on ONE day, and too tight a guard can itself refuse nights by `uta_totals_unreadable`. Shape:

```python
_BYBIT_USD_SUM_TOLERANCE_REL: Final[float] = 1e-6  # value is the planner's call; probe read -6.59e-14
if abs(coin_level.usd_sum - total_equity) > max(
    _BYBIT_UPNL_TOLERANCE_USD, _BYBIT_USD_SUM_TOLERANCE_REL * abs(total_equity),
):
    return "uta_totals_unreadable"
```

Add an arm that drives the wallet-based `usdValue` reply above and expects `uta_totals_unreadable`. Either way, correct the docstring sentence that says the guard proves the semantics.

### WR-04 (MEDIUM, gate integrity, not data-integrity): G10 cannot fail on a freeze regression; it never reaches `_realized_era_frozen_at_first_mark`'s frozen branch

**File:** `analytics-service/tests/test_bybit_btc_anchor_derive.py:575-590` (`test_the_first_mark_holding_btc_freezes_its_base_at_the_unweighted_wallet`)

**Issue:** Plan 05 lists G10 as the PROOF-01 gate for the Phase 300 base: "the first stored mark of a key holding BTC has nav - open_pnl equal to Bybit's unweighted wallet, so `_realized_era_frozen_at_first_mark` freezes at that wallet". The arm discards `combine` and asserts only the stored `nav_usd - open_pnl_usd == 150000.0`. The tracer already pins that through `nav_usd == 159000.0` and `open_pnl_usd == 9000.0`.

The harness feeds `fetch_all_trades` an empty list. `_realized_era_frozen_at_first_mark` therefore returns `"no_realized_era_before_first_mark"` (job_worker `:7033`), and the live call runs. Measured on the arm's own run: `combine.call_args.kwargs["account_balance"] == 149000.0`, the live anchor, not the frozen 150000.0.

So a freeze that read the wrong figure, for example `totalWalletBalance` or the live anchor, would leave G10 green. The SUMMARY's G10 PROOF-01 claim overstates what the arm proves. The freeze code itself is unchanged by this phase and its input is pinned, which is why this is MEDIUM and not HIGH.

**Fix:** Drive the arm with at least one realized record dated on or before the mark day, so the freeze takes its frozen branch. Then assert `combine.call_args.kwargs["account_balance"] == 150000.0` (typed: 25000 + 2.5 x 50000), with `balance_error is False` and the wedge 0.0. Re-run the G10 neuter so it goes RED on this assertion.

---

_Reviewed: 2026-12-21T04:54:44Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Fix round 1 (fixer A)

Scope: the Bybit UTA mark gate in `analytics-service/services/equity_reconstruction.py` (`_bybit_coin_level_wallet`, `_read_bybit_uta_mark`) and `tests/test_nav_marks_bybit_uta.py`. Decisions followed: `301-CONTEXT.md`, "Phase-agent decisions at code review round 1". The `job_worker` findings belong to fixer B.

Phase tests after the round: `test_nav_marks_bybit_uta`, `test_nav_marks_l4_read`, `test_bybit_btc_anchor_derive`, `test_upnl_venues`: 215 passed (204 before the round, plus 11 new nodes). CI mypy strict: `Success: no issues found in 153 source files`.

PROOF-01 method for each new gate: neuter the fix in the source, run the node id, restore from a byte backup with `cp`, `cmp` it, run the node id again.

### F1 (SFH): fixed, commit 99e7609b0

A held BTC row with an implied price of exactly 0 returns `None` from `_bybit_coin_level_wallet`, so the read refuses `uta_totals_unreadable`. The zero-leg rule stays for every other coin. New test: `test_a_held_btc_priced_at_zero_is_unreadable_not_a_mark` (the BTC twin of the DUST test, BTC ticker failing).

- RED (guard neutered with `if False and ...`): `E       AssertionError: assert (34000.0, 9000.0, 149000.0) == 'uta_totals_unreadable'` then `1 failed in 34.09s`
- GREEN (restored, `cmp` clean): `1 passed in 36.69s`

### WR-03: fixed, commit c2359755b

The usdValue-sum vs `totalEquity` check has its own named constants, `_BYBIT_USD_SUM_TOLERANCE_USD = 0.01` and `_BYBIT_USD_SUM_TOLERANCE_REL = 1e-6`, with the probe's measured -6.59e-14 cited in the comment. The docstring no longer says the guard proves the semantics under the wallet tolerance. New test: `test_a_wallet_based_usd_value_with_a_small_open_profit_is_unreadable` (the reviewer's reproduction). Every existing fixture, including `tests/fixtures/bybit_uta_rows.py` and the tolerance-edge arms, passes unchanged under the tight tolerance (206 passed).

- RED (check put back on the wallet tolerance): `E       AssertionError: assert (100400.0, 798.4063745019957, 99601.593625498) == 'uta_totals_unreadable'` then `1 failed in 34.56s`
- GREEN (restored, `cmp` clean): `1 passed in 33.60s`

### F2 (SFH): fixed, commit c4f0df393

`totalWalletBalance` above W_u by more than the existing wallet tolerance, `max(_BYBIT_UPNL_TOLERANCE_USD, _BYBIT_UPNL_TOLERANCE_REL x |W_u|)`, refuses `uta_wallet_mismatch`. At or below W_u (the haircut) the mark goes through. New test: `test_total_wallet_balance_is_capped_at_the_unweighted_wallet`, 4 cases (above beyond tolerance, above inside tolerance, haircut, far below).

One existing fixture was adjusted, and the code was not loosened. `test_wallet_cross_check_tolerance_edges` typed `totalWalletBalance` as 1600.0, which is above W_u (1592.0) in its `592` case. That is an impossible state for a collateral-weighted figure. It is now typed 1590.0, a haircut figure under every W_u in the arm.

- RED (cap neutered): `FAILED tests/test_nav_marks_bybit_uta.py::test_total_wallet_balance_is_capped_at_the_unweighted_wallet[above-beyond-tolerance]` with `E       AssertionError: assert (159000.0, 9000.0, 149000.0) == 'uta_wallet_mismatch'` then `1 failed, 3 passed in 33.56s`
- GREEN (restored, `cmp` clean): `4 passed in 35.07s`

### F3 part 1 (SFH): fixed, commit fd9a2d420

Each cause of an unreadable coin-level wallet logs ONE WARNING, `bybit uta mark: uta_totals_unreadable reason=<word>`, with no coin symbol, quantity or amount. The closed vocabulary is `coin_row_unreadable`, `zero_equity`, `invalid_price`, `btc_zero_price` and `usd_sum_vs_total_equity`. The format string is the module constant `_BYBIT_COIN_ROWS_REFUSED`. New test: `test_each_unreadable_totals_cause_logs_one_closed_reason`, 5 cases, each asserting the exact line and the absence of the symbol and amounts.

Not covered, by scope: the earlier gate-level `uta_totals_unreadable` exits in `_read_bybit_uta_mark` (margin mode, coin list shape, `borrowAmount`, a missing `totalEquity` or `totalWalletBalance`) still log nothing. SFH F3 part 1 named only the coin-level causes and the usdValue sum.

- RED (the five `logger.warning` calls demoted to `logger.debug`): `5 failed in 36.06s` (all five node ids failed)
- GREEN (restored, `cmp` clean): `5 passed in 35.22s`

F3 parts 2 and 3 (the missing-close log past the cutoff, and the marker write failure) are in `job_worker.py`, so they belong to fixer B.
