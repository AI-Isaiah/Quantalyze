---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
reviewed: 2026-12-20T15:25:34Z
depth: deep
files_reviewed: 2
files_reviewed_list:
  - analytics-service/scripts/utamark_probe.py
  - analytics-service/tests/test_utamark_probe.py
findings:
  critical: 2
  warning: 3
  info: 6
  total: 11
  necessity: 1
status: clean
---

# Phase 301: Code Review Report (plan 01, the UTA wallet probe)

**Reviewed:** 2026-12-20T15:25:34Z
**Depth:** deep (cross-checked against `services/equity_reconstruction.py` `_read_bybit_uta_mark`, `_price_wallet_totals`, `_drop_bybit_dust_unpriced`; `scripts/derivegaps_probe.py` `ReadOnlyRecordingExchange`, `failure_token`; `scripts/walletoffset_probe.py` `ratio_or_absent`; `scripts/deribit_ground_truth.py` `assert_sanitized`)
**Files Reviewed:** 2
**Status:** clean after round 2 (round 1: issues_found)

Severity mapping: HIGH goes to `critical:` and MEDIUM to `warning:`. LOW and INFO items are recorded here only (CLAUDE.md, TODOS rule (a)).

## Summary

The probe's plumbing is sound. I traced these and found no defect:
- **Read-only view.** `UtaReadView` subclasses the GET-only parent. It wraps only coroutine reads through the memo, and its own `fetch_ticker` is counted.
- **Single snapshot.** The gate replay asks `fetch_balance()`, `privateGetV5AccountInfo()` and `fetch_ticker("<C>/USDT")` with the same argument shapes as the probe, so every replayed call is a memo hit. A failed read replays its exception and is never re-sent.
- **Database.** There is one `api_keys` select through `ReadOnlySupabase`. The chained `.order("created_at").order("id")` appends in the installed postgrest, so the label order matches Task 3's `row_number()`.
- **Redaction.** Validators are bounded, refusal messages carry the key path only, and `assert_sanitized` messages are path-only too.
- **Exit codes and fingerprint.** Exit-code rules and the fingerprint (`utamark 0 1 46 20 11`) match the plan.

Measured: `pytest tests/test_utamark_probe.py` gives 61 passed. `mypy --strict` gives `Success: no issues found in 1 source file` for the script and again for the test file. PROOF-01 blocks for G1 to G6 are recorded in the SUMMARY, each naming the arm the plan requires. I did not replay the neuters, because the review is read-only.

Two defects affect the one approved run. Both were reproduced with a scratch harness that monkeypatches a copy in memory, built on the test file's own `_UtaVenue` and ccxt's real `parse_balance`; no source was edited.

1. **CR-01 (HIGH).** The verdict models compare Bybit's `usdValue` with `totalWalletBalance`. When the account holds open profit, the two sit on different bases. With open profit at about 5 % of NAV (the target key's last stored mark) and the haircut hypothesis made exactly true, the probe prints verdict `unexplained`, `agrees_tiered_all: false` and `implied_haircut_non_stable: 0.0923` against a true 0.02.
2. **WR-01 (MEDIUM), the open point you raised.** The probe does not apply the gate's dust rule. If a dust-sized unpriced coin is present, the gate reaches `uta_wallet_mismatch` while the probe prints `our_wallet_unpriced` with the headline `twb_vs_ours_all`, `gate_mismatch` and `gate_replay_consistent` all `field-absent`. The tripwire stays silent and the run exits 0.

Every synthetic row in the plan's verdict table has `totalPerpUPL` 0, equity equal to `walletBalance`, no dust coin, and a tier row for every held non-stable coin. So G3 and the G5 tripwire cannot fail on either defect. That is the PROOF-01 gap.

The necessity rubric was read; one Info-level necessity item is listed.

## Critical Issues

### CR-01 (HIGH): the verdict models mix Bybit's equity-basis `usdValue` with the wallet-basis `totalWalletBalance`, so any open profit sends the verdict to `unexplained`

**File:**
- `analytics-service/scripts/utamark_probe.py:838-871`: models `flat`, `excl`, `tier_all`, `excl_tier`, and `implied_haircut_non_stable`.
- `analytics-service/scripts/utamark_probe.py:649-656`: `_tier_weight`.
- `analytics-service/scripts/utamark_probe.py:659-697`: `uta_verdict` arms 4 to 9.

