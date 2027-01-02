---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
verified: 2026-12-30T21:30:00Z
status: passed
score: 4/4 success criteria verified (the production halves of 1, 2 and 3 by record)
verified_at_sha: b4f778ab860885db152db6a5d533a02f2adfbecf
drift_subjects:
  - analytics-service/services/equity_reconstruction.py
  - analytics-service/services/exchange.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/fixtures/bybit_uta_rows.py
  - analytics-service/tests/test_nav_marks_bybit_uta.py
  - analytics-service/tests/test_bybit_btc_anchor_derive.py
  - analytics-service/tests/test_upnl_venues.py
  - analytics-service/tests/test_nav_marks_l4_read.py
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: 10/12
  gaps_closed:
    - "SC-2, PROD half: SC-2 PASS in 301-POSTFIX-RESULT.md"
    - "SC-3: SC-3 RECORDED in 301-POSTFIX-RESULT.md"
  gaps_remaining: []
  regressions: []
known_limits:
  - "Against P-9: one night of rebuilding for a book whose only key is a never-marked Bybit key, when the BTC close (key holds BTC) or the ECB rate (key holds euros, since Phase 291) is missing past the cutoff. Founder not asked yet; recorded as a limit, not as approved."
---

# Phase 301: UTAMARK Verification Report

**Phase Goal:** Find why the stored UTA wallet reading and the mark disagree for the live Bybit key, and fix the cause, so the key marks every night with no carried mark.
**Status:** passed
**Verified:** 2026-12-30 on origin/main at `b4f778ab8`, by the agent that prepared the closing records. An independent check on 2027-01-02 confirmed it with text corrections, which are in this file.
**Production:** not read in this verification. Where a criterion needs production, the evidence is the main session's dated record of 2026-12-22, and the table says so.

## Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | The two readings are named by field with the Bybit v5 doc quote, and the disagreement is measured on PROD | VERIFIED (measurement by record) | `301-PROBE-RESULT.md` quotes wallet-balance and Get All Coins Balance, and records `verdict=collateral_ratio_haircut` for the live key: Bybit's `totalWalletBalance` carries the 2% BTC collateral haircut and our priced wallet does not. |
| 2 | The cause is fixed at its source; the next nightly mark is written, no `stale_mark_carry` from this key; a real mismatch still refuses by name | VERIFIED (PROD half by record) | Code: `_bybit_coin_level_wallet` in `services/equity_reconstruction.py` compares with the unweighted coin-level wallet, at the unchanged `_BYBIT_UPNL_TOLERANCE_USD` and `_BYBIT_UPNL_TOLERANCE_REL`. PROD: `301-POSTFIX-RESULT.md` reads `SC-2: PASS`: one new mark at change day 2026-12-21, `refusal-row: none`, `stale_mark_carry=absent`, with the deployed commit bound to the fix. Refusal: `test_a_real_price_disagreement_still_refuses_by_name` passes, and goes red when the tolerance is widened (below). |
| 3 | Anchor and holdings contribution re-read after the fix, the difference recorded with its cause | VERIFIED (by record) | `301-POSTFIX-RESULT.md` reads `SC-3: RECORDED`: difference -0.0051 of the anchor (the anchor sits just below the holdings), against 0.1178 above them before the fix, with the read-time offset named as the cause. |
| 4 | PROOF-01 | VERIFIED | Plan SUMMARYs 02 to 05 and the review-fix records carry the neuters. The first report reproduced 13 of them at `a41ac01cf`. Three were run again here on origin/main (below). |

## Runs on origin/main, 2026-12-30

From `analytics-service/`: `python3 -m pytest tests/test_nav_marks_bybit_uta.py tests/test_bybit_btc_anchor_derive.py tests/test_upnl_venues.py tests/test_nav_marks_l4_read.py -q`.

| Step | Result |
|---|---|
| Unedited | `236 passed` |
| The gate compares with `totalWalletBalance` again | RED, `21 failed, 89 passed`, `test_a_haircut_totalwalletbalance_no_longer_refuses` among them |
| The BTC term is dropped from the anchor | RED, `15 failed, 126 passed`, `test_a_btc_holding_bybit_key_marks_at_the_stored_close` first |
| `_BYBIT_UPNL_TOLERANCE_REL` from 0.005 to 0.1 | RED, `12 failed, 98 passed`, both `test_a_real_price_disagreement_still_refuses_by_name` cases among them |
| Each restored with `cp` from a byte backup, `cmp` identical | `236 passed` |

