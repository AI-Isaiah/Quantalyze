---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
plan: 03
subsystem: analytics-service
tags: [okx, derive, transfers, flows, key-mode, d-02]
requires:
  - 264-01
provides:
  - an opt-in typed bills pass (type 1, no instType) in the OKX walk with a drained side channel
  - services/okx_transfer_flows.py (classifier, closed refusals, ARCHIVE_BALCHG_IS_CCY_AMOUNT)
  - the derive's OKX flow branch: transfer bills replace deposit and withdrawal history
  - two new refusal tokens in READ_INCOMPLETE_TOKENS
  - the private real-walk derive harness other plans import (tests/test_okx_transfer_flows_derive.py)
affects:
  - 264-06 (re-points the superseded arms listed below, runs the neuters N1-N7)
  - 264-05 (switched-unit valuation of a switch-coin transfer, DQ-02 band option A)
tech-stack:
  added: []
  patterns:
    - opt-in keyword plus ContextVar side channel drained on the statement after the read (as the unit-switch read)
key-files:
  created:
    - analytics-service/services/okx_transfer_flows.py
    - analytics-service/tests/test_okx_transfer_flows.py
    - analytics-service/tests/test_okx_transfer_flows_derive.py
  modified:
    - analytics-service/services/exchange.py
    - analytics-service/services/job_worker.py
decisions:
  - "Transfer bills REPLACE deposit and withdrawal history for OKX at the derive's flow seam (orchestrator planning decision, pinned by D1-D3)."
  - "ARCHIVE_BALCHG_IS_CCY_AMOUNT = True (docs plus the Phase 179 live reading of the bills-archive chain)."
  - "A transfer in USDE, PYUSD or USDB is a coin row (refused), because ccxt_rows_to_dated_flows values only STABLECOINS at 1.0."
metrics:
  duration: one session
  completed: 2026-12-06
status: complete
actuals:
  tokens: 17100
  tasks: 2
  commits: 3
plan_head_before: c3ef605362c2ed0d734ee47a9ab643bc3b787317
plan_head_after: e069ffeb367b0ce36b5a95394d56d5bf0ae4c64c
---

# Phase 264 Plan 03: OKX transfer bills become flows on the nightly derive Summary

The nightly OKX derive now reads the account's funding and trading transfer bills inside its bills walk and books them as `ExternalFlow`s through the existing `external_flows` seam, in key and strategy mode, instead of the deposit and withdrawal history; a non-stable transfer or an unreadable bill refuses the derive by its own closed token.

## Start commit and commits

Start commit (plans 264-06 and 264-05 read it): `c3ef605362c2ed0d734ee47a9ab643bc3b787317`, branch `phase-264-keybase` at 264-01's last commit. Work is on `phase-264-keybase-p03`.

| Commit | What |
|---|---|
| `6dd46f067` | `fix(264-03)`: the typed pass, the classifier, the derive's OKX branch, the tracer |
| `6fb76164b` | `test(264-03)`: classifier, walk and driven arms |
| `e069ffeb3` | `test(264-03)`: D9a guard records the realized read's keywords, D10 asserts the marks were read, amount-basis evidence names its endpoint |

`commits:` is measured: `git rev-list --count` from the start commit to the code head is 3 (the plan-head ledger file of protocol 0c was not written; the start commit above is the base). This SUMMARY is a fourth, docs-only commit.

## What changed

- `services/exchange.py`: `_okx_bills_window_read` gains keyword-only `bill_type_filter` (default None, requests byte-identical); `fetch_daily_pnl` and `fetch_all_trades` gain keyword-only `okx_transfers` (default False). With it set, each completed window's routes are read once more with `type=1` and no `instType`; the typed rows join only when the window completes (a cap or deadline stops the walk with the existing flags); each kept row is a copy with `_served_by` (`bills` or `bills_archive`); rows are deduped by `billId` keeping the 7-day copy. `_LAST_OKX_TRANSFER_READ` and `get_and_clear_last_okx_transfer_read` (None = not asked; a tuple, empty when none, once an opted-in walk ran its loop). The transfer rows never enter the realized aggregation or the non-USD census.
- `services/okx_transfer_flows.py` (new): `okx_transfer_flow_rows`, `OkxTransferBillRefused` with the closed reasons `type_filter_ignored`, `unknown_subtype`, `direction_conflict`, `malformed`, and `ARCHIVE_BALCHG_IS_CCY_AMOUNT`.
- `services/job_worker.py`, inside `run_derive_broker_dailies_job`: `okx_transfers=True` only when `venue == "okx"`; the drain beside the unit-switch drain; `elif venue == "okx":` between the Bybit branch and the else; `READ_INCOMPLETE_TOKENS` gains `okx_transfer_bill_unreadable` and `okx_transfer_non_usd`.
- Not touched: `okx_archive_job.py`, `nav_twr.py`, `ccxt_flows.py`, `ccxt_flow_fetch.py`, `okx_archive_classify.py`, `okx_opening_balance.py`, `_book_switched_series`, the DQ-02 block, `_reconstruct_ccxt_member`, every Bybit and Binance path, every shared test harness.

