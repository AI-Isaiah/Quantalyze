---
phase: 291-fxconvert
reviewed: 2026-12-21T23:11:08Z
depth: standard
files_reviewed: 40
files_reviewed_list:
  - analytics-service/services/allocator_positions.py
  - analytics-service/services/closed_sets.py
  - analytics-service/services/equity_reconstruction.py
  - analytics-service/services/exchange.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/native_price_sources.py
  - analytics-service/services/native_to_usd.py
  - analytics-service/services/price_rule.py
  - analytics-service/tests/fixtures/native_to_usd_oracle.json
  - analytics-service/tests/test_bybit_btc_anchor_derive.py
  - analytics-service/tests/test_bybit_eur_anchor.py
  - analytics-service/tests/test_closed_sets.py
  - analytics-service/tests/test_fx03_eur_valuation.py
  - analytics-service/tests/test_mt5_derive_branch.py
  - analytics-service/tests/test_native_price_census.py
  - analytics-service/tests/test_native_price_sources.py
  - analytics-service/tests/test_native_to_usd.py
  - analytics-service/tests/test_nav_marks_l4_read.py
  - analytics-service/tests/test_price_rule.py
  - src/__tests__/degrade-warning-scan.test.ts
  - src/__tests__/display-sign-single-source.test.ts
  - src/__tests__/native-price-inputs-literal-pin.test.ts
  - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
  - src/app/(dashboard)/allocations/AllocationDashboardV2.unpriced-account.test.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
  - src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx
  - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
  - src/lib/degrade-warnings.test.tsx
  - src/lib/degrade-warnings.ts
  - src/lib/dollar-validation.test.ts
  - src/lib/dollar-validation.ts
  - src/lib/factsheet/native-to-usd.test.ts
  - src/lib/factsheet/native-to-usd.ts
  - src/lib/native-price-inputs.ts
  - src/lib/price-basis.test.ts
  - src/lib/price-basis.ts
  - src/lib/queries.my-allocation.test.ts
  - src/lib/queries.test.ts
  - src/lib/queries.ts
findings:
  critical: 0
  warning: 2
  info: 4
  total: 6
  necessity: 0
status: issues_found
---

# Phase 291 PR-A (plans 01 to 06): Code Review Report

**Reviewed:** 2026-12-21T23:11:08Z
**Depth:** standard
**Files Reviewed:** 40
**Diff:** `origin/main...phase-291-pra-tip` (`863534155`)
**Status:** issues_found

## Summary

Two MEDIUM findings share one cause. PR-A now prices a euro deposit or withdrawal at the ECB rate, but two callers still combine that flow with an anchor that leaves the euro balance out. On `origin/main` a flow the venue and CoinGecko could not price was refused by name. On PR-A it goes through, and the return series is inflated with status `complete`.

No path was found, by reading, where a BTC, USD or MT5 figure changes. PROD held no euro balance when the phase was scoped (291-CONTEXT), so neither finding moves a current figure, provided no composite member has an old euro flow.

**The recorded limit** (no fixing for 5 or more days, live equity without the euro leg reaches the returns combine): there is something worse than recorded. "Equals the figure before this phase" holds only where the euro flow was already priced. See WR-02.

What was run: two scratch probes outside the repo, calling the branch's own functions. No test suite, mypy, tsc or lint was run for this review.

## Warnings

### WR-01: A composite Bybit member books a euro flow but not the euro balance

**Classification:** WARNING. **Severity:** MEDIUM. **User-facing:** yes (composite track record). **Stored data:** yes (composite return series).

**File:** `analytics-service/services/job_worker.py:17049` (`run_stitch_composite_job._reconstruct_ccxt_member`), with `job_worker.py:4706-4720` (`_resolve_ccxt_flow_price_index`)

**Issue:** The single-key derive passes `eur_rate_reader` into the Bybit anchor. The composite member calls `fetch_account_equity_and_upnl_usd(ctx.exchange, venue)` with no reader, so its anchor is stable coins only. Both share `_resolve_ccxt_flow_price_index`, which PR-A changed to price EUR, EURC and EURI at the ECB rate. The flow is counted and the balance is not.

