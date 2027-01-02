---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
plan: 01, 02-05
asvs_level: 1
block_on: high
verdict: SECURED
threats_total: 27
threats_closed: 27
threats_open: 0
audited_head: 6eb628cd3 for plan 01; a41ac01cf for plans 02-05 (branch phase-301-utamark)
scope: Tasks 1 and 2 (code) verified in code; Task 3 (PROD run) verified as designed only, not yet executed
plans_02_05_verdict: SECURED
plans_02_05_threats: 18 rows (14 distinct plus the 4 T-301-SC acceptances), 18 closed, 0 open
---

# Phase 301 plan 01: security verification

Evidence is file:line in the worktree. `U` = `analytics-service/scripts/utamark_probe.py`, `T` = `analytics-service/tests/test_utamark_probe.py`, `P` = `301-01-PLAN.md`.

Run at HEAD: `pytest tests/test_utamark_probe.py` gives 70 passed. `deploy_fingerprint()` prints `utamark 0 1 46 20 11`. `git diff` against the merge-base shows no change under services, routers, models, supabase or src. No network, Railway or PROD was touched.

## Threat verification

| Threat | Severity | Disposition | Status | Evidence |
|---|---|---|---|---|
| T-301-01 info disclosure, `emit_record` and the pasted result | high | mitigate | CLOSED | See T-301-01 below |
| T-301-02 tampering, venue calls | high | mitigate | CLOSED | See T-301-02 below |
| T-301-03 tampering, database handle | medium | mitigate | CLOSED | See T-301-03 below |
| T-301-04 info disclosure, venue error text and logs | medium | mitigate | CLOSED | See T-301-04 below |
| T-301-05 DoS, worker start command | medium | mitigate | CLOSED as designed; run-time evidence pending | P:381-386, P:394 |
| T-301-06 tampering, wrong code on the worker | medium | mitigate | CLOSED as designed; see residual | P:377, P:380-384, P:394; U:1229-1243 |
| T-301-07 info disclosure, Railway variables | high | mitigate | CLOSED as designed; run-time evidence pending | P:81-83, P:374-376, P:394 |
| T-301-08 repudiation, probe measures something other than the gate | medium | mitigate | CLOSED | See T-301-08 below |
| T-301-SC supply chain | low | accept | CLOSED | See T-301-SC below |

### T-301-01 (high, mitigate): CLOSED

- Only path to stdout is `emit_record` (U:377-380). It calls `validate_record`, then `json.dumps(..., allow_nan=False)`. Every `print` in the module is either `emit_record` output (U:1214, U:1216) or a fixed string or exception-type string on stderr (U:1178, 1201, 1203, 1210, 1220, 1255).
- `validate_record` (U:356-374) refuses any key outside the 46- or 20-key whitelist (`_check_keys`, U:349-353), any value failing its per-key validator (U:371-373), then runs `assert_sanitized` (U:374). Messages name the path only.
- Numeric bounds, since `assert_sanitized` ignores numbers: `_is_deviation` (U:254-265) needs a float, finite, `|x| <= 10.0`, equal to its 3-s.f. rounding, and not `-0.0`. `_is_count_or_absent` (U:243-251) needs an int, not a bool, in 0..99. Label, date and ccxt-version are regex-bound (U:128-130, U:282-283, U:332). Verdict, gate outcome and failure class are closed token sets (U:137-161, U:285-326).
- `bounded` (U:410-414) turns an out-of-range quotient into `out_of_range`. A key whose record is refused prints `record_refused` and the loop goes on (U:1205-1214).
- Independent check I ran in memory: bool, int, numeric string, `-0.0`, inf, NaN, float count, free-text verdict, finer-than-day date, free-text gate outcome and free-text failure class were all refused, each with a path-only message.
- Tests: `test_a_planted_amount_never_reaches_stdout` (T:686), `test_the_emitter_refuses_a_planted_amount_by_path` with 5 arms (T:719), and `test_revalidate_pasted_record_restores_the_railway_rendering` (T:1110). `revalidate_pasted_record` (U:383-398) re-runs `validate_record` on every pasted line.
- The plan's Task 3 check also rejects any ISO timestamp, uuid, 10-or-more-digit run outside the two commit lines, and the home path (P:394).
- Residual, informational only (review IN-06): ratios are bounded, but the repo already carries the target key's NAV in dollars in `301-CONTEXT.md`, so a reader can combine them. That is a records-side judgment, outside the probe's contract.