## OKX v5 docs read (quoted verbatim)

Fetched 2026-12-06 from https://www.okx.com/docs-v5/en/ with `curl` (5.4 MB), converted to text with a stdlib script run under `python3 -I`, and searched section by section.

- Get balance: "Retrieve a list of assets (with non-zero balance), remaining balance, and available amount in the trading account." `totalEq`: "Total account assets denominated in USD".
- Get bills details (last 7 days), `GET /api/v5/account/bills`: "This endpoint can retrieve data from the last 7 days." Request `type`: "Bill type  Please refer to Get bill types for the list of available types." `balChg`: "Signed change in account balance for this event, in the currency specified by the ccy field. Positive: balance increased (e.g., received funding fee rebate, closed profitable trade). Negative: balance decreased (e.g., paid trading fee, settled a loss)." `bal`: "Balance at the account level". `ccy`: "Account balance currency". `from`: "The remitting account 6: Funding account 18: Trading account Only applicable to transfer. When bill type is not transfer, the field returns ""." `to`: "The beneficiary account 6: Funding account 18: Trading account Only applicable to transfer. When bill type is not transfer, the field returns ""."
- Get bills details (last 3 months), `GET /api/v5/account/bills-archive`: "This endpoint can retrieve data from the last 3 months." `balChg`: "Change in balance amount at the account level". `posBalChg`: "Change in balance amount at the position level". `bal`: "Balance at the account level". `from` and `to`: the same text as the 7-day endpoint.
- Get bill types, `GET /api/v5/account/subtypes`: example type "1" typeDesc "Transfer", subType "11" "Transfer in", subType "12" "Transfer out".
- Funds transfer: "This endpoint supports the transfer of funds between your funding account and trading account, and from the master account to sub-accounts."
- Get deposit address, `to`: "The beneficiary account 6: Funding account 18: Trading account The users under some entity (e.g. Brazil) only support deposit to trading account."
- Get deposit history, `from`: "Deposit account If the deposit comes from an internal transfer, this field displays the account information of the internal transfer initiator, which can be a mobile phone number or email address (masked), and will return "" in other cases"; `to`: "Deposit address If the deposit comes from the on-chain, this field displays the on-chain address, and will return "" in other cases".
- Withdrawal: "Only supported withdrawal of assets from funding account. Common sub-account does not support withdrawal."
- Get withdrawal history, `to`: "Receiving address".

None of the plan's STOP conditions fired: the page still says withdrawal is from the funding account only, a transfer is still type 1 with subType 11 or 12, `from` and `to` are still 6 and 18, and no text puts either endpoint's `balChg` in a unit other than `ccy`.

Semantics used: `totalEq` is the trading account's equity, so the trading account gains or loses capital only through a type-1 bill; an on-chain withdrawal leaves the funding account, so a transfer out followed by a withdrawal is one outflow against `totalEq` (D1). A deposit that reaches the funding account is no trading-account flow until it is moved over (D2, D3).

## Amount basis: ARCHIVE_BALCHG_IS_CCY_AMOUNT = True (ESTABLISHED)

- Docs: the archive's `balChg` is "Change in balance amount at the account level", beside `bal` "Balance at the account level" and `ccy` "Account balance currency"; the only other scope the page names for a change figure is "at the position level" (`posBalChg`). The account-level change is the change of the currency's account balance, the quantity the 7-day endpoint words as "Signed change in account balance for this event, in the currency specified by the ccy field."
- The repo's own use of this very endpoint, with a recorded live reading: `services/okx_opening_balance.py` reads `bills-archive`, chains `bal` and `balChg` per currency exactly, requires the newest `bal` to match the balance endpoint's `cashBal` (to 1e-12 of the larger, Phase 179 D-07) and refuses the opening if any currency breaks. The Phase 179 records (`.planning/milestones/v1.20-phases/179-okxbillschain-the-okx-bills-chain-closes-for-a4-or-the-break/179-05-SUMMARY.md` and `179-07-SUMMARY.md`) show it on a live OKX account: `opening_check=measured reason=none ... bills_read=1490 bal_over_cashbal=1` and `bills_read=1492 bal_over_cashbal=1`. Every currency in the walk chained, so `balChg` and `bal` are in one currency's units.
- Not cited: `okx_archive_classify.verify_bal_chain` chains the quarterly `bills-history-archive` files, a different endpoint.
- Caveat: that reading is the account-level chain over all bills, not a transfer bill in particular, and this plan made no live measurement (no PROD access). The walk therefore keeps the 7-day copy when both endpoints serve a `billId`, and a coin row carries `amount_established` (True for the 7-day endpoint, else the recorded constant) for plan 264-05.