Failure scenario, run on the real functions with a fake exchange that does not list `EUR/USDT` and an empty CoinGecko answer. The member holds USDT 20,950 and EUR 10,000, the EUR was deposited on 10 Nov, and P&L is 50 USD a day for 19 days:

| Code | Anchor | Result |
|---|---|---|
| `origin/main` | 20,950 | `NavReconstructionError`: the member degrades as `reconstruction_failed`, visibly |
| PR-A | 20,950 | flow 10,842 booked, cumulative return **7.48%**, status `complete` |
| Correct (euro in the anchor) | 31,792 | cumulative return 3.88% |

With a smaller stable balance the pre-deposit NAV goes negative and the member loses days (`negative_nav_guard`).

Limits of the claim:
- The change from "refused" to "wrong" applies where the old sources had no price. EUR and EURI have no CoinGecko id override; whether Bybit lists their USDT pairs was not checked.
- Where the pair was listed (EURC, probably), the mismatch already existed on `origin/main`.
- Once the member has a stored mark, days after the first mark come from marks. The days before it are still wrong.
- BTC has the same composite gap on `origin/main`. It is not part of this finding.

**Fix:** For `venue == "bybit"`, build the same `_BybitEurRateSource` and hand it to the anchor. Keep BTC as it is today with a close reader that answers `None`:

```python
_eur_source = _BybitEurRateSource(_utc_now()) if venue == "bybit" else None

async def _no_btc_close() -> float | None:
    return None  # the composite anchor's BTC treatment is unchanged

_anchor_kwargs = (
    {} if _eur_source is None
    else {"btc_close_reader": _no_btc_close, "eur_rate_reader": _eur_source.get}
)
equity, balance_error, open_unrealized_usd, upnl_unreadable = (
    await fetch_account_equity_and_upnl_usd(ctx.exchange, venue, **_anchor_kwargs)
)
if _eur_source is not None and _eur_source.state == "unreadable":
    raise FxFixingsReadError("stitch_composite: the stored EUR rates were not readable")
if _eur_source is not None and _eur_source.state == "missing":
    raise _CcxtMemberDegrade("reconstruction_failed")
```

`FxFixingsReadError` reaches the generic arm and is retried. Side effect: a garbled BTC quantity then reads as `balance_error` in the composite, as it does in the single-key derive. Add a test with a EUR deposit and a held EUR balance that asserts the anchor passed to `combine_realized_and_funding`.

### WR-02: With no fixing stored, a strategy derive publishes inflated returns where `origin/main` refused

**Classification:** WARNING. **Severity:** MEDIUM, low likelihood. **User-facing:** yes (strategy factsheet). **Stored data:** yes (daily return series).

**File:** `analytics-service/services/job_worker.py:12723` (`run_derive_broker_dailies_job`, `_combine_balance = equity`) and `:11783` (only `unreadable` is judged)

**Issue:** This is the recorded limit, but worse than recorded. When `_eur_rate_source.state == "missing"`, `equity` lacks the euro leg. An older euro flow still has its own fixing, so `_resolve_ccxt_flow_price_index` prices it and the combine receives the flow without the balance. The arithmetic is WR-01's: 7.48% instead of 3.88%, status `complete`.

On `origin/main` a EUR or EURI flow with no venue or CoinGecko price ended in a permanent, named refusal. The BTC precedent also defers until the cutoff and then logs a warning; the euro path does neither. The `_eur_rate_unpriced` flag is read only in the key-mode epilogue, so in strategy mode nothing on the published track record says a fixing was missing.

Bounds:
- It needs no fixing for 5 or more days, a euro balance, a euro flow inside the window, and no stored first mark. With a usable stored mark, `_realized_era_frozen_at_first_mark` replaces the balance and the series is safe.
- In key mode the allocator book is protected: the key is left out by name or anchored on its last mark.
- For a flow that was already priced before this phase, the figure is as wrong as before, not worse.

**Fix:** Do not combine on an anchor known to be partial in strategy mode. In the `venue == "bybit"` block, when the era was not frozen, retry instead of publishing:

