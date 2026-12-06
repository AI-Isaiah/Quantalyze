---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
plan: 05
subsystem: analytics-service
tags: [okx, derive, transfers, flows, unit-switch, dq-02, proof-01, d-02]
requires:
  - 264-03
  - 264-06
provides:
  - a switched OKX account's transfer in its coin is valued at its own UTC day's stored close and booked as a flow
  - the amount-basis refusal okx_transfer_coin_amount_unestablished (permanent, a READ_INCOMPLETE_TOKENS member)
  - DQ-02 band option A: the OKX terminus and boundary-evidence floor are the bills reach
  - the transfer classifier aligned with the realized read's stable set (USDE, PYUSD, USDB at par)
affects:
  - 264-07 (post-deploy measurement, owned by the orchestrator)
key-files:
  created:
    - analytics-service/tests/test_okx_transfer_flows_switched.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/services/okx_transfer_flows.py
    - analytics-service/tests/test_okx_transfer_flows_derive.py
    - analytics-service/tests/test_okx_transfer_flows.py
    - analytics-service/tests/test_derive_broker_dailies_dualmode.py
decisions:
  - "Option A is applied OVER flow_coverage_terminus_day (moving its answer from the 90-day floor to the reach), not around it: 18 derive arms in five files pin that helper off, and bypassing it made them segment."
  - "A stable-value coin transfer (USDE, PYUSD, USDB) is stated in USD with source_currency kept, because ccxt_rows_to_dated_flows and the flow price index key on STABLECOINS alone."
  - "The held switch-coin rows are checked and valued inside _book_switched_series, the only place the stored closes are read."
metrics:
  duration: one session
  completed: 2026-12-06
status: complete
actuals:
  tokens: 10100
  tasks: 3
  commits: 5
plan_head_before: fa95a71abdbfbdae6b8b73c5c007311668d931f4
plan_head_after: 18bf837975926e45f4ccfc525deb03c21b96e97a
---

# Phase 264 Plan 05: a switched OKX account books a transfer in its coin, and the DQ-02 band no longer deletes days Summary

A switched OKX account's funding and trading transfer in its coin is now valued at the stored close of its own UTC day and booked as a flow (after an amount-basis check), a USDE, PYUSD or USDB transfer is a stable row valued at par like the realized read treats a bill in the same currency, and the OKX DQ-02 terminus sits at the bills reach so a transfer near the 90-day floor no longer NaNs and deletes stored days the next walk cannot rebuild.

## Start commit and commits

Start commit: `fa95a71abdbfbdae6b8b73c5c007311668d931f4` (`phase-264-keybase` at the merge of plans 264-03 and 264-06). Work is on `phase-264-keybase-p05`.

| Commit | What |
|---|---|
| `50146bc4c` | `fix(264-05)`: the switch-coin transfer held, checked and valued in `_book_switched_series`; the tracer |
| `06fff5f3c` | `fix(264-05)`: option A (terminus at the bills reach), the edge arms S2, S3, S3b, S4, S5, D8 and the band arm D5 |
| `221e62f58` | `fix(264-05)`: the transfer classifier follows the realized read's stable set; classifier arm and driven arm S6 |
| `d4efd78b5` | `fix(264-05)`: option A applied over the terminus helper instead of around it (18 pinned arms had started segmenting) |
| `18bf83797` | `test(264-05)`: the closed token set names `okx_transfer_coin_amount_unestablished` |

`commits:` is measured: `git rev-list --count` from the start commit to the code head is 5. This SUMMARY is a sixth, docs-only commit.

## What changed

- `services/job_worker.py`, inside `run_derive_broker_dailies_job`:
  - the `elif venue == "okx"` flow branch holds the coin rows of the switch coin in `_okx_switch_coin_rows` (empty on every other path) when `_unit_switch_read.switch` is set and every coin row is in that coin; any other coin, or a coin on an account with no switch, keeps plan 264-03's `okx_transfer_non_usd` refusal;
  - `_book_switched_series` first checks `amount_established` on every held row (`okx_transfer_coin_amount_unestablished`, permanent, mapped at the call site to `_refuse_incomplete_read(..., read="flows")`), then splits the rows by day against `latest_close_day`: a row dated after it is valued at `_anchor_price` and joins `_flows_after_close` before `_anchor_usd` is computed (SF-02 for a coin transfer); each other row is valued at `closes_by_day[day]`, with `switch_day_unpriced` on or before S and `coin_segment_unpriced` after S when the close is missing; the valued flows join the builder's flows, one `FlowInstant` per row at its own timestamp (`_event_flow_instants`) and `external_flows` (one entry per UTC day, same-day amounts summed), so the marks apply, the DQ-02 evidence and `key_inputs.flows` see them;
  - the DQ-02 block keeps calling `flow_coverage_terminus_day`; for OKX, when it returns a terminus, the terminus becomes `pd.Timestamp(_okx_bills_reach_day(_now_utc))` (only when the first return day is older than it) and the same timestamp is the `retention_floor` handed to `flow_coverage_gap_evidence`. `_ccxt_full_history_verdict`, the D-11 inception verdict, the composite member path's own DQ-02 copy, Bybit and Binance are untouched;
  - `READ_INCOMPLETE_TOKENS` gains `okx_transfer_coin_amount_unestablished`.