## RED evidence (pre-fix code, verbatim)

PROOF-01 shape: the start commit's `exchange.py` and `job_worker.py` stand in for the pre-fix code; the test modules are the committed ones.

### Task 1: the tracer on unmodified code (`red-head-task1.txt`)

```
    @pytest.mark.asyncio
    async def test_a_transfer_out_in_the_reach_is_a_flow_and_the_earlier_days_keep_their_base(
        self,
    ) -> None:
        """D-02 tracer. A 95000 USDT transfer out on today-10 and a live anchor of 100000: the day
        today-20 (before the transfer) was traded on a base of 193930 (100000 - 50 - 20 + 95000 -
        1000), so its return is 1000/193930. Without the flow the derive divides by the post-transfer
        base and writes 1000/98930, about 1.96x too large, and from the day that ages out of the
        reach on it can never be re-derived (Phase 262)."""
        run = await run_transfer_derive()
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        cal = run.cal
        expected = roll_return(ANCHOR_USD, TRACER_PNL, {10: -95_000.0}, 20)
        assert expected == pytest.approx(1000.0 / 193_930.0, abs=1e-12)
        got = run.returns_by_day[day_of(cal, 20)]
>       assert got == pytest.approx(expected, abs=1e-9), (
            f"today-20 return {got!r}; the no-flow value would be {1000.0 / 98_930.0!r}"
        )
E       AssertionError: today-20 return 0.010108157282927322; the no-flow value would be 0.010108157282927322
E       assert 0.010108157282927322 == 0.00515649976795751 ± 1.0e-09
E         
E         comparison failed
E         Obtained: 0.010108157282927322
E         Expected: 0.00515649976795751 ± 1.0e-09

tests/test_okx_transfer_flows_derive.py:381: AssertionError
=========================== short test summary info ============================
FAILED tests/test_okx_transfer_flows_derive.py::TestKeyModeBooksTransferBills::test_a_transfer_out_in_the_reach_is_a_flow_and_the_earlier_days_keep_their_base
1 failed in 8.67s
```

The stored return equals the no-flow value to the last digit, so the arm tests the defect and not a harness error. After the fix the same arm passes (1 passed).

### Task 2: the driven arms on the pre-fix code (`red-head-task2.txt`)

Both service files were backed up, overwritten with their start-commit versions, the module run, and both restored with `cp` from the byte backups; each `cmp` was silent. Run on the final committed test file (the first Task 2 run predated the D9a and D10 tightening and was redone).