```python
if (
    not is_key_mode
    and _eur_rate_source is not None
    and _eur_rate_source.state == "missing"
    and not _era_frozen  # no mark, or _realized_era_frozen_at_first_mark returned a reason
):
    return DispatchResult(
        outcome=DispatchOutcome.FAILED,
        error_message="derive_broker_dailies: no EUR rate is stored for the latest day — retrying",
        error_kind="transient",
    )
```

Key mode keeps its current path. Add a strategy-mode arm to `test_bybit_eur_anchor.py`: the existing `missing` arms assert key-mode output only.

## Info

LOW severity. Under the project rule these are recorded here only, not fixed and not booked in `TODOS.md`.

### IN-01: A euro coin Bybit values at 0 refuses the mark whatever its size

**Classification:** WARNING (LOW). **Stored data:** a missing mark day.
**File:** `analytics-service/services/equity_reconstruction.py:962` (`_bybit_coin_level_wallet`)
**Issue:** On `origin/main` a zero-valued euro residue was a zero leg and was cleared as dust. Now `eur_zero_price` refuses the whole mark every night while the residue is there. The stated reason (the restatement would add the coin back) matters only if `qty x rate` is material. Whether Bybit reports `usdValue` "0" for such a residue was not checked.
**Fix:** If it is ever seen, refuse only when `qty x eur_rate` exceeds the mark's own tolerance.

### IN-02: On Binance a failed EUR rate read refuses the day's mark instead of retrying

**Classification:** WARNING (LOW). **Stored data:** a missing mark day.
**File:** `analytics-service/services/equity_reconstruction.py:726-731` (`_fetch_current_equity`)
**Issue:** The read failure returns `(None, set())`, `read_marked_equity_usd` turns it into `balance_error`, and the derive finishes. If no later derive runs that UTC day, the write-once mark for that day never exists. This departs from "a failed read is transient, never a gap", but matches how every other failed Binance mark read behaves, and the 291-04 summary records it.
**Fix:** None needed now.

### IN-03: A dated account with an unknown price input gets no sentence on the page

**Classification:** WARNING (LOW). **User-facing:** yes, if it could occur.
**File:** `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx:599` (`UnpricedAccountNote`)
**Issue:** The account is out of the total and the note says nothing. Only the console and Sentry record it. On `origin/main` the account would still have been named. No writer emits such a token today. A `eur_rate` dated entry has the same gap until PR-UI, which the R-8 merge order covers.
**Fix:** Print the cause-free `allocation.unpriced-whole` sentence for a dated entry whose `input` is null.

### IN-04: The `fx_rates` module docstring is out of date

**Classification:** WARNING (LOW).
**File:** `analytics-service/services/fx_rates.py:17-20`
**Issue:** It says no converter and no holdings pricing reads the rate yet. After PR-A the spot poll, the flow index, the reconstruct anchor and the Bybit derive all do. The file is outside the diff.
**Fix:** One dated line naming the 291 consumers.

## Claims checked

| Claim | Result |
|---|---|
| BTC output unchanged (converter, poll, Bybit derive) | Holds by reading. The converter changes are a parameter rename plus a unit guard; the BTC arms of the anchor and comparator are untouched. |
| No MT5 figure moves | Holds by reading. The MT5 poll and derive sites are unchanged. The Holdings sentence is narrowed to BTC, and the par-valued rows already printed none. |
| Euro never at $1 or the venue ticker | Holds on the production paths changed here, apart from the deliberate Bybit cross-check. `okx_opening_balance._usd_close_on` still prices EUR from OHLCV, but `read_okx_opening` has no caller in `services/` or `routers/`. |
| A missing fixing is a named gap | Holds for holdings and key mode. Fails for strategy mode (WR-02). |
| A failed read is transient | Holds for the poll, the Bybit derive and flows. Flows classify as `unknown`, which is retried. Binance marks are IN-02. |
| Euro counted once, same rate, in the Bybit anchor and its comparator | Holds in the single-key derive: one memoised value reaches both. The composite anchor omits the euro (WR-01). |
| Python and TypeScript converters agree | Holds on the shared oracle by reading. The TypeScript function guards the unit itself; in Python the guard sits in `UsdSeriesConverter`, as the docstring says. |

---

_Reviewed: 2026-12-21T23:11:08Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