**Issue:** Each verdict model sums the coin's `usdValue` (`u`) and compares it with `totalWalletBalance` (TWB) through `near()`, at a tolerance of 0.2 % or $1:
- `flat = Σ u`
- `excl = Σ_on u`
- `tier_all = Σ f(w)·u/w`
- `implied = (Σ_ns u − (TWB − Σ_stable u)) / Σ_ns u`

TWB is defined on `walletBalance` (doc quote in the module docstring). The coin's `equity` is, per the same page (RESEARCH line 149), "Asset Wallet Balance + Asset Perp UPL + Asset Future UPL + Asset Option Value". The probe treats `u` as equity-basis in one place and as wallet-basis in another:
- `_basis_dev` (line 704) compares `u` with `equity × our last`, so it assumes `u` is equity-basis.
- The models compare `Σ u` with TWB, so they assume `u` is wallet-basis.

Both cannot hold once unrealised PnL is non-zero. RESEARCH's assumptions table (A1 to A8) does not name this case. A6 covers only the collateral ratio inside `usdValue`.

The probe's own Q1 reading `usd_sum_vs_total_equity` (Σ `usdValue` against `totalEquity`, defined "∑Asset Equity By USD value") expects Σ `u` = `totalEquity`. If that holds, the USDT row's `usdValue` carries the perp UPL, and every model is off by `totalPerpUPL`. The target key is likely to have open profit on the run day: CONTEXT records its last stored mark (mark day 2026-11-29) with open profit at about 5.4 % of NAV. That is 27 times the `near` tolerance.

Reproduced with the haircut-shaped venue (`_spec("collateral_ratio_haircut")`, haircut exactly 0.98 on BTC). I added USDT `equity` and `usdValue` raised by a UPL of 6 % of our wallet, `totalPerpUPL` equal to that UPL, `totalMarginBalance = TWB + UPL`, and `totalEquity = Σ usdValue`:

```
upl0  verdict=collateral_ratio_haircut  implied_haircut_non_stable=0.02    agrees_tiered_all=True
upl9k verdict=unexplained               implied_haircut_non_stable=0.0923  agrees_tiered_all=False
```

The haircut is true in both rows, but the second prints `unexplained`. The same algebra breaks the other hypotheses. Under a pure exclusion, `excl` = TWB + UPL is not near TWB. Under no haircut, `flat` = TWB + UPL is not near TWB. So for an account with open profit above about 0.2 % of the wallet, the token is `unexplained` whatever the cause, and every `agrees_*` boolean is false. The headline readings are unaffected: `twb_vs_ours_all`, `gate_mismatch` and `gate_replay_consistent` are all wallet-basis on both sides.

A reader can still recover the corrected haircut by hand from three printed 3-s.f. ratios (`equity_gap_not_perp_upl × implied_haircut_non_stable / equity_gap_over_equity`), so the run would not be wholly wasted. It is rated HIGH anyway, for three reasons:
- The plan's stated deliverable is a verdict that tells the causes apart.
- The `verdict:` and `target:` lines of `301-PROBE-RESULT.md` would carry the wrong token into the fix planning.
- The expected input for the target is the failing case, not an edge case.

**Fix (minimal; the vocabulary, and so the fingerprint, does not move):** build the models on Bybit's wallet-basis USD per coin, `uw = w · u / e`, which is Bybit's own price per unit times `walletBalance`. Use `None`, which leaves the key `unmeasured`, when `e` is missing or `<= 0`.

```python
# _Coin: add a derived wallet-basis value; keep raw u for basis_dev_* and usd_sum_vs_total_equity
@property
def uw(self) -> float | None:
    if self.u is None or self.e is None or self.e <= 0:
        return None
    return self.w * self.u / self.e
```

Use `uw` in place of `u` in these places, and leave every other reading as it is:
- `_sum_u` for `flat` and `excl`;
- `_tier_weight` (`f(w) · uw / w`);
- `sum_non_stable` and `sum_stable` inside `implied_haircut_non_stable` and `tier_haircut_non_stable`;
- `usd_known`;
- `usd_value_tracks_tier`;
- `twb_vs_usd_sum`.

`basis_dev_*`, `usd_sum_vs_total_equity` and `usd_sum_plus_perp_upl_vs_total_equity` keep raw `u`, which is how Q1 words them.