```
FFFFFFF..F                                                               [100%]
=================================== FAILURES ===================================
_ TestKeyModeBooksTransferBills.test_a_transfer_out_in_the_reach_is_a_flow_and_the_earlier_days_keep_their_base _

self = <tests.test_okx_transfer_flows_derive.TestKeyModeBooksTransferBills object at 0x11b9a5850>

    @pytest.mark.asyncio
    async def test_a_transfer_out_in_the_reach_is_a_flow_and_the_earlier_days_keep_their_base(
        self,
    ) -> None:
        """D-02 tracer. A 95000 USDT transfer out on today-10 and a live anchor of 100000: the day
        today-20 (before the transfer) was traded on a base of 193930 (100000 - 50 - 20 + 95000 -
        1000), so its return is 1000/193930. Without the flow the derive divides by the post-transfer
        base and writes 1000/98930, about 1.96x too large, and from the day that ages out of the
        reach on it can never be re-derived (Phase 262)."""
        run = await run_transfer_derive()
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        cal = run.cal
        expected = roll_return(ANCHOR_USD, TRACER_PNL, {10: -95_000.0}, 20)
        assert expected == pytest.approx(1000.0 / 193_930.0, abs=1e-12)
        got = run.returns_by_day[day_of(cal, 20)]
>       assert got == pytest.approx(expected, abs=1e-9), (
            f"today-20 return {got!r}; the no-flow value would be {1000.0 / 98_930.0!r}"
        )
E       AssertionError: today-20 return 0.010108157282927322; the no-flow value would be 0.010108157282927322
E       assert 0.010108157282927322 == 0.00515649976795751 ± 1.0e-09
E         
E         comparison failed
E         Obtained: 0.010108157282927322
E         Expected: 0.00515649976795751 ± 1.0e-09

tests/test_okx_transfer_flows_derive.py:393: AssertionError
_ TestTransfersReplaceDepositAndWithdrawalHistory.test_d1_a_transfer_out_then_the_withdrawal_is_one_outflow _

self = <tests.test_okx_transfer_flows_derive.TestTransfersReplaceDepositAndWithdrawalHistory object at 0x11c1721e0>

    @pytest.mark.asyncio
    async def test_d1_a_transfer_out_then_the_withdrawal_is_one_outflow(self) -> None:
        cal = Calendar.now()
        run = await run_transfer_derive(
            cal=cal, withdrawals=[history_row(cal, 8, "withdrawal", 94_990.0)]
        )
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
>       assert _flow_days(run) == [(day_of(cal, 10), -95_000.0)], (
            "the on-chain withdrawal of what the transfer already moved must not be a second outflow"
        )
E       AssertionError: the on-chain withdrawal of what the transfer already moved must not be a second outflow
E       assert [('2026-11-28', -94990.0)] == [('2026-11-26', -95000.0)]
E         
E         At index 0 diff: ('2026-11-28', -94990.0) != ('2026-11-26', -95000.0)
E         Use -v to get more diff

tests/test_okx_transfer_flows_derive.py:431: AssertionError
_ TestTransfersReplaceDepositAndWithdrawalHistory.test_d2_a_deposit_history_row_with_no_transfer_bill_books_nothing _

self = <tests.test_okx_transfer_flows_derive.TestTransfersReplaceDepositAndWithdrawalHistory object at 0x11c1728a0>

    @pytest.mark.asyncio
    async def test_d2_a_deposit_history_row_with_no_transfer_bill_books_nothing(self) -> None:
        cal = Calendar.now()
        run = await run_transfer_derive(
            cal=cal,
            bills=_no_flow_bills(cal),
            deposits=[history_row(cal, 15, "deposit", 50_000.0)],
        )
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
>       assert run.external_flows == []
E       AssertionError: assert [ExternalFlow...uantity=None)] == []
E         
E         Left contains one more item: ExternalFlow(utc_day_iso='2026-11-21', usd_signed=50000.0, currency='USD', quantity=None)
E         Use -v to get more diff

tests/test_okx_transfer_flows_derive.py:444: AssertionError
_ TestTransfersReplaceDepositAndWithdrawalHistory.test_d3_a_deposit_history_row_beside_a_transfer_in_books_the_transfer_once _

self = <tests.test_okx_transfer_flows_derive.TestTransfersReplaceDepositAndWithdrawalHistory object at 0x11c172e40>

    @pytest.mark.asyncio
    async def test_d3_a_deposit_history_row_beside_a_transfer_in_books_the_transfer_once(self) -> None:
        cal = Calendar.now()
        bills = _no_flow_bills(cal) + [transfer_bill(6, cal, 15, "50000", sub_type="11")]
        run = await run_transfer_derive(
            cal=cal, bills=bills, deposits=[history_row(cal, 16, "deposit", 50_000.0)]
        )
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
>       assert _flow_days(run) == [(day_of(cal, 15), 50_000.0)]
E       AssertionError: assert [('2026-11-20', 50000.0)] == [('2026-11-21', 50000.0)]
E         
E         At index 0 diff: ('2026-11-20', 50000.0) != ('2026-11-21', 50000.0)
E         Use -v to get more diff

tests/test_okx_transfer_flows_derive.py:457: AssertionError
_ TestRefusalsByName.test_d4_a_non_stable_transfer_refuses_the_derive_by_its_own_token _

self = <tests.test_okx_transfer_flows_derive.TestRefusalsByName object at 0x11c1723c0>

    @pytest.mark.asyncio
    async def test_d4_a_non_stable_transfer_refuses_the_derive_by_its_own_token(self) -> None:
        cal = Calendar.now()
        bills = _no_flow_bills(cal) + [transfer_bill(6, cal, 12, "0.5", sub_type="11", ccy="BTC")]
        run = await run_transfer_derive(cal=cal, bills=bills)
        assert run.result is not None
>       assert run.result.outcome == DispatchOutcome.FAILED, run.result
E       AssertionError: DispatchResult(outcome=<DispatchOutcome.DONE: 'done'>, error_message=None, error_kind=None, trade_count=None)
E       assert <DispatchOutcome.DONE: 'done'> == <DispatchOutc...LED: 'failed'>
E         
E         - failed
E         + done

tests/test_okx_transfer_flows_derive.py:474: AssertionError
___ TestRefusalsByName.test_d4b_an_unknown_transfer_subtype_refuses_by_name ____

self = <tests.test_okx_transfer_flows_derive.TestRefusalsByName object at 0x11c173140>

    @pytest.mark.asyncio
    async def test_d4b_an_unknown_transfer_subtype_refuses_by_name(self) -> None:
        cal = Calendar.now()
        bills = _no_flow_bills(cal) + [transfer_bill(6, cal, 12, "7", sub_type="13")]
        run = await run_transfer_derive(cal=cal, bills=bills)
        assert run.result is not None
>       assert run.result.outcome == DispatchOutcome.FAILED, run.result
E       AssertionError: DispatchResult(outcome=<DispatchOutcome.DONE: 'done'>, error_message=None, error_kind=None, trade_count=None)
E       assert <DispatchOutcome.DONE: 'done'> == <DispatchOutc...LED: 'failed'>
E         
E         - failed
E         + done

tests/test_okx_transfer_flows_derive.py:486: AssertionError
_ TestStrategyModeSharesTheSeam.test_d7_strategy_mode_books_the_same_transfer __

self = <tests.test_okx_transfer_flows_derive.TestStrategyModeSharesTheSeam object at 0x11c1736b0>

    @pytest.mark.asyncio
    async def test_d7_strategy_mode_books_the_same_transfer(self) -> None:
        """The flow seam is one call site for both modes (CONTEXT "Planning decisions", replace
        rule: "key and strategy mode")."""
        run = await run_transfer_derive(key_mode=False)
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        cal = run.cal
>       assert _flow_days(run) == [(day_of(cal, 10), -95_000.0)]
E       AssertionError: assert [] == [('2026-11-26', -95000.0)]
E         
E         Right contains one more item: ('2026-11-26', -95000.0)
E         Use -v to get more diff

tests/test_okx_transfer_flows_derive.py:500: AssertionError
------------------------------ Captured log call -------------------------------
WARNING  quantalyze.analytics.metrics:metrics.py:3607 rolling-series finalize: dropped 29/39 (74.4%) NaN/Inf points
_ TestStoredMarksAndTransfers.test_d10_stored_marks_on_both_sides_of_the_transfer_day_see_one_flow _

self = <tests.test_okx_transfer_flows_derive.TestStoredMarksAndTransfers object at 0x11c178830>

    @pytest.mark.asyncio
    async def test_d10_stored_marks_on_both_sides_of_the_transfer_day_see_one_flow(self) -> None:
        """Marks on today-12 and today-8 (both sides of the transfer day) are the account's NAV at
        the end of those days under the roll: 194930 before the transfer, 99930 after. The booked
        flow sits between them exactly once, and nothing refuses the derive over its placement."""
        cal = Calendar.now()
        marks = [stored_mark(cal, 12, 194_930.0), stored_mark(cal, 8, 99_930.0)]
        run = await run_transfer_derive(cal=cal, marks=marks)
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        assert run.marks_reads >= 1, "the derive read the stored marks, so the arm is not vacuous"
        assert run.read_incomplete_markers == []
        (key_inputs,) = run.key_inputs_payloads
>       assert key_inputs["flows"] == [{"utc_day_iso": day_of(cal, 10), "usd_signed": -95_000.0}]
E       AssertionError: assert [] == [{'utc_day_is...d': -95000.0}]
E         
E         Right contains one more item: {'utc_day_iso': '2026-11-26', 'usd_signed': -95000.0}
E         Use -v to get more diff

tests/test_okx_transfer_flows_derive.py:565: AssertionError
=========================== short test summary info ============================
FAILED tests/test_okx_transfer_flows_derive.py::TestKeyModeBooksTransferBills::test_a_transfer_out_in_the_reach_is_a_flow_and_the_earlier_days_keep_their_base
FAILED tests/test_okx_transfer_flows_derive.py::TestTransfersReplaceDepositAndWithdrawalHistory::test_d1_a_transfer_out_then_the_withdrawal_is_one_outflow
FAILED tests/test_okx_transfer_flows_derive.py::TestTransfersReplaceDepositAndWithdrawalHistory::test_d2_a_deposit_history_row_with_no_transfer_bill_books_nothing
FAILED tests/test_okx_transfer_flows_derive.py::TestTransfersReplaceDepositAndWithdrawalHistory::test_d3_a_deposit_history_row_beside_a_transfer_in_books_the_transfer_once
FAILED tests/test_okx_transfer_flows_derive.py::TestRefusalsByName::test_d4_a_non_stable_transfer_refuses_the_derive_by_its_own_token
FAILED tests/test_okx_transfer_flows_derive.py::TestRefusalsByName::test_d4b_an_unknown_transfer_subtype_refuses_by_name
FAILED tests/test_okx_transfer_flows_derive.py::TestStrategyModeSharesTheSeam::test_d7_strategy_mode_books_the_same_transfer
FAILED tests/test_okx_transfer_flows_derive.py::TestStoredMarksAndTransfers::test_d10_stored_marks_on_both_sides_of_the_transfer_day_see_one_flow
PASSED tests/test_okx_transfer_flows_derive.py::TestOtherVenuesAreUntouched::test_d9a_binance_passes_no_okx_keyword_and_reads_its_own_history
PASSED tests/test_okx_transfer_flows_derive.py::TestOtherVenuesAreUntouched::test_d9a_bybit_passes_no_okx_keyword_and_reads_the_unified_edge
8 failed, 2 passed in 5.41s
```