Not run: the full suites, mypy, and any production read.

## Changes since the first report

Phase 291 (`f1486a236`) edited the same functions after the fix. The four test files pass on main with its changes in place, and the neuters above still go red. The first report's truth "Binance is unchanged" described `a41ac01cf`. On main, Binance holding BTC is anchored and marked at one BTC price as well (`test_binance_with_btc_is_anchored_and_marked_like_bybit`).

## The first report's six human items

1. SC-2 on PROD: closed by `SC-2: PASS`.
2. Strategy side: closed by `strategy-side: PASS`.
3. Marker row: closed. `from_mark_day` equals the change day.
4. SC-3: closed by `SC-3: RECORDED`.
5. The one night of "rebuilding" for a one-key book: Measured against P-9 (`REQUIREMENTS.md`: a missing price or rate for one key "never puts the whole book into 'rebuilding'"), this is an exception. It has two triggers with one effect: that day's BTC close is missing for a key that holds BTC, or, since Phase 291, the ECB rate is missing for a key that holds euros. **Founder not asked yet.** It stays a known limit and is not an approval. No success criterion rests on it: no such key existed on PROD on 2026-12-20.
6. Judgment-tier prohibitions: the first report found none broken in substance. It names two letter-level departures (two tighter tolerance constants, one key id in a Railway log line), both accepted in the phase's own review records. This is an agent's reading, not a founder ruling.

## Optional read, not needed to close

Run the marker query first. It selects no id and no amount.

```sql
SELECT m.mark_day, count(*) AS bybit_marks
  FROM api_key_nav_marks m
  JOIN api_keys k ON k.id = m.api_key_id
 WHERE k.exchange = 'bybit' AND k.is_active AND m.mark_day >= DATE '2026-12-21'
 GROUP BY 1 ORDER BY 1;
```

Expected: one row per closed day from 2026-12-21, each counting every live Bybit key.

## Lineage

- 2026-12-20, `6eb628cd3`: plan 01 only, human_needed, 9/11.
- 2026-12-21, `a41ac01cf`: plans 01 to 05, human_needed, 10/12, 13 gates neutered. Its text follows; its human items are its frontmatter's, summarised above.

## Checked again 2027-01-02, on main at `504018bec`

The closure still holds. `301-POSTFIX-RESULT.md` proves one night, mark day 2026-12-21. The main session's log names later ones, not read again here: mark day 2026-12-22 (read 2026-12-23), marks through 2026-12-28 (read 2026-12-29), and 2026-12-29 (read 2026-12-30). It was not every night: the mark for 2026-12-31 was first refused as `borrow_present`, a debt and not the wallet mismatch of this phase. It was stored the same day, once the next change was live, and the nightly run of 2027-01-02 valued the key.

Phase 308 (v0.133.162.182) now values a Bybit account with a debt net of it, where the mark used to refuse. The coin-level comparison, its tolerance and the refusal by name are unchanged. The four test files above and the new `test_bybit_debt_mark.py` pass.

## The report of 2026-12-21, kept as lineage (fix plans 02-05, code and tests)

Lineage: the earlier verdict in this file (human_needed, 9/11) covered plan 01 only, at 6eb628cd3. This report replaces it and covers plans 01-05 at a41ac01cf. Plan 06 (post-deploy PROD evidence) has not run.

**Phase Goal:** Find why the stored UTA wallet reading and the mark disagree for the live Bybit key, fix the cause so the key marks every night with no carried mark, and, widened by founder ruling Q2 (2026-12-20), count its BTC in the anchor at the stored daily BTC close with a dated basis-change marker, a real mismatch still refusing by name with no widened tolerance.
**Verified:** 2026-12-21
**Status:** human_needed
**Re-verification:** No, initial verification of the fix plans (a plan-01-only verdict existed)
**Scope:** The code is on branch phase-301-utamark, not merged, not deployed. Everything checkable in code and tests is verified below. Everything that needs PROD after deploy is human_needed by design and belongs to plan 06.

#### Disposition of the earlier verdict's human items (plan 01)