The fix rests on one assumption, stated so the run itself checks it: `usdValue` is equity times Bybit's price. The printed `usd_sum_vs_total_equity ≈ 0` and `usd_sum_plus_perp_upl_vs_total_equity ≠ 0` confirm it on the run. If the run shows the reverse, the raw-`u` models were right and the reader overrules the token.

Add one G3 row, `collateral_ratio_haircut_with_open_profit`, with the figures above and expected token `collateral_ratio_haircut`. Neuter: revert `uw` to `u` in `_sum_u`. The first RED must be that row.

## Warnings

### WR-01 (MEDIUM): the probe does not apply the gate's `_drop_bybit_dust_unpriced`, so a dust-sized unpriced coin costs the headline reading and silences the replay tripwire

**File:**
- `analytics-service/scripts/utamark_probe.py:1001`: `ours_all, unpriced_set = await _price_wallet_totals(view, totals)`.
- `analytics-service/scripts/utamark_probe.py:1027`: `unpriced=bool(unpriced_set)`.
- `analytics-service/scripts/utamark_probe.py:809-820`: `comparable`.
- `analytics-service/scripts/utamark_probe.py:666-667`: verdict arm 3.
- `analytics-service/scripts/utamark_probe.py:844-848`: `tiers_known`.

**Issue:** The gate calls `_drop_bybit_dust_unpriced(partial, balance)` before it tests `partial` (`services/equity_reconstruction.py:953-956`). The probe uses the raw set. On a snapshot holding one coin with no `/USDT` ticker whose Bybit `usdValue` is below the dust floor of `totalEquity`, the two diverge:
- **The gate** clears the set, reaches the comparison and returns `uta_wallet_mismatch`. That is the refusal PROD records every night.
- **The probe** prints `our_wallet_unpriced: true`, verdict `our_wallet_unpriced`, and `twb_vs_ours_all`, `twb_vs_ours_collateral`, `gate_mismatch`, `agrees_ours_all` and `gate_replay_consistent` all `field-absent`.

Both sides price the coin at 0, so the probe's `ours_all` already equals the gate's. Only the flag differs, and that flag throws away a comparison the gate made. Because `gate_replay_consistent` is absent rather than false, the tripwire counts nothing and `run()` exits 0, so the divergence is silent.

Reproduced with an added coin (`XYZ`, `walletBalance` 3, `usdValue` 0.02, both flags false, ticker raising `BadSymbol`):

```
dust      verdict=our_wallet_unpriced gate_outcome=uta_wallet_mismatch twb_vs_ours_all=field-absent gate_replay_consistent=field-absent
dust+fix  verdict=tier_unread         gate_outcome=uta_wallet_mismatch twb_vs_ours_all=-0.0164      gate_replay_consistent=True
```

Even with the dust rule applied, the verdict still degrades to `tier_unread` (with `tier_read: ok`). `tiers_known` at line 847 requires a tier row for every held non-stable coin, and a non-collateral dust coin has none. So a dust coin also costs `tier_haircut_non_stable` and every haircut arm.

**Why MEDIUM, not HIGH:** the trigger is conditional, and the evidence says it is absent for the target key today. CONTEXT records the target's `allocator_holdings` as USDT plus BTC only since asof 2026-12-01. The holdings writer records every held asset whatever its size, including an unpriced gap row (`services/allocator_positions.py:670-676`, "Every gap is written whatever its size (D-06)"). The other Bybit keys in the same run are not covered by that evidence. A dust coin acquired between the last holdings sync and the run would cost the target its headline, its `target:` line and a founder approval, which is why it should be fixed with CR-01 in the same fixer round.

**Fix (minimal; the fingerprint does not move):**

```python
# imports: add _drop_bybit_dust_unpriced from services.equity_reconstruction
ours_all, unpriced_set = await _price_wallet_totals(view, totals)
_drop_bybit_dust_unpriced(unpriced_set, balance)   # the gate's own rule, same balance object
```

Scope `tiers_known` to the non-stable coins that can carry collateral value, i.e. not known-`off`:

```python
tiers_known = usd_known and snap.tier_read == "ok" and all(c.code in bands for c in non_stable if not c.off)
```