Predicted and observed: the tracer, D1, D2, D3, D4, D4b, D7 and D10 RED by `AssertionError`; both D9a arms GREEN. On the fixed code all 10 pass.

### D9a can fail (neuter, one extra proof beyond the plan)

The D9a guard was first written so that it could not fail (it asserted over an empty list). The advisor review caught it; the harness now records the realized read's keywords for every read and the arms assert exactly one read without `okx_transfers`. Neuter: with the `venue == "okx"` condition dropped in `job_worker.py` (byte backup, `cp`, `cmp` silent after restore), both arms went RED:

```
E       AssertionError: assert 'okx_transfers' not in {'since_ms': None, 'read_deadline_s': 397.0, 'okx_transfers': True}
E       AssertionError: assert 'okx_transfers' not in {'since_ms': None, 'read_deadline_s': 397.0, 'okx_transfers': True}
2 failed, 8 deselected
```

Plan 264-06's N1-N7 remain its own.

## Request cost (L5, W6)

Derived from the window routing rule (14 seven-day windows from the 93-day reach: 12 archive-only, one straddling the 7-day live floor, one live-only), not from the code under test:

- Base walk (no keyword): 12 x 4 + 8 + 4 = **60** requests.
- Typed pass adds one request per (window, endpoint) routed: 12 + 2 + 1 = **15**, so **75** requests with `okx_transfers=True`.
- Ratio **1.25**. The typed reads use the same pacing and backoff as the instType reads, so the walk's time grows by at most that ratio on an account with no transfer page beyond the first (one extra page per additional 100 transfer bills in a window). Plan 264-07 reads the first PROD nightly's job durations against `DAILY_PNL_READ_DEADLINE_S` (397 s).