- `services/okx_transfer_flows.py`: the classifier uses `price_rule.is_stable_value` (STABLECOINS plus USDE, PYUSD, USDB). A stable-value code outside `STABLECOINS` is stated in USD with the venue's code kept as `source_currency`, so the existing valuer and flow price index take par and no price is read. Docstring updated.
- Tests: new `tests/test_okx_transfer_flows_switched.py` (tracer in both modes, S2, S3, S3b, S4, S5 both legs, D8, S6 x3); D5 added to `tests/test_okx_transfer_flows_derive.py`; classifier arm re-pointed and a stable-value arm added in `tests/test_okx_transfer_flows.py`; the closed token set in `tests/test_derive_broker_dailies_dualmode.py`.
- `tests/test_job_worker.py` is byte-identical to the start commit: no OKX terminus arm needed re-pointing (see the census), because option A rides over the helper those fixtures pin.

## OKX v5 docs read (quoted verbatim)

Fetched 2026-12-06 from the OKX v5 documentation page with `curl` (5.4 MB) into its own directory, converted to text by a stdlib script run under `python3 -I`, and searched. The text matches what plan 264-03 recorded.

- Get bills details (last 7 days), `balChg`: "Signed change in account balance for this event, in the currency specified by the ccy field. Positive: balance increased (e.g., received funding fee rebate, closed profitable trade). Negative: balance decreased (e.g., paid trading fee, settled a loss)."
- Get bills details (last 3 months), `balChg`: "Change in balance amount at the account level"; `posBalChg`: "Change in balance amount at the position level"; `bal`: "Balance at the account level".
- Get bill types: type "1" typeDesc "Transfer", subType "11" "Transfer in", subType "12" "Transfer out".
- Withdrawal: "Only supported withdrawal of assets from funding account. Common sub-account does not support withdrawal."