An `off` coin then contributes `uw` to `tier_all` at ratio 1.0, as `_tier_weight` already does for a coin with no bands. Add one G5 or G3 row with that dust coin, asserting `gate_replay_consistent: true` and a measured `twb_vs_ours_all`. Neuter: drop the `_drop_bybit_dust_unpriced` line. The first RED must be that row.

## Silent-failure review (pr-review-toolkit:silent-failure-hunter, round 1), MEDIUM and above

Recorded by the phase orchestrator from the hunter's report. SF-H1 is the same defect as WR-01 (the dust rule) and is fixed once.

### SF-H1 (HIGH, same as WR-01): the probe's unpriced flag skips `_drop_bybit_dust_unpriced`
`take_snapshot` (`unpriced=bool(unpriced_set)`) never applies the gate's dust drop. A dust coin with no ticker makes the probe read `our_wallet_unpriced`, with every comparison `field-absent`, while the gate returns `uta_wallet_mismatch`. The tripwire reads absent, not false, so the run exits 0. Fix: apply `_drop_bybit_dust_unpriced(unpriced_set, balance)` after the first `_price_wallet_totals`. Add a pricing replay-consistency check (`gate_outcome == "wallet_unpriced"` iff `snap.unpriced`). Add a dust test.

### SF-H2 (HIGH): the run exits 0, and a key counts as measured, when nothing was measured or the replay did not reproduce the refusal
(A) An `unmeasured` verdict (wallet-balance reply of an unexpected shape, or `totalWalletBalance` or a `usdValue` missing) still sets `measured=True`, so `run()` returns 0. (B) A non-429 failure of `privateGetV5AccountInfo` is caught into `account_info=None`. The gate replay then returns `balance_error`, and `gate_replay_consistent` is absent with exit 0. The same applies to `borrow_present`, `account_mode_unsupported` and `uta_totals_unreadable`. Fix: count a key as measured only when `verdict != "unmeasured"` and `gate_outcome` is `uta_wallet_mismatch` or `marked`; otherwise exit 1 with a summary count. Alternatively, an account-info failure makes the key unmeasurable. Add tests: an all-unmeasured run exits 1, and an account-info failure exits 1. The existing test that pins the lenient behaviour (tests about :441-449) changes.

### SF-M3 (MEDIUM): unknown collateral flags are OFF in the exclusion readings and ON in the verdict
`_flag()` returns None for a missing or non-boolean `marginCollateral`/`collateralSwitch`. `.on` is then False but `.off` is also False. So `excl`, `excl_tier`, `ours_collateral` and the readings that depend on them drop the coin as if it were switched off, `non_stable_collateral_off` prints 0, and `any_off` is False, so a haircut or basis verdict can be returned on an unread switch. Fix: with `flags_known` false, those readings are `field-absent`, `non_stable_collateral_off` is `field-absent`, and `uta_verdict` returns `unmeasured`/`unexplained`. Add a test with a coin's flags removed.

### SF-M4 (MEDIUM): our wallet defaults to 0 when `balance["total"]` is unreadable
`take_snapshot` sets `totals = {}`, so `ours_all=0.0` with no unpriced flag, and `uta_verdict` still returns `index_basis`, `haircut_and_index_basis`, `collateral_switch_exclusion` or `unexplained` against a wallet never read. Fix: a missing or non-Mapping `total` is unmeasurable (raise, or `our_wallet_read: bool` gives `unmeasured`). Add a test.

### Test gap behind CR-01, WR-01/SF-H1..SF-M4
No synthetic row has open profit, a dust coin, a missing flag, a missing `total`, or an exit-code assertion for an all-unmeasured run or an account-info failure.

## Fix status (fixer round 1)

| Finding | Status | Commit |
|---|---|---|
| CR-01 | fixed | `1989a9991` |
| WR-01 / SF-H1 | fixed (once) | `aec1f3c22` |
| SF-H2 | fixed | `01cd69e72` |
| SF-M3 | fixed | `380af1411` |
| SF-M4 | fixed | `5ad8a2bd7` |
| R2-SF-M1 (round 2) | fixed | `471369711` |
| R2-SF-M2 (round 2) | fixed | `f4a63e826` |

IN-01..IN-06 are not fixed, by rule. The fingerprint did not move. Evidence: the `## Fixer round 1` section of `301-01-SUMMARY.md`.

## Info (LOW / INFO, recorded here only, not to be fixed or booked)