## Test results

- New modules: `tests/test_okx_transfer_flows.py` (27 tests) and `tests/test_okx_transfer_flows_derive.py` (10 tests): 37 test functions, **60 passed** in the pair run (parametrized arms).
- Wave set (`test_okx_transfer_flows.py`, `test_okx_transfer_flows_derive.py`, `test_okxtrades_walk.py`, `test_okx_reach_guard.py`, `test_okx_unit_switch_fetch.py`): **116 passed**.
- mypy strict, the CI invocation, from `analytics-service/`: head `Success: no issues found in 150 source files`; after `Success: no issues found in 151 source files`.
- Interpreter: the main checkout's analytics venv, confirmed to import `services` from THIS checkout. That venv has quantstats 0.0.81 against the repo's 0.0.86 pin, which is the whole source of the baseline failures below.

### Baseline at the start commit (`pytest-head.txt`)

`18 failed, 18379 passed, 104 skipped, 2 xfailed, 889 warnings in 699.16s (0:11:39)`. Every one of the 18 is the borrowed venv's quantstats version (the repo pins 0.0.86; the venv has 0.0.81) and none touches this plan. Plan 264-06's end gate compares against this list:

```
tests/test_metrics.py::test_fig03_live_greeks_and_r_squared_on_a_strategy_gap_pair
tests/test_metrics.py::test_fig03_live_psr_matches_mirror[benign_all_positive]
tests/test_metrics.py::test_fig03_live_psr_matches_mirror[benign_mixed]
tests/test_metrics.py::test_fig03_live_psr_matches_mirror[golden_returns_with_nan_days]
tests/test_metrics.py::test_fig03_live_psr_matches_mirror[golden_returns]
tests/test_metrics.py::test_fig03_live_rolling_alpha_matches_the_mirror
tests/test_metrics.py::test_fig03_live_sortino_matches_the_skipna_count
tests/test_metrics.py::test_fig03_serenity_is_the_historical_tail_not_the_parametric_default
tests/test_metrics.py::test_fig03_stored_cvar_keeps_the_repo_floor_index_rule
tests/test_metrics.py::test_fig03_time_in_market_is_the_unrounded_observed_exposure[fig03_gappy]
tests/test_metrics.py::test_fig03_win_rate_is_nan_invariant
tests/test_metrics.py::test_q166_parity_every_mirror_matches_live_quantstats[common_sense_ratio-golden_returns_with_nan_days]
tests/test_metrics.py::test_q166_parity_every_mirror_matches_live_quantstats[serenity_index-benign_all_positive]
tests/test_metrics.py::test_q166_parity_every_mirror_matches_live_quantstats[serenity_index-benign_mixed]
tests/test_metrics.py::test_q166_parity_every_mirror_matches_live_quantstats[serenity_index-golden_returns_with_nan_days]
tests/test_metrics.py::test_q166_parity_every_mirror_matches_live_quantstats[serenity_index-golden_returns]
tests/test_metrics.py::test_rank05_quantstats_pin_is_still_0_0_86
tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false
```