### T-301-02 (high, mitigate): CLOSED

- `UtaReadView` subclasses `ReadOnlyRecordingExchange` (U:456). The parent resolves only the five plain attributes, two pure helpers, the closed `_READ_METHODS`, and names starting with the eight GET prefixes. It raises `AttributeError` for every other name (`derivegaps_probe.py:230-250`). `UtaReadView.__getattr__` refuses `_`-prefixed names and delegates to `super().__getattr__` (U:489-499). Its only added method is the counted, memoised `fetch_ticker` (U:501-511), with the ceiling check before the inner call.
- The gate function the probe replays, `_read_bybit_uta_mark`, and `_price_wallet_totals` take only the exchange object, so they cannot reach the database.
- Tests: `test_the_view_refuses_write_methods` for six write names, asserting zero venue calls (T:786-794). `test_the_view_counts_a_ticker_and_refuses_the_call_past_its_ceiling` (T:797). Whole-file source pin `test_the_probe_source_names_no_write_method` and its can-fail twin (T:811-825). I grepped the module independently for `.update(`, `.post`, `.put`, `requests`, `httpx`, `subprocess`, `open(` and `environ`: no hits.
- Note: `view._inner` is reachable as an instance attribute, as in the parent. The module never uses it, and the whole-file pin covers the module text.

### T-301-03 (medium, mitigate): CLOSED

- `ReadOnlySupabase(get_supabase())` (U:1164). It exposes `table().select` only and raises `AttributeError` for everything else, `rpc` included (`walletoffset_probe.py:135-163`).
- Exactly one select, on `api_keys` (U:1166-1174); no write verb anywhere in the module (grep).
- Tests: `T:828-831` asserts one `.select(` and one `supabase.table(`. The tracer asserts `writes == []` and `tables_touched == ["api_keys"]` (T:408-409), and again at T:1067-1068. The fake's `insert` records a write (T:312).

### T-301-04 (medium, mitigate): CLOSED

- Failures go through `failure_token` / `classify_failure`, which never read a message (`derivegaps_probe.py:1406-1415`, `bybit_upnl_probe.py:487-510`).
- Per-key failures print `type(exc).__name__` only (U:1203). `main` prints the type only (U:1255) and calls `logging.disable(logging.CRITICAL)` before `asyncio.run` (U:1251). `_once` stores exceptions without reading them (U:482-483).
- The one place an exception's text is printed is the `refused` path (U:1207-1210). It is the emitter's own `ValueError`, which names the key path, never a value. T:719 pins this.
- Tests: `test_a_planted_amount_never_reaches_stdout` asserts stderr is exactly `k2 failed: ExchangeError` (T:709-716). `test_a_failure_prints_its_class_only` (T:987). `test_main_prints_the_exception_type_only` (T:1129-1143).
- No `verbose` in `create_exchange` (grep of `services/exchange.py`).

### T-301-08 (medium, mitigate): CLOSED

- `gate = await _read_bybit_uta_mark(view)` replays the production function on the same memo (U:1052-1053). The tolerance is imported (U:87-88, U:446-448), never restated.
- `gate_replay_consistent` is computed at U:833-841. It reads false on a pricing disagreement or a mismatch disagreement.
- The summary counts it (U:1150). `run()` returns 1 when `gate_replay_inconsistent != 0` (U:1222-1226).
- Beyond the plan: a key counts as measured only if the gate returned `uta_wallet_mismatch` or a mark and the verdict had its inputs (U:1195-1198), so a replay that did not reproduce the gate leaves the key unmeasured and the run at exit 1.
- Tests: `test_the_gate_replay_agrees_with_the_probe_mismatch` (T:476), `test_a_pricing_disagreement_with_the_gate_reads_false` (T:652), and `test_a_gate_replay_disagreement_reads_false_and_exits_1` (T:1148-1168), the tripwire proven able to fail.

### T-301-SC (low, accept): CLOSED

- No dependency file changed (`git diff` against the merge-base shows only the two new files). The only imports are `ccxt` (already pinned) and repo modules (U:61-97).

### T-301-05, T-301-06, T-301-07 (Task 3, procedure): CLOSED as designed; run-time evidence pending

Task 3 has not run: `301-PROBE-RESULT.md` does not exist. These three are procedure threats, so the mitigation is the written run procedure and the automated check that gates acceptance. Both are present. The run itself must be re-audited when the main session records it.