### IN-01 (LOW): `tier_unread` is printed while `tier_read` reads `ok`

**File:** `analytics-service/scripts/utamark_probe.py:695-696, 844-848`
**Issue:** "Tiers not known" also covers a successful read whose `collateralRatioList` is unparseable or that has no row for a held coin. The token name suggests a failed read. Every input is printed, so a reader can tell the two apart.
**Fix:** none needed, beyond knowing about it when reading the result.

### IN-02 (LOW): a `RateLimitExceeded` on `privateGetV5AccountInfo` loses the whole key record

**File:** `analytics-service/scripts/utamark_probe.py:990-993, 1014`
**Issue:** The probe swallows the error, but the gate replay re-raises the memoised `RateLimitExceeded`, so `measure_key` propagates it. The key then reads `failure/RateLimitExceeded`, and every component that did not need the account info is lost. This is as the plan specifies.
**Fix:** none.

### IN-03 (INFO): duplicated count check

**File:** `analytics-service/scripts/utamark_probe.py:232-249`
**Issue:** `_is_count` repeats `_is_count_or_absent`'s numeric body.
**Fix:** none needed.

### IN-04 (INFO, necessity): generality without instantiation in `UtaReadView.fetch_ticker`

**File:** `analytics-service/scripts/utamark_probe.py:505-507`
**Category:** necessity
**Issue:** The `if params:` branch is never reached. Both callers, `_price_wallet_totals` (`services/equity_reconstruction.py:485`) and `_last_of`, pass the symbol only.
**Fix:** none required.

### IN-05 (LOW): a coin row with no `coin` field is coded `"NONE"`

**File:** `analytics-service/scripts/utamark_probe.py:596`
**Issue:** `str(row.get("coin")).upper()` turns a missing field into the code `NONE`, which then classes as `other_non_stable` and joins nothing.
**Fix:** none needed; this needs a malformed venue reply to happen.

### IN-06 (INFO, outside the two files): public tracked amounts combine with the printed ratios

**File:** `.planning/phases/301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced/301-CONTEXT.md` (Phase Boundary)
**Issue:** The planning text already states the target key's NAV, open profit and BTC quantity in dollars and units. Together with the probe's ratios, these let a reader derive further amounts for that key. The probe's own contract is met.
**Fix:** a records-side judgment, not a code fix.

## Round 2 (re-review of fixer round 1, `63ad0c066..HEAD`)

**Reviewed:** 2026-12-20T15:41:51Z. **Verdict: no MEDIUM or higher remains.** The finding counts in the frontmatter are round 1's. Round 2 adds 0 HIGH, 0 MEDIUM and 5 LOW/INFO, listed below.

**Measured at HEAD:**
- `pytest tests/test_utamark_probe.py`: 68 passed.
- `mypy --strict` on the script and the test file: `Success: no issues found in 2 source files`.
- `deploy_fingerprint()`: `utamark 0 1 46 20 11`, unchanged. `KEY_RECORD_KEYS`, `SUMMARY_RECORD_KEYS` and `VERDICTS` are untouched.
- Scratch simulations ran on the test file's `_UtaVenue` with ccxt's real `parse_balance`, monkeypatched in memory only. No source file was edited.

### (1) Each finding is fixed at its cause

| Finding | Evidence at HEAD | Status |
|---|---|---|
| CR-01 | `_Coin.uw` (`utamark_probe.py:563`) is `w·u/e`, and `None` unless `e > 0`. `flat`, `excl`, `tier_all`, `excl_tier`, `implied`, `tier_hc`, `usd_known` and `twb_vs_usd_sum` now use it. `basis_dev_*` and the two Q1 equity readings keep raw `usdValue` (`raw_usd_sum`). With 6 % open profit added to five verdict rows, each still gives its own token: haircut → `collateral_ratio_haircut`, `agreement`, `collateral_switch_exclusion`, `index_basis`, `haircut_and_index_basis`. Negative open profit also reads `collateral_ratio_haircut`. | fixed |
| WR-01 / SF-H1 | `_drop_bybit_dust_unpriced(unpriced_set, balance)` at `:1036` is the gate's own function on the same balance object. The new pricing tripwire (`:833`) reads `false` whenever the gate's `wallet_unpriced` judgment differs from the probe's, in either direction. The dust row now reads `twb_vs_ours_all: -0.0164` and `gate_replay_consistent: true`. | fixed (see R2-IN-01 for the verdict on that row) |
| SF-H2 | `run()` (`:1192`) counts a key as measured only when `verdict != "unmeasured"` and the replayed gate returned `uta_wallet_mismatch` or a mark. Every other gate token, including an account-info failure replayed as `balance_error`, makes the key unmeasurable, prints its readings and exits 1. | fixed |
| SF-M3 | `flags_known` (`:807`) gates `excl`, `excl_tier`, `twb_vs_ours_collateral` and `non_stable_collateral_off`. A missing `excl` makes `uta_verdict` return `unmeasured`, so an unread switch no longer decides a token. | fixed |
| SF-M4 | `totals_read` marks a missing or non-mapping `balance["total"]` as an unread wallet. `comparable`, `measurable` and `coin_codes_join` all honour it. | fixed |