Semantics used (nothing new beyond plan 264-03's replace rule): the transfer bills are the only way the trading account's capital changes between wallets; the 7-day endpoint's `balChg` is documented in the currency of `ccy`, the archive's is established only through plan 264-03's recorded finding `ARCHIVE_BALCHG_IS_CCY_AMOUNT` (True), and that is exactly the switch the amount-basis check reads.

## The chosen transfer day of the switched fixture

Today minus 5 (`TRANSFER_BACK = 5` in `tests/test_okx_transfer_flows_switched.py`): after S (day -14), inside the 7-day endpoint's span (documented basis whatever the archive finding is), and outside the fixture's mixed days (they end at S). The archive-served arms use day -10 (S5) and day -16 (S3b).

## RED evidence (verbatim)

PROOF-01 shape throughout: back up the working file, overwrite or edit it, run, restore with `cp` from the byte backup, `cmp` silent, rerun GREEN.

### Task 1: the tracer on the start commit (`red-start-task1.txt`)

```
E       AssertionError: DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='derive_broker_dailies: flows read incomplete (okx_transfer_non_usd)', error_kind='permanent', trade_count=None)
tests/test_okx_transfer_flows_switched.py:146: AssertionError
E       AssertionError: DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='derive_broker_dailies: flows read incomplete (okx_transfer_non_usd)', error_kind='permanent', trade_count=None)
tests/test_okx_transfer_flows_switched.py:146: AssertionError
FAILED tests/test_okx_transfer_flows_switched.py::TestASwitchCoinTransferIsBooked::test_a_switch_coin_transfer_is_valued_at_its_days_close_and_shifts_the_earlier_base[key]
FAILED tests/test_okx_transfer_flows_switched.py::TestASwitchCoinTransferIsBooked::test_a_switch_coin_transfer_is_valued_at_its_days_close_and_shifts_the_earlier_base[strategy]
2 failed, 10 deselected in 9.90s
```

The tracer fails by `AssertionError` with `okx_transfer_non_usd` named, in both modes, so it tests the defect and not a harness error. After the fix: 2 passed.

### Task 2: the edge and band arms against the start commit's `services/job_worker.py` (`red-start-task2.txt`)

`services/job_worker.py` backed up, overwritten with its start-commit version, the two modules run, restored with `cp`; `cmp` silent. Ten of the eleven failures are the same assertion (the coin or stable-value transfer refuses `okx_transfer_non_usd` where DONE, or the new token, or the realized path's token, was expected); the eleventh is D5.

```
E       AssertionError: DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='derive_broker_dailies: flows read incomplete (okx_transfer_non_usd)', error_kind='permanent', trade_count=None)   [x10]
E           AssertionError: 2026-09-05 (today-92) was not written: ['2026-09-07', '2026-09-08', '2026-09-09']
PASSED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s2_a_transfer_in_another_coin_still_refuses_non_usd
PASSED tests/test_okx_transfer_flows_switched.py::TestEdges::test_d8_a_stable_transfer_on_a_switched_account_reaches_the_builder
FAILED tests/test_okx_transfer_flows_switched.py::TestASwitchCoinTransferIsBooked::test_a_switch_coin_transfer_is_valued_at_its_days_close_and_shifts_the_earlier_base[key]
FAILED tests/test_okx_transfer_flows_switched.py::TestASwitchCoinTransferIsBooked::test_a_switch_coin_transfer_is_valued_at_its_days_close_and_shifts_the_earlier_base[strategy]
FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s3_a_transfer_after_the_switch_on_a_day_without_a_close_refuses_as_the_builder_does
FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s3b_a_transfer_on_or_before_the_switch_on_a_day_without_a_close_refuses_as_the_splitter_does
FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s4_a_coin_transfer_dated_today_leaves_the_anchor_and_books_no_day
FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s5_an_archive_served_coin_transfer_is_valued_only_on_an_established_basis[unestablished]
FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s5_an_archive_served_coin_transfer_is_valued_only_on_an_established_basis[established]
FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s6_a_stable_value_coin_transfer_is_a_stable_flow_valued_at_par[USDE]
FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s6_a_stable_value_coin_transfer_is_a_stable_flow_valued_at_par[PYUSD]
FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s6_a_stable_value_coin_transfer_is_a_stable_flow_valued_at_par[USDB]
FAILED tests/test_okx_transfer_flows_derive.py::TestOkxFlowCoverageStartsAtTheBillsReach::test_d5_a_transfer_near_the_ninety_day_floor_keeps_the_days_between_the_reach_and_the_floor
11 failed, 12 passed in 6.81s
```

As predicted by the plan: S3, S3b, S4, both S5 legs, D5 RED, S2 and D8 GREEN at the start commit; the stable-value arm S6 (the orchestrator's addition) is RED too. D5 is RED for the stated reason: today-92 and today-91 are NaN'd by the 90-day terminus and not written.

### D8 against the pre-264 derive (`red-pre264-d8.txt`)

`services/exchange.py` and `services/job_worker.py` both backed up, overwritten with their versions at plan 264-03's start commit (`c3ef605362c2ed0d734ee47a9ab643bc3b787317`), D8 run alone, both restored with `cp`; each `cmp` silent.

```
E       AssertionError: []
E       assert [] == [-1000.0]
E         
E         Right contains one more item: -1000.0
E         Use -v to get more diff
FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_d8_a_stable_transfer_on_a_switched_account_reaches_the_builder
1 failed, 11 deselected in 5.78s
```

## PROOF-01 neuters N8-N15

Each neuter alone, from a byte backup of the committed file at the code head, over the arms `tests/test_okx_transfer_flows_switched.py`, `tests/test_okx_transfer_flows_derive.py`, `tests/test_okx_transfer_flows.py`, `tests/test_job_worker.py` and `tests/test_derive_broker_dailies_dualmode.py` (333 pass, 1 skipped GREEN, the skip being the existing one in those files). Restore is `cp <backup> <file>`; `cmp <backup> <file>` printed nothing and exited 0 every time (the driver shows `cmp restore: rc=0`); then GREEN.

### N8: option A reverted (OKX back on the 90-day floor terminus)
Edit (`services/job_worker.py`): `if venue == "okx" and _flow_coverage_start_day is not None:` becomes `if False:`. Expected RED: D5.
```
cmp restore: rc=0 out=''
RED   FAILED tests/test_okx_transfer_flows_derive.py::TestOkxFlowCoverageStartsAtTheBillsReach::test_d5_a_transfer_near_the_ninety_day_floor_keeps_the_days_between_the_reach_and_the_floor
RED   1 failed, 332 passed, 1 skipped, 74 warnings in 14.75s
GREEN 333 passed, 1 skipped, 74 warnings in 15.64s
```

### N8b (added): the OKX terminus disabled (no segmentation), to prove the terminus arms still bite
Edit: the reach assigned in place of the terminus becomes `None`. Expected RED: the guard-evidence arms.
```
cmp restore: rc=0 out=''
RED   FAILED tests/test_job_worker.py::TestDeriveBrokerDailies::test_pre_terminus_nav_guard_evidence_segments
RED   FAILED tests/test_job_worker.py::TestDeriveBrokerDailies::test_fully_segmented_series_short_circuits_on_nonnan_count
RED   2 failed, 331 passed, 1 skipped, 74 warnings in 14.89s
GREEN 333 passed, 1 skipped, 74 warnings in 11.96s
```
(D5 stays GREEN here by design: it asserts the days are kept.)

### N9: the held switch-coin rows dropped without valuation
Edit: `_okx_switch_coin_rows = [dict(_r) for _r in _okx_transfer_rows.coin_rows]` becomes `_okx_switch_coin_rows = []`. Expected RED: the tracer (both modes), S4, the established leg of S5. Actual: also S3, S3b and the unestablished leg of S5, which can only refuse if a row is held (consequence, not a surprise).
```
cmp restore: rc=0 out=''
RED   FAILED ...::TestASwitchCoinTransferIsBooked::test_a_switch_coin_transfer_is_valued_at_its_days_close_and_shifts_the_earlier_base[key]
RED   FAILED ...::TestASwitchCoinTransferIsBooked::test_a_switch_coin_transfer_is_valued_at_its_days_close_and_shifts_the_earlier_base[strategy]
RED   FAILED ...::TestEdges::test_s3_a_transfer_after_the_switch_on_a_day_without_a_close_refuses_as_the_builder_does
RED   FAILED ...::TestEdges::test_s3b_a_transfer_on_or_before_the_switch_on_a_day_without_a_close_refuses_as_the_splitter_does
RED   FAILED ...::TestEdges::test_s4_a_coin_transfer_dated_today_leaves_the_anchor_and_books_no_day
RED   FAILED ...::TestEdges::test_s5_an_archive_served_coin_transfer_is_valued_only_on_an_established_basis[unestablished]
RED   FAILED ...::TestEdges::test_s5_an_archive_served_coin_transfer_is_valued_only_on_an_established_basis[established]
RED   7 failed, 326 passed, 1 skipped, 74 warnings in 14.64s
GREEN 333 passed, 1 skipped, 74 warnings in 9.85s
```
(`...` is `tests/test_okx_transfer_flows_switched.py` here and below.)

### N10: a held row valued at the previous day's close
Edit: `_held_close = closes_by_day.get(_held_day)` becomes the close of `_held_day` minus one day. Expected RED: the tracer (key mode, the flow amount), the established leg of S5. Actual: also the tracer's strategy leg (its earlier-base oracle moves) and S3b (day -17's close exists, so the unpriced day -16 is silently priced instead of refusing).
```
cmp restore: rc=0 out=''
RED   FAILED ...::TestASwitchCoinTransferIsBooked::test_a_switch_coin_transfer_is_valued_at_its_days_close_and_shifts_the_earlier_base[key]
RED   FAILED ...::TestASwitchCoinTransferIsBooked::test_a_switch_coin_transfer_is_valued_at_its_days_close_and_shifts_the_earlier_base[strategy]
RED   FAILED ...::TestEdges::test_s3b_a_transfer_on_or_before_the_switch_on_a_day_without_a_close_refuses_as_the_splitter_does
RED   FAILED ...::TestEdges::test_s5_an_archive_served_coin_transfer_is_valued_only_on_an_established_basis[established]
RED   4 failed, 329 passed, 1 skipped, 74 warnings in 10.17s
GREEN 333 passed, 1 skipped, 74 warnings in 9.25s
```

### N11: the switch-coin check removed (every coin row held)
Edit: `!= str(_unit_switch_read.switch.coin).upper()` becomes `!= str(_coin_row["currency"]).upper()` (never true). Expected RED: S2.
```
cmp restore: rc=0 out=''
RED   FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s2_a_transfer_in_another_coin_still_refuses_non_usd
RED   1 failed, 332 passed, 1 skipped, 74 warnings in 18.74s
GREEN 333 passed, 1 skipped, 74 warnings in 14.27s
```
Honest note: my first N11 edit was inverted (it made every row refuse, so seven other arms went RED and S2 did not). It was discarded and redone as above; the output shown is the corrected run.

### N12: a row dated after the latest completed day booked on its day instead of leaving the anchor
Edit: the after-close split compares against `"9999-12-31"` instead of `latest_close_day`. Expected RED: S4.
```
cmp restore: rc=0 out=''
RED   FAILED tests/test_okx_transfer_flows_switched.py::TestEdges::test_s4_a_coin_transfer_dated_today_leaves_the_anchor_and_books_no_day
RED   1 failed, 332 passed, 1 skipped, 74 warnings in 17.39s
GREEN 333 passed, 1 skipped, 74 warnings in 14.44s
```

### N13: a missing close skipped instead of refusing
Edit: the `return ("switch_day_unpriced" if ... else "coin_segment_unpriced")` becomes `continue`. Expected RED: S3, S3b.
```
cmp restore: rc=0 out=''
RED   FAILED ...::TestEdges::test_s3_a_transfer_after_the_switch_on_a_day_without_a_close_refuses_as_the_builder_does
RED   FAILED ...::TestEdges::test_s3b_a_transfer_on_or_before_the_switch_on_a_day_without_a_close_refuses_as_the_splitter_does
RED   2 failed, 331 passed, 1 skipped, 74 warnings in 15.92s
GREEN 333 passed, 1 skipped, 74 warnings in 14.39s
```

### N14: the amount-basis refusal removed (every held row valued)
Edit: `if any(_r.get("amount_established") is not True for _r in _held_rows):` becomes `if False:`. Expected RED: the unestablished leg of S5.
```
cmp restore: rc=0 out=''
RED   FAILED ...::TestEdges::test_s5_an_archive_served_coin_transfer_is_valued_only_on_an_established_basis[unestablished]
RED   1 failed, 332 passed, 1 skipped, 74 warnings in 9.21s
GREEN 333 passed, 1 skipped, 74 warnings in 14.51s
```

### N15 (added, the stable-set arm): a stable-value code classified as a coin row again
Edit (`services/okx_transfer_flows.py`): `if is_stable_value(currency):` becomes `if currency in STABLECOINS:`. Expected RED: S6 (three codes) and the classifier arm.
```
cmp restore: rc=0 out=''
RED   FAILED ...::TestEdges::test_s6_a_stable_value_coin_transfer_is_a_stable_flow_valued_at_par[USDE]
RED   FAILED ...::TestEdges::test_s6_a_stable_value_coin_transfer_is_a_stable_flow_valued_at_par[PYUSD]
RED   FAILED ...::TestEdges::test_s6_a_stable_value_coin_transfer_is_a_stable_flow_valued_at_par[USDB]
RED   FAILED tests/test_okx_transfer_flows.py::TestClassifierDirectionAndMagnitude::test_a_stable_value_code_is_a_stable_row_valued_at_par[USDE]
RED   FAILED tests/test_okx_transfer_flows.py::TestClassifierDirectionAndMagnitude::test_a_stable_value_code_is_a_stable_row_valued_at_par[PYUSD]
RED   FAILED tests/test_okx_transfer_flows.py::TestClassifierDirectionAndMagnitude::test_a_stable_value_code_is_a_stable_row_valued_at_par[USDB]
RED   FAILED tests/test_okx_transfer_flows.py::TestClassifierDirectionAndMagnitude::test_a_stable_value_code_is_a_stable_row_valued_at_par[usde]
RED   7 failed, 326 passed, 1 skipped, 74 warnings in 15.41s
GREEN 333 passed, 1 skipped, 74 warnings in 13.77s
```

## Terminus census (W1) and fates

The census (`census_terminus.py`, an AST pattern census, not a grep) ran over the 61 files that name `run_derive_broker_dailies_job` or `run_switched_derive` and printed 1878 test rows. A row is `okx=1` when the string constant "okx" appears in the function, its decorators or its class's decorators, or it calls `run_switched_derive` or `run_transfer_derive` (OKX-only harnesses); `terminus=1` when the body names `flow_coverage_incomplete`, `flow_retention_floor`, `flow_coverage_terminus_day` or anything containing "terminus". The `okx=1 terminus=1` rows (`census-okx-terminus.txt`), each with its fate (`census-fates.txt`):

```
test_derive_broker_dailies_dualmode.py::TestCcxtFullHistoryVerdictHelper::test_the_day_is_keyed_in_utc_like_the_combine okx=1 terminus=1
  not-vacuous: its subject is _ccxt_full_history_verdict, which stays on the 90-day floor by the plan; passes unchanged
test_derive_broker_dailies_dualmode.py::TestCcxtFullHistoryVerdictThroughTheDerive::test_okx_pnl_history_older_than_the_floor_is_not_full_history okx=1 terminus=1
  not-vacuous: same subject (the D-11 verdict stays on the 90-day floor); not an arm of the DQ-02 terminus
test_job_worker.py::TestDeriveBrokerDailies::test_flowless_account_keeps_full_history okx=1 terminus=1
  not-vacuous: a flow-less OKX account has no evidence at either floor, so neither terminus fires; pins the evidence gate
test_job_worker.py::TestDeriveBrokerDailies::test_fully_segmented_series_short_circuits_on_nonnan_count okx=1 terminus=1
  not-vacuous: its realized days are older than the 93-day reach, so the terminus still fires at the reach; N8b turns it RED
test_job_worker.py::TestDeriveBrokerDailies::test_pre_terminus_nav_guard_evidence_segments okx=1 terminus=1
  not-vacuous: segmented days (120 and 100 days old) are older than the reach, the retained day (80) is newer; N8b turns it RED
test_okx_transfer_flows_derive.py::TestOkxFlowCoverageStartsAtTheBillsReach::test_d5_a_transfer_near_the_ninety_day_floor_keeps_the_days_between_the_reach_and_the_floor okx=1 terminus=1
  new arm of this plan; N8 turns it RED
test_stitch_composite_job.py::test_ccxt_member_okx_history_older_than_the_floor_keeps_todays_day_zero okx=1 terminus=1
  not-vacuous: the composite member path and its own DQ-02 copy are untouched by this plan
```

The fate gate: `comm -23` of the row ids against the fate ids, `grep -a -c .`, prints `0`.

The three `test_job_worker.py` OKX terminus arms do not distinguish 90 from 93 days (their days sit well on either side of both), so none needed a re-point and none went vacuous; the exact boundary is pinned by D5 (RED under N8) and the terminus itself by N8b.

## Whole-file AST diff and allow-lists

`ast_diff.py` (plan 264-06's) against the start copy of each changed existing test file. `tests/test_job_worker.py` is byte-identical in effect: `reported=0`, empty allow-list, `_flow_harness` not in any allow-list.

```
== test_job_worker
reported=0 not_allow_listed=0
exit=0
== test_okx_transfer_flows
ADDED TestClassifierDirectionAndMagnitude.test_a_stable_value_code_is_a_stable_row_valued_at_par
  asserts 0->4
CHANGED TestClassifierDirectionAndMagnitude.test_usdc_is_stable_and_a_code_outside_the_stable_set_is_a_coin
  asserts 2->2
  literals -[] +[]
reported=2 not_allow_listed=0
exit=0
== test_derive_broker_dailies_dualmode
CHANGED TestReadIncompleteMarkerHelpers.test_the_token_set_is_exactly_the_shipped_closed_set
  asserts 2->2
  literals -[] +[]
reported=1 not_allow_listed=0
exit=0
== test_okx_transfer_flows_derive
ADDED TestOkxFlowCoverageStartsAtTheBillsReach.test_d5_a_transfer_near_the_ninety_day_floor_keeps_the_days_between_the_reach_and_the_floor
  asserts 0->6
CHANGED <module>
reported=2 not_allow_listed=0
exit=0
```

Allow-lists, one reason per name:
- `tests/test_okx_transfer_flows.py`: `test_usdc_is_stable_and_a_code_outside_the_stable_set_is_a_coin` (superseded by CONTEXT "Stable set for transfers": USDE leaves its coin list, the loop now names BTC and ETH, assertion count 2 to 2); `test_a_stable_value_code_is_a_stable_row_valued_at_par` (new).
- `tests/test_derive_broker_dailies_dualmode.py`: `test_the_token_set_is_exactly_the_shipped_closed_set` (the closed set gains the new token; assertions 2 to 2, no literal removed).
- `tests/test_okx_transfer_flows_derive.py`: `<module>` (the new class shell) and D5 (new).

## Every superseded arm, by name

| Arm | Why | Fate |
|---|---|---|
| `tests/test_okx_transfer_flows.py::TestClassifierDirectionAndMagnitude::test_usdc_is_stable_and_a_code_outside_the_stable_set_is_a_coin` | pinned USDE as a coin row; CONTEXT "Stable set for transfers" reverses that | re-pointed in its body (coin codes BTC and ETH; the stable-value codes have their own arm) |
| `tests/test_derive_broker_dailies_dualmode.py::TestReadIncompleteMarkerHelpers::test_the_token_set_is_exactly_the_shipped_closed_set` | pins the exact closed token set; this plan adds a member | re-pointed (one member added) |

Both files are outside the plan's `files_modified`; the first is plan 264-03's own module and the second was already re-pointed once by plan 264-06. Both edits follow from the orchestrator's stable-set decision and from the plan's own new token, so they are recorded as deviations below, not hidden.

## Full suite, mypy and the wave set

- Baseline at the start commit (`pytest-head.txt`): `18 failed, 18439 passed, 104 skipped, 2 xfailed, 889 warnings in 629.46s (0:10:29)`. The 18 ids are exactly plan 264-03's recorded list (the borrowed venv's quantstats 0.0.81 against the repo's 0.0.86 pin; `tests/test_metrics.py` x17 and `tests/test_qstats_gate.py` x1).
- First after-run, at the third code commit: `36 failed`: the 18 baseline plus 18 new, all in files this plan does not own. Cause: eighteen derive arms in `tests/test_allocator_equity_realized_basis.py`, `test_allocator_equity_writer_basis.py`, `test_nav_marks_compose_roundtrip.py`, `test_tiny_base_derive_flags.py`, `test_tiny_base_reconcile.py` and `test_tiny_base_roundtrip.py` pin `services.nav_twr.flow_coverage_terminus_day` to `None` (their fixtures sit in March 2026, outside the wall-clock window), and the first form of option A computed the OKX terminus around that helper, so the pin no longer neutered it. Fixed in `d4efd78b5` by applying option A over the helper's answer (still the plan's behavior); none of those files was edited.
- Final after-run (`pytest-final-full.txt`, head `18bf83797`): `19 failed, 18455 passed, 104 skipped, 2 xfailed, 889 warnings in 567.60s (0:09:27)`. Eighteen are the baseline ids, unchanged. The nineteenth is `tests/test_job07_reaper_off_worker_loop.py::TestReaperOffWorkerLoopBehavior::test_healthz_503_when_tick_stale`, a worker-healthz tick-staleness timing arm that passed in both the baseline and the first after-run and passes alone (`7 passed in 11.31s` for its file): load-sensitive, unrelated to this plan (no file of its imports changed). Reported, not fixed.
- mypy strict, the CI invocation, from `analytics-service/`: head `Success: no issues found in 151 source files`; after `Success: no issues found in 151 source files`.
- The plan's derive-census-set command (every file naming the derive or the switched harness, plus `tests/test_okx_transfer_flows.py` and `tests/test_okxtrades_walk.py`): `2592 passed, 1 skipped, 326 warnings in 73.08s (0:01:13)`. The one skip is pre-existing.
- Interpreter: the main checkout's analytics venv, confirmed to import `services` from THIS checkout.

## Diff gates (printed values)

- `git diff --quiet <start> HEAD -- services/exchange.py unit_switch.py unit_switch_series.py nav_twr.py okx_archive_job.py`: exit 0.
- `git diff --quiet <start> HEAD -- services/okx_transfer_flows.py`: exit 1, deliberately (see Deviations 1). The plan's single byte-identity gate listed that file; it is narrowed here to the five modules above.
- `tests/conftest.py`, `tests/_okx_bills.py`, `tests/fixtures/okx_unit_switch_derive_harness.py`: exit 0 (byte-identical); `tests/test_job_worker.py`: not in `git diff --name-only`.
- `git diff --name-only <start> HEAD` before this SUMMARY: `services/job_worker.py`, `services/okx_transfer_flows.py`, `tests/test_derive_broker_dailies_dualmode.py`, `tests/test_okx_transfer_flows.py`, `tests/test_okx_transfer_flows_derive.py`, `tests/test_okx_transfer_flows_switched.py`. `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json`: 0. `.planning` edit outside this phase directory: 0.
- Acceptance counts at the code head: `_unit_switch_read.switch.coin` 1 (HEAD 0); `"okx_transfer_coin_amount_unestablished"` 4; `_okx_bills_reach_day(_now_utc)` 4 (HEAD 3); test functions in the switched module 8.

## Deviations from Plan

### Auto-fixed Issues

**1. [Orchestrator decision folded in] `services/okx_transfer_flows.py` edited**
- **Trigger:** the brief's CONTEXT "Stable set for transfers" decision (2026-12-06): the transfer classifier must use the realized read's `is_stable_value` set at par, with a driven arm.
- **Conflict:** the plan lists `okx_transfer_flows.py` as read-only and byte-identical. The brief's newer decision takes precedence; the gate is narrowed to the other five modules.
- **Fix:** `is_stable_value` replaces the `STABLECOINS` test. A code in the realized read's set but outside `STABLECOINS` is stated in USD with `source_currency` kept, because the valuer (`ccxt_rows_to_dated_flows`) and `_resolve_ccxt_flow_price_index` key on `STABLECOINS` alone and `ccxt_flows.py` also serves Bybit and Binance, so par is supplied in the OKX classifier. No price is read.
- **Files modified:** `analytics-service/services/okx_transfer_flows.py`, `analytics-service/tests/test_okx_transfer_flows.py`.
- **Commit:** `221e62f58`.

**2. [Rule 3 - Blocking] Two test files outside `files_modified` edited**
- **Found during:** the full suite diff (Task 3 step 1).
- **Issue:** `test_usdc_is_stable_and_a_code_outside_the_stable_set_is_a_coin` pins USDE as a coin row (superseded by deviation 1); `test_the_token_set_is_exactly_the_shipped_closed_set` pins the closed token set that the plan itself extends.
- **Fix:** test bodies re-pointed, assertion counts and literals unchanged (AST diff above). For the first, the classifier arm was edited together with the stable-set commit.
- **Files modified:** `analytics-service/tests/test_okx_transfer_flows.py`, `analytics-service/tests/test_derive_broker_dailies_dualmode.py`.
- **Commits:** `221e62f58`, `18bf83797`.

**3. [Rule 1 - Bug] The first form of option A bypassed `flow_coverage_terminus_day`**
- **Found during:** the first full after-run (18 new failures outside this plan's files).
- **Issue:** computing the OKX terminus around the helper defeated eighteen arms' `patch("services.nav_twr.flow_coverage_terminus_day", ... None)`, which stands in for "outside the wall-clock window" on March 2026 fixtures.
- **Fix:** keep calling the helper; for OKX, when it returns a terminus, replace it with the reach (and none when the first return day is on or after the reach). Equivalent behavior for real data (the helper returns a terminus exactly when the first return day is before the 90-day floor, and the reach is older than the floor), and the pins still neuter it.
- **Files modified:** `analytics-service/services/job_worker.py`.
- **Commit:** `d4efd78b5`.

**4. [Test shape] The transfer-day return is not asserted to differ between the two tracer runs**
- The fixture has no P&L on day -5, so the flow-neutral return on that day is 0 in both runs; asserting a difference there is false on correct code. The stored flow (key mode) and the earlier-day equality carry the oracle instead.

### Judgement calls to confirm

- **Stable-value coin transfers are stated in USD.** USDE, PYUSD and USDB are valued at par (as a realized bill in the same currency already is), but there is no price source for them and none was added. If a depeg of one of these three ever matters for flows, this is the one place to give them a price.
- **N-numbering.** N8b and N15 were added beyond the plan's N8-N14 (the first proves the terminus arms still bite, the second the stable-set rule).
- **State updates skipped by the brief's rules.** The executor's standard `roadmap.update-plan-progress`, `state.*` handlers, `requirements.mark-complete` and `windows append` write outside this phase directory; the brief forbids `.planning` edits outside it, so the orchestrator owns them. No stubs or skipped tests were left behind, so no ledger entry is owed.

## Known limits

- **Plan 264-07 owns the post-deploy read.** The first nightly after deploy is the measurement of `key_inputs.flows` and the derive outcomes (including how often `okx_transfer_coin_amount_unestablished` and `okx_transfer_non_usd` fire and the typed pass's cost against `DAILY_PNL_READ_DEADLINE_S`); it belongs to the orchestrator's ship and deploy step, not this plan.
- A coin transfer dated after the latest completed day is left to the next derive and removed from the anchor at the live coin price (the same known limit SF-02 records for a deposit dated today): for one night the day's flow is in `key_inputs.flows` but not in the series.
- A transfer in the switch coin with an unestablished archive basis refuses the whole derive (permanent) rather than being dropped; with `ARCHIVE_BALCHG_IS_CCY_AMOUNT` True this cannot fire for archive rows today.
- The composite member path's DQ-02 copy and the archive rebuild's live window are unchanged (plan 264-03 L3, L4).
- Deferred items stay out: no booking of the 07-03 transfer, no S2 work, no BTC-stretch work.

## Threat Flags

None: no new endpoint, auth path, file access or schema surface. The transfer bills are read by the walk plan 264-03 added; this plan values rows it already accepted and adds one closed refusal token.

## Self-Check

## Self-Check: PASSED

Created and modified files exist; commits `50146bc4c`, `06fff5f3c`, `221e62f58`, `d4efd78b5` and `18bf83797` are ancestors of the branch head; mypy strict, the derive census set and the baseline comparison are recorded above; the SUMMARY hygiene greps (full UUID, home/private path) each print 0, and `scripts/check-planning-hygiene.ts` (run with the main checkout's `tsx`, this checkout has no `node_modules`) exits OK on 13249 tracked files after this SUMMARY's commit.