- **T-301-07 (never read variables, never `railway ssh`).** The prohibition is in the frontmatter (P:81-83). P:374-376 repeats it: "Never `railway ssh`. Never read, list or print Railway variables"; the config read is "never variables". The only production change is the start command. The probe's own code never reads the environment except through `get_kek()` inside the worker process. The key is decrypted only inside `_read_one_key` (U:1123) and held in locals; nothing prints it.
- **T-301-05 (start command and restore).** The wrapper runs the probe in the background and `exec`s the normal worker in front (P:381-382). There is a 15-minute deadline with forced restore (P:385). Step 9 restores, redeploys and confirms the log shows no `IMPORT301` or `probe-exit:` (P:386). `worker-restored: yes` is a mandatory line in the RUN_OK check (P:394). The run window is stated at P:378 and gated by `run-in-window: yes` in the check. The window itself is not enforced by the wrapper, only by the procedure.
- **T-301-06 (wrong code).** Step 2 requires `git merge-base --is-ancestor <merge> <deployed>` and pins every redeploy to `<deployed-commit>` (P:377). The RUN_OK check re-tests the ancestor relation (P:394). The wrapper starts the probe only when the printed fingerprint equals the expected one, else prints `probe-skipped` (P:382); `import-check` must equal `fingerprint-expected` (P:394). `ccxt_version` is carried in the summary (U:1151). `Dockerfile` has `COPY . .` and `.dockerignore` does not exclude `scripts/`, so the import works on the worker, and an import failure leaves an empty fingerprint that skips the probe.
- **Residual, not blocking.** `deploy_fingerprint()` encodes only the two exit codes and three vocabulary sizes (U:1229-1243). Fixer rounds 1 and 2 changed verdict logic substantially and left the fingerprint at `utamark 0 1 46 20 11`. The fingerprint therefore proves the record shape only and cannot tell a pre-fix probe from a post-fix one. The binding to the reviewed code rests on the ancestor check against the merge commit, which is sound provided the merge is made from this branch head or later. Task 3 should record the deployed commit and not treat the fingerprint as a code hash.

## Unregistered flags

None. The `301-01-SUMMARY.md` has no `## Threat Flags` section; the review's IN-06 (public amounts plus ratios) is recorded as informational under T-301-01.

## Carry-forward for the main session

Re-audit when Task 3 is recorded, from `301-PROBE-RESULT.md` and the RUN_OK output:
1. `worker-restored: yes` and a post-restore log with no `IMPORT301` or `probe-exit:` (T-301-05).
2. `import-check` equal to `fingerprint-expected`, and the merge commit an ancestor of the deployed commit (T-301-06).
3. No Railway variable read or listed in the session (T-301-07).
4. Every pasted line validated by `revalidate_pasted_record` (T-301-01).

**threats_open:** 0

---

## Plans 02-05 (fix plans)

**Audited at:** HEAD `a41ac01cf`, branch `phase-301-utamark`, code under audit `git diff 14834266a..HEAD -- analytics-service`. ASVS level 1, `block_on: high`. Threat registers: `301-02-PLAN.md:302-320`, `301-03-PLAN.md:236-252`, `301-04-PLAN.md:295-313`, `301-05-PLAN.md:249-265`. Review inputs read: `301-CONTEXT.md`, `301-REVIEW-FIX.md`, `-R2`, `-R3`, `301-SFH-FIX.md`, `-R2`, `-R3`.

**Verdict: SECURED. 18 of 18 rows closed (14 distinct threats plus four T-301-SC acceptances), 0 open, `threats_open: 0`.**

Abbreviations. `ER` = `analytics-service/services/equity_reconstruction.py`, `EX` = `analytics-service/services/exchange.py`, `JW` = `analytics-service/services/job_worker.py`, `NM` = `analytics-service/services/nav_marks.py` (not in the diff), `TB` = `tests/test_bybit_btc_anchor_derive.py`, `TU` = `tests/test_nav_marks_bybit_uta.py`, `TV` = `tests/test_upnl_venues.py`. All paths are in the worktree.