### (2) No new MEDIUM+ defect

- **`uw` and equity at or near zero.** No division by zero is possible: `e <= 0` or a missing `e` returns `None`, which leaves `usd_known` false and the verdict `unmeasured`. The key is then unmeasurable and the run exits 1, which is the fail-loud direction and never a wrong token. A coin with large open loss but positive equity still gives `u/e` = Bybit's price, so `uw` stays right. The only inaccuracy is rounding when `e` is a few units of its last decimal (R2-IN-03).
- **SF-H2's measured rule.** For the target key, PROD's nightly refusal is `uta_wallet_mismatch`, so the target is measured unless its verdict has no inputs. Other keys whose gate refuses earlier (`account_mode_unsupported`, `borrow_present`, `isolated_margin_unsupported`) still print every reading, count as unmeasurable and turn the exit code to 1. Task 3's check accepts `probe-exit: [01]` and its wrapper runs the probe in the background, so an exit 1 does not cost the run. Two bookkeeping side effects are LOW (R2-IN-02).
- **SF-M3's `flags_known`.** It spans every held coin, stable coins included (R2-IN-04). It errs towards `unmeasured`, never towards a token.
- **Redaction and the bounded vocabulary.** These are unchanged. No record key, validator, bound or emitter path changed. The one new output, `k<n> not measured: the gate replay did not reproduce a mark or the mismatch refusal`, is fixed text with the label only, on stderr. Every new reading still goes through `deviation` / `_show` → `ratio_or_absent` → `bounded`.
- **Read-only.** No new venue or database call was added. `_drop_bybit_dust_unpriced` is pure, apart from a log line, and logging is disabled in `main`.

### (3) The new tests can fail

The SUMMARY's `## Fixer round 1` records a RED, then a `cp`/`cmp` restore, then a GREEN for each fix: CR-01; WR-01 in three arms (dust drop, `tiers_known` scope, pricing tripwire); SF-H2; SF-M3; SF-M4. I re-ran two of those neuters myself, in memory, with no file touched:
- Dust drop replaced by a no-op: `test_a_dust_sized_unpriced_coin_is_dropped_as_the_gate_drops_it` went RED.
- `_Coin.uw` returning raw `u`: `test_open_profit_does_not_turn_a_true_haircut_into_unexplained` went RED.

Both passed again after the in-memory restore.

### Round 2 LOW / INFO (recorded here only)

- **R2-IN-01 (LOW): an immaterial collateral-off coin turns a pure haircut into `exclusion_and_haircut`.**
  - **Where:** `uta_verdict` arms 5 to 8, `utamark_probe.py:684-705`, and `any_off` at `:950`.
  - **What happens:** on the dust row (a 0.02 USD `XYZ` coin with `collateralSwitch` false) the verdict reads `exclusion_and_haircut`, not `collateral_ratio_haircut`. `any_off` has no materiality test, and arms 7 and 8 require that no held coin is off. The deciding inputs print correctly: `btc_collateral_switch: true`, `non_stable_collateral_off: 1`, `agrees_tiered_all: true`, `implied_haircut_non_stable: 0.02`.
  - **Why LOW:** this needs a held non-collateral coin, and the target's holdings show USDT and BTC only (WR-01's evidence).
  - **Gap:** the new dust test does not assert the verdict, so it cannot catch this.
  - **Optional fix:** count a coin as `off` for the verdict only when `uw > max(NEAR_ABS, NEAR_REL·|TWB|)`.