| Earlier item | Now |
|---|---|
| Plan 01 Task 3, the one PROD probe run | CLOSED. `301-PROBE-RESULT.md`: `worker-restored: yes`, `import-check: utamark 0 1 46 20 11` equals `fingerprint-expected`, `deployed-commit` = the merge commit, `label-map: id-17-BYBIT-1 = k5`, the verdict record for the one eligible key (`keys_measured 1`, `keys_not_eligible 4`), the run ends with no `IMPORT301` and no `probe-exit:` line. |
| SC-1, PROD measurement half | CLOSED. Doc quotes (lines 16-30) and `target: verdict=collateral_ratio_haircut gate_outcome=uta_wallet_mismatch twb_vs_ours_all=-0.0168`; see truth 1. |
| SC-2 / SC-3 (were "not planned yet") | Planned as plans 02-06; code half verified here, PROD half is human items 1-4. |
| Plan 01 judgment prohibitions, run-side (single run, restore, no Railway variable read) | CLOSED BY RECORD only: the record states read-only, one run, restored. "No variable read" cannot be re-checked from the repo and rests on the record. |
| Plan 01's artifacts (the probe script and its test) | SUPERSEDED by plan 02 (deleted on purpose; nothing in `analytics-service`, `.github`, `scripts` or `package.json` references either name, grep prints nothing). `301-PROBE-RESULT.md` is the record. |

### Goal Achievement

#### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC-1: the two readings are named by field with the Bybit v5 doc quote, and the disagreement is measured on PROD for the live key | VERIFIED | `301-PROBE-RESULT.md`: wallet-balance and Get All Coins Balance quoted verbatim (lines 16-30); `verdict=collateral_ratio_haircut`, implied haircut 0.02 = tier table, coin `usdValue` sum = `totalEquity` (about 0). |
| 2 | Cause fix: the gate compares our priced wallet with Bybit's unweighted coin-level wallet W_u = sum(walletBalance x usdValue/equity) from the same reply, same tolerance, same token | VERIFIED | `equity_reconstruction.py` `_bybit_coin_level_wallet` and the `coin_level.wallet_usd - our_wallet` comparison, using the imported `_BYBIT_UPNL_TOLERANCE_USD/REL` (1.0 / 0.005, untouched by the diff). `test_a_haircut_totalwalletbalance_no_longer_refuses` passes (plan 02 G1 records its neuter RED; my neuters of the same comparison are under truth 3). |
| 3 | A real mismatch still refuses `uta_wallet_mismatch` by name, no widened tolerance | VERIFIED | My neuter, relative term x20: 4 FAILED (`test_a_real_price_disagreement_still_refuses_by_name[with-a-close]`, `[no-close]`, `test_wallet_cross_check_tolerance_edges[608.1-False]`, `[591.9-False]`). My neuter of the one-sided `totalWalletBalance` cap: `test_total_wallet_balance_is_capped_at_the_unweighted_wallet[above-beyond-tolerance]` FAILED. Both causes log distinct closed reasons. No tolerance was widened; two tighter constants were added (decision table). |
| 4 | Open profit = totalEquity - W_u (drops the haircut); NAV stays totalEquity | VERIFIED | `return total_equity, total_equity - coin_level.wallet_usd, wallet_cmp`. `test_open_profit_equals_total_perp_upl_not_the_haircut_gap` (independent oracle: Bybit's own totalPerpUPL). My neuter (`total_equity - total_wallet`): that arm and `test_the_first_mark_holding_btc_freezes_its_base_at_the_unweighted_wallet` (G10, Phase 300 base) both FAILED. |
| 5 | BTC counts in the Bybit anchor at the stored daily close, BTC only, one `fetch_balance`, no ticker; close asked only when BTC is held; garbled BTC is unreadable | VERIFIED | `exchange.py` `fetch_bybit_anchor_with_btc` + shared `_fetch_bybit_stable_sum`. Passing: `test_btc_counts_in_the_bybit_anchor_at_the_stored_close`, `test_eth_stays_out_of_the_bybit_anchor`, `test_a_garbled_btc_quantity_is_unreadable`, `test_a_usdt_only_bybit_anchor_never_asks_for_a_close`, `test_a_missing_close_leaves_the_stable_anchor_and_no_balance_error`, `test_without_a_reader_the_bybit_anchor_is_unchanged`. My neuter (drop `btc_qty * close`): the anchor test and the derive tracer FAILED. |
| 6 | One BTC price on both sides of D-04: W_cmp = W_u with its BTC leg restated at the same stored close; `nav_marks.py` byte-unchanged | VERIFIED | `wallet_cmp = W_u - btc_leg + btc_qty x close`. `test_btc_priced_at_one_price_on_both_sides_marks_through_a_move` (0.8% move), `test_a_material_eth_balance_still_refuses_wallet_basis_mismatch`. My neuter (W_cmp = unrestated W_u): the one-price arm and the derive tracer FAILED. `git diff 14834266a HEAD -- analytics-service/services/nav_marks.py` is empty. |
| 7 | Close wait/defer contract: writer asked once, judged by re-read; missing before 06:00Z with no stored mark defers (900 s, claim-fenced, no attempt burned, nothing written, no mark venue read); at or after the cutoff, or an already-marked day, continues; unreadable store is transient FAILED; empty store never reaches the writer; a missing close never becomes `balance_error` | VERIFIED | `_BybitBtcCloseSource` and the judgement block in `run_derive_broker_dailies_job`, driven through the real derive, real anchor and real gate in key and strategy mode: `test_a_missing_close_before_the_cutoff_defers_and_writes_nothing` (one `fetch_balance`, zero account-info reads, no upserts, no marks, `defer_compute_job` `switch_close_pending` / 900), `..._defers_in_strategy_mode`, `test_a_close_the_writer_lands_marks_in_the_same_run`, `test_an_already_marked_day_never_defers`, `test_a_missing_close_at_the_cutoff_completes_and_refuses_wallet_unpriced_with_the_row`, `test_an_unreadable_close_store_is_transient_failed_and_not_balance_error`, `test_an_empty_close_store_never_reaches_the_writer`. My neuter (defer branch `and False`): both defer tests FAILED. WR-01 (past the cutoff the anchor is never judged on the stable-only sum): my neuter of `_btc_close_unpriced` FAILED 5 arms (`..._with_no_stored_mark_leaves_the_key_out_by_name[usdt-50]`, `[usdt-25000]`, `..._with_a_stored_mark_carries_the_last_mark[btc-only]`, `[usdt-50]`, and one more). |
| 8 | Write-once dated basis-change marker: first stored Bybit mark writes one `allocator_equity_derived` row `basis_change:bybit_btc_in_anchor` {rule, from_mark_day}, first day kept; none on a refusal or a Binance mark; heals from the found-stored-mark branch; never raises; no migration | VERIFIED (code) | `_record_basis_change_once` (`on_conflict="allocator_id,kind"`, `ignore_duplicates=True`), called after `write_nav_mark` stores and from the found-stored-mark branch (WR-02, see decision table). Passing: the tracer, `test_the_basis_change_row_is_written_once_and_keeps_its_first_day`, `test_a_refused_mark_writes_no_marker`, `test_a_found_stored_mark_writes_the_marker_at_its_day_and_keeps_an_earlier_one`, `test_a_binance_mark_writes_no_marker`, `test_a_stored_row_that_wins_the_race_is_never_rewritten`, `test_a_failing_basis_change_write_logs_the_rule_day_and_code_and_reaches_sentry`. My neuters: `ignore_duplicates=False` -> the write-once arm FAILED; removing the WR-02 heal call -> the found-stored-mark arm FAILED. `git diff ... -- supabase src` is empty (no migration). PROD presence is human item 3. |
| 9 | Binance, OKX and MT5 unchanged | VERIFIED | The Binance arm of `read_marked_equity_usd` never reads `btc_close`; `_anchor_kwargs` is empty and `_btc_close_source` is None off Bybit; OKX/Binance anchor arms never await the reader. Passing: `test_binance_never_reads_the_btc_close`, `test_okx_and_binance_never_await_the_close_reader`, `test_binance_with_btc_is_unchanged_at_derive_level`, `test_binance_with_btc_still_refuses_wallet_basis_mismatch`, `test_binance_is_unchanged_by_plan_18`. My neuter (close source built for Binance too): `test_binance_with_btc_is_unchanged_at_derive_level` FAILED. Files changed outside `.planning` and `tests`: the three services plus the deleted probe, nothing else. |
| 10 | SC-4 / PROOF-01: every gate relied on goes RED on a neutered byte copy with its named arm first, is restored with cp and cmp, goes GREEN, recorded verbatim | VERIFIED | Plan SUMMARYs 02-05 carry the neuter diff, command, RED, cmp and GREEN per gate (02: 10 gates; 03: G5, G6, P13; 04: G7 a-h; 05: G8, G9 a-d, G10, P13). Several of those blocks are SUPERSEDED by the review fix rounds (decision table); the replacement proof lives in `301-REVIEW-FIX.md`, `301-SFH-FIX.md`, `301-REVIEW-FIX-R2.md`, `301-SFH-FIX-R2.md` and `301-REVIEW-FIX-R3.md`, and I did not take it from those files: I neutered 13 gates myself at a41ac01cf (marker write-once, defer, cap, anchor BTC term, one-price comparator, Binance, tolerance, F1, WR-03, WR-01, WR-02, G10 open profit), each went RED on its named arm, each restored with `cp`, `cmp` identical, working tree clean. Not independently neutered here: N1/R2-WR-02 log arms (round 3's reviewer neutered the `every_remaining_refusal_exit` arm: 8 failed) and F2's sibling cases. |
| 11 | SC-2, PROD half: the key's next nightly mark is stored, refusal gone, `equity_curve` no longer carries `stale_mark_carry` from this key; a real mismatch still refuses | ? NEEDS HUMAN | Code half verified (truths 2-9). Plan 06 must show it on PROD, human items 1-3. |
| 12 | SC-3: the key's anchor and holdings contribution are re-read after the fix and their difference is recorded with its cause | ? NEEDS HUMAN | Plan 06 must record it, human item 4. |

**Score:** 10/12 (0 present-but-behavior-unverified). Every behavior-dependent truth (defer, write-once, one price, fail-closed) has a passing behavioral test that I also made fail by neuter.

#### Plan must-haves changed by phase-agent decisions (folded in, not silently)

| Plan text | Superseded by (CONTEXT) | State at HEAD |
|---|---|---|
| Plan 02: "totalWalletBalance read for finiteness only; no one-sided bound" (known limit I1) | Round 1, WR-03 / F2: one-sided cap, tight usdValue-sum check | Implemented; cap and usdValue-sum arms neutered RED by me. |
| Plan 02: "no new tolerance constant, never restated" (prohibition) | Round 1, WR-03: the usdValue-sum identity gets its own tolerance | **Letter breached, spirit kept.** Two new constants `_BYBIT_USD_SUM_TOLERANCE_USD = 0.01`, `_BYBIT_USD_SUM_TOLERANCE_REL = 1e-6`. They TIGHTEN a completeness check (probe measured -6.59e-14); the real mismatch tolerance is untouched. The decision is a phase-agent decision on the record (CONTEXT, round 1), not a founder ruling. Listed under the judgment human item. |
| Plan 02: "an implied price of exactly 0 is a zero leg" | Round 1, F1: not for a held BTC row | Implemented; F1 neutered RED by me. Plan 02 G4(c) block stays valid for non-BTC coins. |
| Plan 04: judgement of a missing close past the cutoff leaves the anchor to the ladder | Round 1, WR-01 | Implemented (`_btc_close_unpriced`); neutered RED by me. |
| Plan 05: "a found stored mark writes none" (G9 c) | Round 1, WR-02 / F4: the found-stored-mark branch heals the marker with the stored day | Implemented; G9(c)'s SUMMARY block is the OPPOSITE of HEAD and is superseded by `301-REVIEW-FIX.md`; my WR-02 neuter went RED. |
| Plan 05: G10 | Round 1, WR-04: realized record on or before the mark day, asserts the frozen base | Implemented; my G10 neuter went RED. |
| Plan 04 prohibition: "no key id in a new log line" | Round 1, F3 (closed reason, no coin or amount) | The F3 warning logs `api_key=`; matches the eight neighbouring derive lines; rated LOW by SFH round 2 and "Deviation, low, ACCEPTED" in `301-SECURITY.md` (T-301-12). Optional cleanup named there: drop `api_key=` or correct the class docstring. |
| P-9 "never puts the whole book into rebuilding" | Round 2, R2-WR-01 (a) | Narrow exception for a one-key never-marked BTC book, one night. Needs the founder's ruling, human item 5. |
| CONTEXT N1 "every refusal exit logs a reason" | Round 3 narrowed to multi-cause tokens | Single-cause tokens and reply-shape `balance_error` exits log nothing (LOW). |

#### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `analytics-service/services/equity_reconstruction.py` | `_bybit_coin_level_wallet`, W_u comparator, open profit, W_cmp, `btc_close` forwarded on Bybit only | VERIFIED | Wired from `read_marked_equity_usd` and the derive. |
| `analytics-service/services/exchange.py` | `fetch_bybit_anchor_with_btc`, `_fetch_bybit_stable_sum`, `btc_close_reader` keyword | VERIFIED | Wired from the derive for Bybit only; no-reader path unchanged. |
| `analytics-service/services/job_worker.py` | `_BybitBtcCloseSource`, defer judgement, `_record_basis_change_once`, `btc_close` forwarding, WR-01 ladder | VERIFIED | Wired in `run_derive_broker_dailies_job` (key and strategy mode share the branch). |
| `analytics-service/tests/fixtures/bybit_uta_rows.py` | `uta_coin`, `uta_item` | VERIFIED | Imported by both test files. |
| Plan 01 probe script and test | (plan 01 artifacts) | SUPERSEDED, not missing | See the disposition table. |
| `301-POSTFIX-RESULT.md` | plan 06 post-deploy record | NOT YET (plan 06 unrun) | Human items 1-4. |

#### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| derive (`job_worker.py`) | `exchange.fetch_account_equity_and_upnl_usd` | `btc_close_reader=<source>.get`, Bybit only | WIRED |
| derive | `read_marked_equity_usd` | `_read_marked_equity_once_per_day(..., btc_close=<source>.value)` -> `**({"btc_close": ...} if venue == "bybit" else {})` | WIRED |
| `read_marked_equity_usd` | `nav_marks.build_mark_read` | (nav, open, W_cmp) tuple; D-04 compares W_cmp with the anchor; `nav_marks.py` unchanged | WIRED |
| `_write_nav_mark_for_this_derive` | `_record_basis_change_once` | after a stored Bybit mark, and from the found-stored-mark branch | WIRED |
| close source | benchmark writer | only through `_land_latest_switch_close`, once, then a re-read | WIRED |

#### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Real data | Status |
|----------|------|--------|-----------|--------|
| anchor BTC leg | stored close | `read_btc_closes()` via `price_live_balance` for the latest completed day | yes; the prior day's close in the `WITHOUT_CLOSE` fixture is proven not to be used | FLOWING |
| W_u, open profit | coin rows of the one wallet-balance reply | venue reply | yes | FLOWING |
| marker `from_mark_day` | the stored mark's `mark_day` | `write_nav_mark` result / stored mark | yes | FLOWING |

#### Behavioral Spot-Checks and Tests Run

From `analytics-service/`, main checkout's venv, `nice -n 19`, targeted files only. `test_installed_ccxt_is_the_requirements_pin` lives in `test_ccxt_implicit_contract.py`, which I did not select, so it was not run and is not deselected by hand.

| Check | Result |
|-------|--------|
| `test_nav_marks_bybit_uta`, `test_bybit_btc_anchor_derive`, `test_upnl_venues`, `test_nav_marks_l4_read` | 231 passed |
| 20 further files naming these paths (exchange, first-mark freeze, derive dualmode, MT5 derive, nav-mark refusal venues, composite, derive apply, option value, reads, writer chain base, writer, compose roundtrip, OKX archive/reach/transfer, stitch composite, tiny base, Binance upnl, native_to_usd) | 1346 passed |
| `test_allocator_equity_native_unpriced`, `test_nullanchor_bound` (the compose side WR-01 relies on for `native_unpriced`) | 121 passed |
| CI-form mypy: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | Success, 153 source files |
| Step 7 debt-marker grep (TBD, FIXME, XXX, TODO, HACK) over the added lines of `git diff 14834266a HEAD -- analytics-service` | none |
| `grep -rIl "utamark_probe"` over `analytics-service`, `.github`, `scripts`, `package.json` | none |
| Neuters at a41ac01cf | 13 gates, each RED on its named arm, `cmp` identical after restore, tree clean |

Plan 05's truth "the full analytics suite and the CI mypy command are green on this plan's head" is NOT re-run here, by the rule that a verifier runs targeted files only. The 1700 tests above and the CI-form mypy cover every file the diff touches or names; the full-suite claim rests on 301-05-SUMMARY and the three review rounds' own runs.

#### Probe Execution

SKIPPED: the phase declares no `probe-*.sh`. The plan 01 PROD probe ran once and was then deleted.

#### Requirements Coverage

| Requirement | Source | Status | Evidence |
|-------------|--------|--------|----------|
| PROOF-01 | plans 02-05 | SATISFIED for code gates | truth 10; plan 06's PROD readings are read-only evidence, not a neuterable gate |
| Founder rulings Q1, Q2 | CONTEXT | SATISFIED in code | Q1 probe first (done); Q2 BTC counts at the stored close, dated marker, no rewrite, haircut-corrected open profit, no widened tolerance |
| P-7, P-9, P-12, P-13, P-14 | REQUIREMENTS | SATISFIED in code, one bounded exception | no stored mark rewritten; no MT5 file touched; Binance/OKX unchanged; BTC at the stored daily close; P-9 holds except the R2-WR-01 one-key edge (human item 5) |
| FX-07 (marker) | REQUIREMENTS | code half SATISFIED | the marker row is written; its PROD presence is human item 3; Phase 296 naming is plan 06 Task 2 |

#### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| `analytics-service/services/job_worker.py` | ~11724 | F3 WARNING carries `api_key=%s` (a key id), against plan 04's prohibition | Warning, accepted LOW | Recorded and accepted in `301-SECURITY.md` T-301-12 and SFH round 2; Railway logs, not tracked text. Optional cleanup named there. |
| `analytics-service/services/equity_reconstruction.py` | ~445 | Two new tolerance constants against plan 02's "never a new constant" | Warning, intentional | They tighten; see the decision table. |
| `301-SECURITY.md` | n/a | Uncommitted working-tree modification in the worktree, not made by this verification (it carries the plans 02-05 audit: `threats_open: 0`) | Info | Commit it with the phase records, not the ship branch. |

No debt markers in the added lines.

#### Known limits recorded, not gaps

- R2-WR-01 (human item 5).
- The one-sided `totalWalletBalance` cap and the "coin `usdValue` is equity-based" premise were measured on one key and one night. Both fail closed by name (`uta_wallet_mismatch` / `uta_totals_unreadable`), never to a wrong write-once mark, so the worst PROD outcome is a named refusal, which plan 06 reads as a FINDING. `301-SECURITY.md` also records one non-blocking observation: an overflowing product reaches `build_mark_read` before refusal.
- N1 narrowed (LOW).

#### Human Verification Required

Plan 06 is a main-session, post-deploy plan (checkpoint:human-action). It must show, with PROD reads only (marker query first, MCP, one query per call, id never printed, no PROD write), the six frontmatter items above:

1. **SC-2 PASS** line by line against its verdict rules (Q0 to Q4), RETRY/FINDING branches as written.
2. **`strategy-side: PASS`** (Q6, `strategy_analytics.computed_at`).
3. **Marker row** `from_mark_day` equals `change-day`, else `SC-2: FINDING marker-day-mismatch`.
4. **`SC-3: RECORDED`** with the components and the 287 baseline, residual under 0.005 of the anchor.
5. **Founder ruling on R2-WR-01.**
6. **Judgment-tier prohibitions** reviewed on the merged diff.

Plan 06 Task 2 (records PR: Phase 296 names the rule, Phase 301 rows ticked, hygiene 6d/6e/7) and the ship PR's hygiene (a CHANGELOG entry by the repo's mechanism naming the change day for the book and for the linked strategy and the R2-WR-01 limit, byte-equal VERSION and package.json, deletion of any TODOS.md entry this phase closed) are not code truths and were not verified.

#### Gaps Summary

No code gap. Every code and test truth holds at a41ac01cf, and 13 independent neuters each failed on the arm that guards them. The phase cannot read `passed` until plan 06 shows the PROD night, the marker row and the SC-3 re-read, and the founder has ruled on R2-WR-01. Under the repo's "Completion is HISTORICAL" rule this verdict is bound to `verified_at_sha`, and `drift_subjects` feed `scripts/verification-drift-report.mjs` as a separate signal.

---

_Verified: 2026-12-21T07:10:00Z_
_Verifier: Claude (gsd-verifier)_