Run at HEAD (from `analytics-service/`, `/usr/bin/nice -n 19`, the main checkout's interpreter): the four phase files `test_nav_marks_bybit_uta`, `test_bybit_btc_anchor_derive`, `test_nav_marks_l4_read`, `test_upnl_venues` give 231 passed; `test_benchmark_since_census` gives 10 passed. Three read-only probes ran with `-I` and `PYTHONDONTWRITEBYTECODE=1` (no repo write): `_bybit_coin_level_wallet` on hostile rows, `fetch_bybit_anchor_with_btc` on hostile BTC quantities, and `build_mark_read` on non-finite tuples. Their results are cited below. No source was edited, nothing was committed, no network, Railway or PROD was touched.

### Threat verification

| Threat | Plan | Severity | Disposition | Verdict | Evidence |
|---|---|---|---|---|---|
| T-301-09 tampering, `_bybit_coin_level_wallet` on a garbled reply | 02 | high | mitigate | CLOSED | ER:889-911, ER:1083-1088; see detail |
| T-301-10 repudiation, a real mismatch accepted silently | 02 | high | mitigate | CLOSED | ER:437-438, ER:1089-1093 |
| T-301-11 tampering, haircut-shaped open profit on a write-once mark | 02 | medium | mitigate | CLOSED | ER:1106, ER:1083-1088 |
| T-301-12 info disclosure, new log lines and test text | 02 | low | mitigate | CLOSED (one low deviation, accepted here) | see detail |
| T-301-SC supply chain | 02 | low | accept | CLOSED | no dependency file in the diff |
| T-301-13 tampering, garbled BTC quantity read as a smaller anchor | 03 | high | mitigate | CLOSED | EX:4439-4451 |
| T-301-14 tampering, wrong price on the BTC leg | 03 | medium | mitigate | CLOSED | EX:4399-4464 |
| T-301-15 elevation, Binance or OKX path changed via the shared dispatch | 03 | medium | mitigate | CLOSED | EX:4701-4706, JW:7126, ER:1371-1372 |
| T-301-SC supply chain | 03 | low | accept | CLOSED | as above |
| T-301-16 repudiation, unreadable close store read as "no close" | 04 | high | mitigate | CLOSED | JW:5890-5908, JW:11699-11705 |
| T-301-17 DoS, a close that never lands keeps the derive deferring | 04 | medium | mitigate | CLOSED | JW:11706-11728 |
| T-301-21 DoS, hanging benchmark writer | 04 | low | mitigate | CLOSED | JW:5801, JW:5820-5837, JW:5901 |
| T-301-26 tampering, one key carries two anchors | 04 | medium | mitigate | CLOSED | JW:11679-11685 |
| T-301-SC supply chain | 04 | low | accept | CLOSED | as above |
| T-301-18 tampering, stored mark rewritten by the new open-profit rule | 05 | high | mitigate | CLOSED | `NM` unchanged, NM:455-456 |
| T-301-19 info disclosure, the marker row and new log lines | 05 | medium | mitigate | CLOSED | JW:5635-5654 |
| T-301-20 tampering, marker's first day overwritten or written by the wrong party | 05 | medium | mitigate | CLOSED | JW:5643-5644, JW:8899, JW:9016 |
| T-301-SC supply chain | 05 | low | accept | CLOSED | as above |

### T-301-09 (high, mitigate): CLOSED

- Every coin-row field goes through `_finite_float` (ER:811-819, which rejects `None`, `bool`, non-numeric, NaN and infinity): `walletBalance` and `equity` at ER:889-890, `usdValue` at ER:896. A non-dict row is refused at ER:886-887. The division `usd_value / equity` happens only after the zero-equity refusal (ER:903-905), and an undefined, non-finite or negative price is refused at ER:907-908. A held BTC row at price 0 is refused at ER:911-913. The gate also refuses a usdValue sum off `totalEquity` (ER:1083-1088) and a missing field on a held coin.
- Probe on the helper (`-I`): `"nan"`, `"inf"`, `"abc"`, `True`, `None`, `"1e999"` as `walletBalance` all return `None` (refusal); `usdValue "-1"` with equity 1 returns `None` (`invalid_price`).
- Residual, not blocking and contained downstream. The helper does not check the PRODUCTS for overflow: two finite rows of `1e200` and `-1e200` with `equity 1e-100` give `wallet_usd = nan`, and `nan` makes the two wallet comparisons (ER:1089, ER:1094) read False, so the gate does not refuse that reply. The tuple then carries a non-finite open profit and wallet, and `build_mark_read` refuses it as `nonfinite` before any write (NM:365-366). Probe: `(34000.0, nan, nan)`, `(34000.0, -inf, inf)` and `(inf, 0.0, 1.0)` each return `nonfinite`. The write-once store therefore never receives a non-finite value. A reply that needs 1e200 magnitudes is not one Bybit sends, so this is defence in depth, not a gap.
- Negative `walletBalance` with no borrow is accepted by the helper (a leg of negative size) and is then judged by the mismatch comparison against our own ticker-priced wallet; `borrow_present` already refuses any non-zero `borrowAmount`.
- Tests: `test_a_held_btc_priced_at_zero_is_unreadable_not_a_mark` (TU:899), `test_each_unreadable_totals_cause_logs_one_closed_reason` (TU:940), `test_a_wallet_based_usd_value_with_a_small_open_profit_is_unreadable` (TU:825). Their neuters were recorded RED then GREEN in `301-REVIEW-FIX.md` (fixer A), and the R3 reviewer re-neutered the log arm independently (`8 failed`).

### T-301-10 (high, mitigate): CLOSED

- The token and the tolerance are unchanged: `_BYBIT_UPNL_TOLERANCE_USD = 1.0` and `_BYBIT_UPNL_TOLERANCE_REL = 0.005` (ER:437-438) are the same constants as at the base, and the comparison at ER:1089-1093 uses `max(USD, REL x |our_wallet|)` and returns `uta_wallet_mismatch`. The new tight constants at ER:445-446 narrow a different check (the usdValue-sum identity) and widen nothing.
- Order: the price check (ER:1089) runs before the `totalWalletBalance` cap (ER:1094-1098) and before the BTC close is needed (ER:1099-1102), so a real price disagreement refuses by name whether or not a close exists.
- Tests: `test_a_real_price_disagreement_still_refuses_by_name` (TU:777, both close cases) and `test_wallet_cross_check_tolerance_edges` (TU:455, the 608.1 and 591.9 refusals either side). Round 3 re-ran both.

### T-301-11 (medium, mitigate): CLOSED

- The open profit is `total_equity - coin_level.wallet_usd` (ER:1106), both on the coin rows' own price basis, so `nav - open_pnl = W_u`. Not `totalWalletBalance`, which is collateral-weighted. The usdValue-sum identity (ER:1083-1088, tolerance `max(0.01, 1e-6 x |TE|)`) refuses a wallet-based `usdValue`, which was the round 1 WR-03 gap (a doubled open profit under 0.5 percent of equity); the fixer's RED arm reproduced `798.4` against a venue `totalPerpUPL` of 400.
- The independent oracle is the tracer arm (`TB:568`, nav 159000 and nav minus open profit 150000 typed as literals), plus `test_the_first_mark_holding_btc_freezes_its_base_at_the_unweighted_wallet`, which round 1 WR-04 made reach the frozen branch.

### T-301-12 (low, mitigate): CLOSED, with one low deviation accepted here

New or moved log lines in the diff, each checked for arguments:
- ER `_BYBIT_COIN_ROWS_REFUSED`, `_BYBIT_WALLET_MISMATCH`, `_BYBIT_WALLET_UNPRICED` (ER:849-860 and the call sites at ER:887-912, ER:1049-1093): every argument is a string literal from a closed vocabulary (`coin_row_unreadable`, `zero_equity`, `invalid_price`, `btc_zero_price`, `usd_sum_vs_total_equity`, `margin_mode_unknown`, `coin_list_shape`, `borrow_amount_unreadable`, `totals_missing`, `ticker_unpriced`, `price_disagreement`, `total_wallet_above_coin_level`). No coin symbol, quantity, amount, key id or exchange payload text can reach them. The helper itself takes no logger argument beyond those.
- EX:4449 logs `exc_class=` only for a garbled BTC leg.
- JW `bybit btc close store unreadable (reason=unreadable)` (JW:5904): literal only.
- JW marker failure (JW:5650-5654): rule word, ISO day, `type(exc).__name__`, and `getattr(exc, "code", None)`. See T-301-19.
- Tests: `test_each_unreadable_totals_cause_logs_one_closed_reason` (TU:940) and `test_every_remaining_refusal_exit_logs_one_closed_reason` (TU:992) assert the exact line and the absence of symbols and amounts. Fixtures are invented (`tests/fixtures/bybit_uta_rows.py` docstring; no PROD figure appears in code or tests: grep for the live key's figures over `services/` and the five test files found nothing).
- **Deviation, low, ACCEPTED.** The F3 warning at JW:11723-11727 (`bybit btc close still missing past the cutoff (state=missing close_day=%s api_key=%s)`) carries `ctx.key_row["id"]`. The plan text says "no key id in a log line", and the `_BybitBtcCloseSource` docstring (JW:5852-5877) repeats it, so both are now wrong for this one line. It is the key's database row id, not a credential; 19 other lines in `job_worker.py` log `api_key=%s` or `api_key_id=%s`, and Railway logs are operator-only. Round 3's reviewer and SFH R2 reached the same reading. Non-blocking. Cleanup, if wanted: drop `api_key=` from that line or correct the docstring.
- Moved, not new: `EX:4350-4352` (`Stable coin quantity is None, read unreadable: coins=%s`) names stable coin codes, never values. It was the existing line in `fetch_bybit_stable_wallet_with_status` and moved into `_fetch_bybit_stable_sum` with the function body.

### T-301-13 (high, mitigate): CLOSED

- A PRESENT `BTC` entry in `balance['total']` is read at EX:4439-4443 (`float(raw_btc)`), with `None` raising `TypeError` and a non-finite value raising `ValueError`; both land in the `except` at EX:4447-4452, which logs the exception class only and returns `(None, True)`. A garbled BTC leg is never read as 0 or as a smaller anchor. A BTC entry that is absent is the only path to `btc_qty = 0.0`.
- Probe (`-I`): `{"USDT":100, "BTC":"nan"}` gives `(None, True)`; `"1e999"` gives `(None, True)`; `{"BTC": -1.0}` gives `(None, False)` (a signed total at or below 0, the documented contract).
- Tests: `test_a_garbled_btc_quantity_is_unreadable` (TV:586, parametrised), `test_a_missing_close_leaves_the_stable_anchor_and_no_balance_error` (TV:629).

### T-301-14 (medium, mitigate): CLOSED

- `fetch_bybit_anchor_with_btc` (EX:4399-4464) has no `fetch_ticker`, no positions read and one `fetch_balance` (through `_fetch_bybit_stable_sum`); `sed` over the function found 0 `fetch_ticker`. The price is the reader's float and nothing else, and the close is accepted only when it is an int or float (not bool), finite and above 0 (EX:4456-4460); otherwise the stable-only total stands. The mark's comparator restates only the BTC leg at the same close (ER:1099-1103), so D-04 compares one BTC price on both sides.
- A material ETH balance still refuses `wallet_basis_mismatch`: `test_a_material_eth_balance_still_refuses_wallet_basis_mismatch` (TU:1127); `test_eth_stays_out_of_the_bybit_anchor` (TV:558).
- Residual (probe): a finite BTC quantity and a finite close of 1e300 each give `(inf, False)` from the anchor. The derive's key_inputs ladder labels a non-finite basis `nonfinite` (JW:13612-13613) and refuses it. Not reachable with real figures.

### T-301-15 (medium, mitigate): CLOSED

- The new keyword is read on the Bybit arm only: `read_marked_equity_usd` forwards `btc_close` at ER:1371-1372 and the Binance path after it never touches it; `fetch_account_equity_and_upnl_usd` handles OKX first (returns before) and passes the reader only inside `if venue == "bybit"` (EX:4701-4706), with Binance falling to `fetch_usdt_balance_with_status` as before; the derive builds the kwargs from the venue (`JW:11679-11685`) and the mark-read forward is `**({"btc_close": btc_close} if venue == "bybit" else {})` (JW:7126).
- `NM`, `supabase/` and `src/` are not in the diff (`git diff --name-only 14834266a..HEAD` shows none of them).
- Tests: `test_okx_and_binance_never_await_the_close_reader` (TV:677), `test_binance_never_reads_the_btc_close` (TU:1045), `test_binance_with_btc_still_refuses_wallet_basis_mismatch` (TU:1139), `test_binance_is_unchanged_by_plan_18` (TU:292).

### T-301-16 (high, mitigate): CLOSED

- `_BybitBtcCloseSource.get` (JW:5880-5911): `BtcClosesReadError` sets `state = "unreadable"` and logs one closed line (JW:5903-5906). The derive then returns `DispatchOutcome.FAILED` with `error_kind="transient"` and the existing unreadable-closes message (JW:11699-11705), before the mark read, so nothing is stored for the night. It is a transient failure, never an absence and never a refusal row.
- Test: `test_an_unreadable_close_store_is_transient_failed_and_not_balance_error` (TB:503). Round 1's SFH traced that `read_btc_closes` converts every non-cancellation fault to `BtcClosesReadError` and cancellation propagates.

### T-301-17 (medium, mitigate): CLOSED

- A missing close before `_switch_close_cutoff(close_day)` with no stored mark for the label day calls `_defer_switch_close` (JW:11706-11716), the claim-fenced defer that burns no attempt; the stored-mark read at JW:11710-11713 makes a day already marked proceed instead. At or after the cutoff (JW:11717-11728) the derive completes, the mark read refuses `wallet_unpriced` by name (ER:1099-1102), and one WARNING records the missing close. The deferral is judged before the mark read, so it costs no venue mark read.
- Tests: `test_a_missing_close_before_the_cutoff_defers_and_writes_nothing` (TB:229), `..._in_strategy_mode` (TB:252), `test_a_missing_close_at_the_cutoff_completes_and_refuses_wallet_unpriced_with_the_row` (TB:290), `test_a_close_still_missing_past_the_cutoff_logs_one_warning_and_before_it_none` (TB:453).

### T-301-21 (low, mitigate): CLOSED

- The benchmark writer is reached only through `_land_latest_switch_close` (JW:5820-5837): `asyncio.wait_for(..., timeout=_SWITCH_CLOSE_WRITER_TIMEOUT_S)` with the 60 s constant at JW:5801, cancellation re-raised, programming errors logged and sent to Sentry, every other exception logged by class name. The new caller (JW:5901) goes through it. `test_benchmark_since_census.py` (10 passed) pins that `get_benchmark_returns(..., since=)` has exactly one call in `_land_latest_switch_close`. `_land_latest_switch_close` itself now has two callers (JW:5901 and JW:12370, the latter pre-existing); the writer still has one.

### T-301-26 (medium, mitigate): CLOSED

- `_btc_close_source` is assigned from `venue == "bybit"` (JW:11679-11681), with no `is_key_mode` in the expression, inside the shared ccxt branch that serves key and strategy mode. One key therefore carries one anchor.
- Tests: `test_strategy_mode_anchors_btc_at_the_same_close` (TB:273), `test_a_missing_close_before_the_cutoff_defers_in_strategy_mode` (TB:252).

### T-301-18 (high, mitigate): CLOSED

- `write_nav_mark` is unchanged (`NM` is not in the diff): `upsert(..., on_conflict="api_key_id,mark_day", ignore_duplicates=True)` at NM:455-456, then a re-select returns the row the database holds. The new open-profit rule only changes the figures handed to it; a stored row is never rewritten.
- Test: `test_a_stored_row_that_wins_the_race_is_never_rewritten` (TB:752, the G8 race arm).

### T-301-19 (medium, mitigate): CLOSED

- **Payload.** `{"rule": rule, "from_mark_day": day}` (JW:5640): the rule constant and an ISO day taken from the stored mark (`_stored.mark_day`, JW:9016-9022, and `_stored_nav_mark.mark_day`, JW:8899-8906). No key id, amount or exchange value. `kind` is `BASIS_CHANGE_KIND_PREFIX + rule`, both module constants (JW:5599-5603), so no input chooses the row.
- **Table policy.** `allocator_equity_derived` has `ENABLE` and `FORCE ROW LEVEL SECURITY`, owner `SELECT` for `authenticated` (`allocator_id = auth.uid()`), and `FOR ALL` for `service_role` only, with no anon policy (`supabase/migrations/20260717233529_allocator_equity_derived_surface.sql:93-113`). No migration is in the diff, so the new `kind` family inherits that. The owner can read only their own marker, which discloses a rule word and a date. Every reader in `src/` filters by kind (`src/lib/queries.ts:4197-4201`, `:5577-5581`; `AllocatorExchangeManager.tsx:869-875`) and the Python compose reads `key_inputs:%` only, so the new kind is inert.
- **Failure log.** ERROR with the rule word, the ISO day, `type(exc).__name__` and `getattr(exc, "code", None)` (JW:5650-5653). The code is a PostgREST or SQLSTATE value; the exception text is never logged. A non-PostgREST exception that carries a long `.code` attribute would log it, which is not a realistic path for `supabase-py`.
- **Sentry path.** `_capture_read_failure(exc, job_id=...)` (JW:5654, defined at JW:4982-4989) tags `compute_job_id` (an internal UUID) in a scoped `new_scope`, and sends the exception only. `sentry_init.py:410-421` initialises with `send_default_pii=False`, `include_local_variables=False` and `before_send=_redact_before_send`, which scrubs `exception.values[].value` through the free-form scrubber (`sentry_init.py:337-346`), frame vars, breadcrumbs and extra. So a PostgREST message that quotes the allocator id or a constraint detail is scrubbed of JWT and credential shapes before egress; an internal UUID is not a credential. The function never raises (`except Exception`, cancellation propagates).
- Test: `test_a_failing_basis_change_write_logs_the_rule_day_and_code_and_reaches_sentry` (TB:656); `test_the_tracer_night_writes_the_marker_with_its_mark_day` (TB:568).

### T-301-20 (medium, mitigate): CLOSED

- The upsert is `on_conflict="allocator_id,kind", ignore_duplicates=True` (JW:5643-5644) against the table's `PRIMARY KEY (allocator_id, kind)` (migration line 68-74), so the first writer's day stays and a later night is `ON CONFLICT DO NOTHING`. Scope: the row is written for `_mark_owner_id` / `ctx.key_row["user_id"]` only (the key's owner, JW:8998-9020 and JW:8899-8906), never for a caller-supplied id.
- Three writers, all Bybit-only and none for a refusal: the new-mark branch after a stored mark (JW:9010-9023, `if venue == "bybit"`; a refused mark returns above it), the W3 found-stored-mark branch (JW:8895-8906, `if venue == "bybit"`), and nothing else. A Binance or OKX derive never calls it. The W3 heal can only write the stored mark's own closed day, and `ignore_duplicates` keeps an earlier day.
- Tests (the fake honours the flag, TB:600-630): `test_the_basis_change_row_is_written_once_and_keeps_its_first_day` (TB:632), `test_a_refused_mark_writes_no_marker` (TB:683), `test_a_found_stored_mark_writes_the_marker_at_its_day_and_keeps_an_earlier_one` (TB:698), `test_a_binance_mark_writes_no_marker` (TB:740).
- Known limits, recorded and accepted by the phase, not new here: a heal needs a second derive on the same label day, and a mark stored by the old worker on the deploy day would date the marker one day early (`301-CONTEXT.md`, round 1 decision; the CHANGELOG at ship names it).

### T-301-SC (low, accept), plans 02 to 05: CLOSED

- `git diff --name-only 14834266a..HEAD` over `requirements*`, `pyproject*`, `package*.json`, lockfiles, `Dockerfile` and `supabase/` returns nothing. `analytics-service/requirements.txt` is untouched, and `ccxt` stays at the pinned version. Same acceptance as plan 01's T-301-SC above.

## Unregistered flags (plans 02-05)

The four SUMMARY `## Threat Flags` sections all say "None", but they were written before the fix rounds and are stale on two points. New attack surface that the registers do not map, reviewed here and not blocking:

1. **A Sentry egress path for the marker write** (round 1 F4, `JW:5654`). New since the SUMMARY 05 statement "the only new log line is `error=<class>`". Reviewed under T-301-19: scrubbed by `_redact_before_send`, no PII, no locals. Informational.
2. **A key id in one WARNING** (`JW:11723-11727`), contradicting SUMMARY 04 and the class docstring. Reviewed under T-301-12: low, accepted.
3. **A second marker writer** (the W3 heal, `JW:8895-8906`), idempotent and keyed identically. Reviewed under T-301-20.
4. **Live-key figures in tracked planning text.** Grep over the phase directory, the diff and `tests/fixtures/` found no UUID, no home path, no Supabase project ref, no JWT, key or secret shape. It did find the live key's book figures in `301-CONTEXT.md` (NAV, open profit, a BTC holding quantity) and in `301-VERIFICATION.md`, `301-RESEARCH.md` and `ROADMAP.md` (an anchor and its gap), plus the book alias `[id-17]`. The anchor figure already stood in the ROADMAP at the base. These are balances of the founder's own account, not identifiers or credentials, and `.planning/` is tracked in a public repo, so the founder may want them rounded or removed before the records PR. (2026-12-30: withheld in this folder before it was committed.) Not a register threat, no ruling needed to ship; flagged for awareness.

## Carry-forward

- Task 3 of plan 01 and plan 06 (post-deploy PROD evidence) are unchanged by this audit; re-audit if plan 06 records a PROD read or write.
- Optional cleanups, none blocking: drop `api_key=` from the cutoff WARNING or correct the `_BybitBtcCloseSource` docstring; add an `isfinite` check on `wallet_usd` in `_bybit_coin_level_wallet` so the overflow case refuses at the gate rather than at `build_mark_read`.

**threats_open:** 0 (plans 01 and 02-05 together). Non-blocking observations: 2 (key id in one log line; overflow product reaches `build_mark_read` before refusal). Both below the `high` threshold and neither counted.