- **R2-IN-02 (LOW): two bookkeeping side effects of the SF-H2 rule.**
  - A key that is measured false by that rule keeps `unmeasurable_reason: none` and `failure_class: none`. The summary counts it under `keys_unmeasurable`, and stderr names it.
  - The summary's `verdict_*` counts run over measured keys only. `verdict_our_wallet_unpriced` and `verdict_unmeasured` can therefore no longer be non-zero: that verdict always comes with gate `wallet_unpriced`, or with no inputs. The per-key `verdict:` lines Task 3 derives are unaffected.
- **R2-IN-03 (LOW): edge cases of `uw` itself.**
  - A held coin with equity of zero or less, or a missing equity, now makes the whole key `unmeasured` (fail-loud).
  - A coin whose equity is a few units of its last decimal amplifies the string rounding in `u/e`.
  - Both need an account near liquidation.
- **R2-IN-04 (LOW): `flags_known` includes stable coins.** An unknown flag on USDT makes the verdict `unmeasured` even for the haircut arms, which need no exclusion reading. This errs towards fail-loud. Bybit documents both flags on every coin row.
- **R2-IN-05 (INFO): the open-profit test covers only the haircut row.** The other four hypotheses were checked here by simulation, and each kept its token. A parametrised row per hypothesis would pin them.

## Round 3 (re-review of `471369711` and `f4a63e826`)

**Reviewed:** 2026-12-20T15:49:47Z. **Verdict: both hunter round-2 MEDIUMs are closed, and the two commits add no MEDIUM or higher defect.** Round 3 adds 0 HIGH, 0 MEDIUM and 1 LOW.

**Measured at HEAD `bf154dbaa`:**
- `pytest tests/test_utamark_probe.py`: 70 passed.
- `mypy --strict` on the script and the test file: `Success: no issues found in 2 source files`.
- `deploy_fingerprint()`: `utamark 0 1 46 20 11`, unchanged.
- The code is byte-equal to `f4a63e826` under `analytics-service/`.

**A miss in my round 2.** Round 2 did not list either of these two defects. They were introduced by round 1's `tiers_known` scope change, which I had proposed under WR-01 and then cleared in round 2.

### Closed

| Finding | Fix | Evidence |
|---|---|---|
| R2-SF-M1: `usd_value_tracks_tier` raised `KeyError` | `bands_all = all(c.code in bands for c in non_stable)` now guards the only remaining `bands[c.code]` index (`utamark_probe.py:921`). | No other direct band index remains in the module. Both new tests went RED with `KeyError` when run in memory against the round-1 probe (`0922344d0`). |
| R2-SF-M2: an off, untiered coin was counted at ratio 1.0 | `tier_all`, the tiered non-stable sum (so `tier_haircut_non_stable` and `implied_minus_tier_haircut`) and `usd_value_tracks_tier` now need `bands_all`. | Against the intermediate probe (`471369711`), `test_an_off_coin_with_no_tier_row_leaves_the_all_coin_tier_readings_unread` went RED with an `AssertionError`, and the M1 test passed there, as expected. |

### No new MEDIUM+ defect

- **The verdict.** It can only change where an off coin lacks a tier row, which is exactly when `tier_all` turns `None`. Arms 7 and 8, the only arms that read `tier_all`, already require that no coin is off. Arms 5 and 6 read `excl_tier` over the on coins only, and that model is unchanged.
- **Redaction and vocabulary.** No record key, validator, bound or output path changed.

### Round 3 LOW (recorded here only)

- **R3-IN-01 (LOW): the dust test now pins R2-IN-01's mislabel as expected behaviour.** `test_a_dust_sized_unpriced_coin_is_dropped_as_the_gate_drops_it` asserts `verdict == "exclusion_and_haircut"` for a pure haircut whose only off coin is a 0.02 USD dust coin. It still meets its own intent, the dust drop. If R2-IN-01 is ever fixed by a materiality rule, this assertion changes with it.

---

_Reviewed: 2026-12-20T15:25:34Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

### Silent-failure hunter, round 3

None: R2-SF-M1 and R2-SF-M2 are closed at their cause (`bands_all` gates the `tracks` lookup, `tier_all` and the tiered non-stable sum), and commits 471369711 and f4a63e826 add no new MEDIUM+ silent failure.