The baseline full-suite run overlapped the first source edits by a few minutes; test collection had already imported the services, and the result is consistent with the after-run (the same 18 plus the 13 below), so it is taken as the baseline.

### After the three code commits (`pytest-after-full.txt`)

`31 failed, 18426 passed, 104 skipped, 2 xfailed, 889 warnings in 602.67s (0:10:02)`: the 18 baseline failures, none fixed or newly broken among them, plus 13 new ones, all in the five files plan 264-06 owns.

## Hand-off for plan 264-06 (`handoff-failures.txt`)

13 ids, each superseded by the replace rule (OKX deposit and withdrawal history is no longer a flow source) or by the new keyword. Plan 264-06 re-points them; none is edited here.

| Id | Why it fails now |
|---|---|
| `tests/test_derive_broker_dailies_dualmode.py::TestBybitUnifiedTransfersAreFlows::test_other_venues_keep_the_on_chain_reads_and_never_read_unified[okx]` | asserts the OKX derive calls the on-chain deposit and withdrawal readers (replace rule: it does not; got 0 calls where 2 were expected) |
| `tests/test_derive_broker_dailies_dualmode.py::TestCcxtFullHistoryVerdictThroughTheDerive::test_okx_history_inside_the_floor_with_a_day_zero_deposit_is_inception` | feeds an OKX deposit-history row as the day-zero flow; no longer read |
| `tests/test_derive_broker_dailies_dualmode.py::TestCcxtFullHistoryVerdictThroughTheDerive::test_okx_pnl_history_older_than_the_floor_is_not_full_history` | feeds OKX deposit-history rows to the DQ-02 terminus; no longer read |
| `tests/test_derive_broker_dailies_dualmode.py::TestReadIncompleteMarkerHelpers::test_the_token_set_is_exactly_the_shipped_closed_set` | pins the token set; it gains `okx_transfer_bill_unreadable` and `okx_transfer_non_usd` |
| `tests/test_derive_broker_dailies_dualmode.py::TestRealizedReadRefusedByName::test_the_derive_asks_for_the_read_deadline_because_it_alone_drains_the_flags` | exact-kwargs arm; the OKX realized read now also carries `okx_transfers=True` |
| `tests/test_job_worker.py::TestDeriveBrokerDailies::test_flow_fetch_lower_bound_shares_normalized_terminus` | asserts the OKX flow fetch's `since_ms`; OKX no longer calls the fetch (KeyError on the call record) |
| `tests/test_job_worker.py::TestDeriveBrokerDailies::test_okx_keeps_structurally_external_withdrawal` | feeds an OKX withdrawal-history row; no longer read (the flow is 0 where 6000 was expected) |
| `tests/test_job_worker.py::TestDeriveBrokerDailies::test_retention_gap_segments_and_flags_complete_with_warnings` | feeds OKX deposit-history rows to the retention-gap segment; no longer read (pre-terminus days leak) |
| `tests/test_job_worker.py::TestDeriveBrokerDailies::test_transient_flow_fetch_error_is_retryable_not_a_segment` | makes the OKX flow fetch raise a NetworkError; OKX no longer calls it (DID NOT RAISE) |
| `tests/test_okx_unit_switch_derive.py::TestRefusalsKeepTodaysNamedFailure::test_key_mode_hands_the_read_the_resolver_since_plan_09` | exact-kwargs arm; the read now also carries `okx_transfers=True` |
| `tests/test_okx_unit_switch_derive.py::TestRowsDatedAfterTheLatestCompletedDay::test_a_deposit_dated_today_is_left_to_the_next_derive_and_taken_out_of_the_anchor` | switched-harness deposit-history row; no longer read (anchor arithmetic changes) |
| `tests/test_okx_unit_switch_edges.py::TestADepositBeforeTheFirstMarksReadIsCountedInIt::test_deposit_before_first_mark_leaves_the_early_days_true` | switched-harness deposit-history row; no longer read |
| `tests/test_okx_unit_switch_key_mode.py::TestTracerFounderShapedKeyDerive::test_flows_on_coin_days_are_the_native_flow_times_that_days_own_close` | switched-harness deposit-history rows on coin days; no longer read (flows list is empty) |

