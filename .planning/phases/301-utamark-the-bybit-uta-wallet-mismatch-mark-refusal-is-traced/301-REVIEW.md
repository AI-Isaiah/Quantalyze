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
status: issues_found
---

# Phase 301: Code Review Report (plan 01, the UTA wallet probe)

**Reviewed:** 2026-12-20T15:25:34Z
**Depth:** deep (cross-checked against `services/equity_reconstruction.py` `_read_bybit_uta_mark`, `_price_wallet_totals`, `_drop_bybit_dust_unpriced`; `scripts/derivegaps_probe.py` `ReadOnlyRecordingExchange`, `failure_token`; `scripts/walletoffset_probe.py` `ratio_or_absent`; `scripts/deribit_ground_truth.py` `assert_sanitized`)
**Files Reviewed:** 2
**Status:** issues_found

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

---

_Reviewed: 2026-12-20T15:25:34Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
