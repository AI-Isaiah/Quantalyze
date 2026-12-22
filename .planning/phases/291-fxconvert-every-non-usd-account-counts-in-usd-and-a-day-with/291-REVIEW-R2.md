---
phase: 291-fxconvert
reviewed: 2026-12-21T23:54:34Z
depth: standard
files_reviewed: 7
files_reviewed_list:
  - analytics-service/services/allocator_positions.py
  - analytics-service/services/exchange.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_bybit_eur_anchor.py
  - analytics-service/tests/test_fx03_eur_valuation.py
  - analytics-service/tests/test_mt5_derive_branch.py
  - analytics-service/tests/test_stitch_composite_job.py
findings:
  critical: 0
  warning: 0
  info: 3
  total: 3
  necessity: 0
status: issues_found
---

# Phase 291 PR-A: Code Review Report, round 2

**Reviewed:** 2026-12-21T23:54:34Z
**Depth:** standard
**Files Reviewed:** 7
**Diff:** `phase-291-pra-tip..12966742b` (the fix round)
**Status:** issues_found (three LOW, no MEDIUM or above from this PR)

## Summary

All five round-1 findings are closed at their cause, each by a test that goes red without the fix. The fix round adds no MEDIUM or higher finding. Three LOW notes are recorded below.

One MEDIUM exists on `origin/main` and is not made worse by this PR: the Binance anchor counts USDT only, so a held EURI balance under a booked EURI deposit inflates returns. It is described under question 4 and is not in the counts.

**What was run.** The new tests on a scratch copy of HEAD, green, then again with 11 separate edits that each remove one part of a fix; every edit turned the expected test red. One probe of the combine for question 4. Public market-data reads from Binance and Bybit. Not run: the full suites, mypy, lint.

## 1. Are the five closed?

| Finding | Closed | Edit made to the copy | Test that went red |
|---|---|---|---|
| WR-01 composite Bybit anchor | yes | no rate reader passed | `test_ccxt_bybit_member_anchor_counts_the_euro_balance`, all 3 arms |
| | | `missing` not judged | same test, `missing` |
| | | BTC guard removed | same test, `rate-stored` |
| WR-02 strategy publishes without a fixing | yes | refusal off | `..._retries_a_strategy_with_no_frozen_era`, both arms |
| | | `not _era_frozen` removed | `..._publishes_a_strategy_frozen_at_its_first_mark` |
| H-1 EUR read failure reworded | yes | first re-raise removed | `test_eur_read_failure_reaches_the_handler_as_the_rates_note[spot]` |
| | | second re-raise removed | same test, `[okx-re-read]` |
| M-1 no log line | yes | log off | `..._missing_fixing_warns_once_by_day_and_key[missing]` |
| M-2 permanent failure on a missing fixing | yes | block off | `..._without_a_fixing_retries_and_stamps_nothing[eur]`, `[eurc-euri]` |
| | | other rows not re-valued | same test, `[eur-beside-unpriced-coin]` |
| | | every euro row skipped | `..._with_its_fixing_and_a_structural_fault_stays_permanent` |

## 2. Did the fixes introduce anything new?

Nothing at MEDIUM or above.

- **The M-2 block.** If the remaining rows value cleanly, the refusal can only have come from a skipped euro row, so the conclusion is sound. The second valuation takes no `instants`, so nothing is appended twice. An exception other than `NavReconstructionError` from it would propagate as it does from the first call; no input that reaches it was found. The new names do not leak, because every path through the arm returns.
- **`_era_frozen`.** It is set on the one path where the first mark's own wallet replaces the live balance, and starts `False` in the only branch that reads it.
- **Composite raise and degrade.** `FxFixingsReadError` passes the member handler's degrade arms, reaches the bare re-raise and is retried. The degrade is named on the factsheet (`degraded_members`). See IN-02.
- **Optional `btc_close_reader`.** With `None`, BTC is neither parsed nor priced, as in the stable-only reader. The single-key derive always passes one.
- **After retries run out, strategy mode.** The status bridge writes `failed` with "Analytics could not complete after several automatic retries. Retry the sync, or contact support if it keeps failing." That is true. A nightly marked refresh over healthy figures is protected, so the figures stay.
- **After retries run out, key mode.** The key is not named by this path. `origin/main` was equally silent. See IN-01.

## 3. Is existing output unchanged?

Holds by reading for BTC, USD and MT5: the fix round touches no line on an MT5 path, and the BTC arm only gains a `None` guard.

"Key-mode Bybit unchanged except the log line" is **not quite true**. The M-2 block has no mode condition and no venue condition, so in key mode, and on Binance, a euro flow without a fixing now ends `transient` instead of `permanent`. No figure or stored row changes.