The same 13 ids, one per line prefixed `FAILED `, are in the scratchpad file `264-03/handoff-failures.txt` the plan names; this table is the durable copy. The harness this plan built (`run_transfer_derive`, `tracer_bills`, `transfer_bill`, `history_row`, `stored_mark`, `roll_return`, `TransferDerive`) is importable by 264-06 and 264-05.

Note for 264-06's re-pointing: the superseded switched-harness arms book their flows through `deposits=`; to keep their intent they need a type-1 transfer bill in the bills they hand `FakeOkx` instead (a coin-day flow also needs plan 264-05's valuation).

## Diff gates

`git diff --name-only <start> HEAD` names exactly the five files above. The printed values: shared harness or existing test file edited: 0; `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json`: 0; `.planning` edit outside this phase directory: 0 (before this SUMMARY).

## Not applicable, recorded

`_reconstruct_ccxt_member` builds composite strategy rows in memory and never key rows (its docstring: "NEVER upserted per-key here"), so D-02's member-path clause does not apply and it stays unchanged.

## Known limits

- **L1** (CONTEXT "Planning decisions"): entities whose deposits land directly in the trading account ("The users under some entity (e.g. Brazil) only support deposit to trading account.") are recorded, not built. Such a deposit leaves no type-1 bill, and the replace rule means no deposit-history read catches it either.
- **L3**: the archive rebuild's live window (`okx_archive_job._live_reference`) still books deposit and withdrawal history and no transfer bills (unchanged by D-02's rule; it calls `fetch_all_trades` without the keyword).
- **L4**: the OKX composite member path (`_reconstruct_ccxt_member`) is unchanged; PROD has no OKX composite member (263).
- **L5**: the typed pass adds about one request per window and endpoint inside the same read deadline: measured above, read on PROD in plan 264-07.
- Intermediate state inside the PR: until 264-05 lands, a booked transfer near the 90-day floor can trip the DQ-02 band; no deploy happens between the plans.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The D9a guard arms could not fail**
- **Found during:** advisor review after Task 2.
- **Issue:** the arms asserted `fetch_kwargs == [] or all(...)` while the harness never recorded the keywords of a caller-supplied realized read, so the list was always empty.
- **Fix:** the harness wraps every realized read and records its keywords; the arms assert exactly one read without `okx_transfers`; neuter proof above; Task 2's pre-fix run was redone on the final test file.
- **Files modified:** `analytics-service/tests/test_okx_transfer_flows_derive.py`
- **Commit:** `e069ffeb3`

**2. [Rule 1 - Bug] The amount-basis docstring cited the wrong endpoint**
- **Issue:** it named `verify_bal_chain` (the quarterly `bills-history-archive` files) as evidence for the `bills-archive` figure.
- **Fix:** it now cites `okx_opening_balance.py` and the Phase 179 live reading of the very endpoint; the quarterly chain is named as a different endpoint and not cited.
- **Files modified:** `analytics-service/services/okx_transfer_flows.py`
- **Commit:** `e069ffeb3`

### Judgement calls to confirm

- **USDE, PYUSD, USDB transfers refuse.** The realized read's `is_stable_value` counts those three codes as stable; `STABLECOINS` and the valuer `ccxt_rows_to_dated_flows` (which these rows feed) do not. The classifier follows the valuer, so a transfer in one of them is a coin row and refuses by `okx_transfer_non_usd` while a realized bill in it does not refuse. This is conservative and consistent with the plan's `STABLECOINS` wording; widen only with a price rule.
- **An unknown type-1 subType is a permanent nightly refusal** (`okx_transfer_bill_unreadable`, permanent). Watch the first PROD nightly's derive outcomes in plan 264-07.
- **State updates skipped by the brief's rules.** The executor's standard `roadmap.update-plan-progress`, `state.*` handlers, `requirements.mark-complete` and `windows append` write outside this phase directory; the brief forbids `.planning` edits outside the phase dir, so the orchestrator owns them. Only this SUMMARY is committed under `.planning`. No stubs or skipped tests were left behind, so no ledger entry is owed.

## Threat Flags

None: no new endpoint, auth path, file access or schema surface; the typed pass is a read of the same two bills endpoints already walked.

## Self-Check

## Self-Check: PASSED

Created files exist (the classifier module and both test modules); commits `6dd46f067`, `6fb76164b` and `e069ffeb3` are ancestors of the branch head; `npm run check:planning-hygiene`'s script (`scripts/check-planning-hygiene.ts` via the main checkout's `tsx`) exits OK on 13245 tracked files; the SUMMARY carries no full UUID and no home, private or venv path.