## 4. Does Binance have WR-01's mismatch? Does sFOX?

**Binance: yes, and it was already on `origin/main`. This PR does not turn a refusal into a wrong figure there.**

The single-key derive and the composite both anchor Binance on `fetch_usdt_balance_with_status`, which is the USDT coin alone. A priced euro deposit that is still held as euro is therefore booked as a flow with no balance behind it.

| Code | Can it reach the Binance flow list? | On `origin/main` |
|---|---|---|
| EURI | yes, on-chain deposit | priced from `EURI/USDT` (listed, candles from 2024-08-28, trading today): **the mismatch already existed** |
| EUR | no: ccxt 4.5.89 `fetch_deposits` reads fiat orders only with a `fiat` flag or a fiat code, and `fetch_ccxt_transfers` passes neither | `EUR/USDT` is listed from 2020-01-03, so it would have been priced |
| EURC | not expected: `EURCUSDT` is an invalid symbol on Binance | would have been refused |

Measured with 20,950 USDT and 10,000 EURI held, and 50 USD a day of P&L for 19 days:

| Flow price | USDT-only anchor | Anchor with the euro |
|---|---|---|
| `origin/main`, 1.0850 (illustrative venue close) | 7.78% | 3.97% |
| This PR, 1.0842 (ECB) | 7.77% | 3.97% |

The PR moves the wrong figure by about a hundredth of a point.

**The pre-existing defect** is MEDIUM, user-facing and stored (return series). It covers every non-USDT coin on Binance, USDC and BTC included, not only the euro. Days after the first stored mark come from marks, which do count the euro. The CONTEXT's PROD list holds no Binance key, and P-13 puts Binance-specific holdings outside v1.25. Minimal fix when it is taken up: give the Binance anchor the same multi-coin treatment as Bybit. It should not hold this PR.

**Bybit is the contrast.** `EURUSDT`, `EURIUSDT` and `EURCUSDT` all return an empty list on Bybit's global spot endpoint today. So `origin/main` had no venue price there, and WR-01 was a real change from refused to wrong.

**sFOX: no.** `sfox_flows_by_day` refuses any flow outside `USD_FAMILY` by name, before and after this PR. It uses neither the price index nor the ECB rate, and its NAV is the venue's own `usd_value`.

## Narrative Findings (AI reviewer)

LOW severity. Under the project rule these are recorded here only: not fixed, not booked in `TODOS.md`.

### IN-01: In key mode a euro flow without a fixing ends without naming the key

**Classification:** WARNING (LOW). **User-facing:** yes. **Stored data:** no. **Origin:** already on `origin/main` for a refused flow.
**File:** `analytics-service/services/job_worker.py:12315-12346` (`run_derive_broker_dailies_job`, the `except NavReconstructionError` arm)
**Issue:** The new transient return does not call `_name_refused_key`, as the timeout arm just above does. After three attempts the job ends `failed_final`, and the book names the key a day late, or never for a single-key book (that function's own docstring). It needs a flow on a day with no fixing in the 4 days before it.
**Fix:** If ever wanted, call `_name_refused_key` in key mode before the return.

### IN-02: In a fixing outage a composite publishes without the leg instead of retrying

**Classification:** WARNING (LOW). **User-facing:** yes. **Stored data:** yes. **Origin:** this PR.
**File:** `analytics-service/services/job_worker.py:17122-17123` (`_reconstruct_ccxt_member`)
**Issue:** When the member holds euro and no fixing is stored for 5 or more days, the composite completes without that leg, and the factsheet says so. The single-key derive retries and leaves the published series alone. If every member degrades, the job fails permanently with "No composite member could be reconstructed." This follows round 1's suggested fix and matches how an unpriced flow already degrades. The FX refresh alerts on every failed run, and the next good run restores the leg.
**Fix:** None needed now. Raising a retryable error instead would match the single-key path.

### IN-03: Comments and one log prefix no longer match the behaviour

**Classification:** WARNING (LOW). **User-facing:** no. **Stored data:** no. **Origin:** this PR.
**File:** `analytics-service/services/job_worker.py:5969-5971`, `:11797-11799`, `:6001`
**Issue:** The `_BybitEurRateSource` docstring and the comment in the derive say a missing fixing never defers; strategy mode now fails transiently on it. The composite also emits log lines that start with `derive_broker_dailies:`. The queue's three attempts span about 2.5 minutes, so they do not outlast a missing fixing; the next scheduled derive is what recovers.
**Fix:** One sentence in the docstring when the file is next touched.

---

_Reviewed: 2026-12-21T23:54:34Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
