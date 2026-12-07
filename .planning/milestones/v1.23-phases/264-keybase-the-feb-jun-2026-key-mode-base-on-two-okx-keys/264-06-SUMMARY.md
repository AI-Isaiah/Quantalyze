---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
plan: 06
subsystem: analytics-service tests
tags: [okx, derive, transfers, flows, tests, proof-01, d-02]
requires:
  - 264-03
provides:
  - the arms plan 264-03's replace rule superseded, re-pointed to type-1 transfer bills, Bybit or Binance, by subject
  - a census of every OKX arm that feeds deposit or withdrawal history, with a fate per row
  - PROOF-01 (byte backup, RED, cp restore, silent cmp, GREEN) for the seven guards N1-N7 of plan 264-03
affects:
  - 264-05 (the coin-day arm needed nothing from it; the DQ-02 OKX band arm moved to Bybit and is its to re-open on OKX)
key-files:
  created: []
  modified:
    - analytics-service/tests/test_job_worker.py
    - analytics-service/tests/test_derive_broker_dailies_dualmode.py
    - analytics-service/tests/test_okx_unit_switch_derive.py
    - analytics-service/tests/test_okx_unit_switch_edges.py
    - analytics-service/tests/test_okx_unit_switch_key_mode.py
decisions:
  - "A re-pointed OKX arm feeds a type-1 subType 11 USDT bill at the same instant and amount; where the harness mocks the walk the bill is fed by patching the drain, where the harness runs the real walk it is fed through bills=."
  - "The DQ-02 segmentation, LOW-2 flow lower bound and WR-04 transient arms keep their subjects on Bybit and Binance, the venues that still read a flow floor or the on-chain history."
metrics:
  duration: one session
  completed: 2026-12-06
status: complete
actuals:
  tokens: 6118
  tasks: 2
  commits: 1
plan_head_before: 2b3c58469d8512cfea6d5377a492a69c817aab1c
plan_head_after: a61f21140b0b87e2572a2431445f1e3bd792aa76
---

# Phase 264 Plan 06: the arms the replace rule superseded, and every guard of plan 264-03 seen RED Summary

Nine OKX census rows that fed deposit or withdrawal history (plus four hand-off arms that fed none) now pin the type-1 transfer bills, or Bybit and Binance by subject; the tenth row, the composite member path, is untouched. No service or shared harness line moved, and each of plan 264-03's seven guards was seen RED under its own neuter and restored byte-identical and GREEN.

## Start commit and commits

Start commit (the base of every diff below): `2b3c58469d8512cfea6d5377a492a69c817aab1c`, branch `phase-264-keybase` at the merge of plan 264-03's work. Work is on `phase-264-keybase-p06`.

| Commit | What |
|---|---|
| `a61f21140` | `test(264-06)`: the five test files, allow-listed bodies and module-private helpers only |

`commits:` is measured from the plan-head ledger file (`git rev-list --count` from the start commit to the code head is 1). This SUMMARY is a second, docs-only commit. No service, shared helper or fixture line changed: `git diff --quiet <start> HEAD -- analytics-service/services/ analytics-service/tests/conftest.py analytics-service/tests/_okx_bills.py analytics-service/tests/fixtures/ analytics-service/tests/test_okx_reach_guard.py analytics-service/tests/test_nav_marks_derive_apply.py` exits 0, and `git diff --name-only <start> HEAD` before this SUMMARY names exactly the five files above.

## Census (W1)

`census.py` (a pattern census over an AST, not a grep) ran over the 60 files of the derive census set at this head (59 at planning plus plan 264-03's `test_okx_transfer_flows_derive.py`; `tests/test_stitch_composite_job.py` is one of the 60) and printed 1868 test rows. A row is `okx=1 history=1` when the string constant "okx" appears in the function, its decorators or its class's decorators, and a call in the body passes a `deposits` or `withdrawals` keyword that is not an empty list, tuple or None.

Refinement, named as a deviation: `run_switched_derive` is an OKX-only harness whose venue is implicit, so the plain pattern missed the four switched-harness arms (their files have no "okx" literal). The census treats a call to `run_switched_derive` as `okx=1`. With it the extraction is the ten rows below. A second, broader pass (`census_broad.py`, any identifier containing deposit or withdraw beside "okx") found 35 rows; every one outside these ten feeds an empty list. The one other site that feeds OKX `flows=` without the derive's flow seam, `tests/test_tiny_base_derive_flags.py`, patches `ccxt_rows_to_dated_flows` and hands the valuer's output straight in, after the seam: nothing to re-point.

### census-okx-history.txt, each row with its fate (`census-fates.txt`)

```
test_derive_broker_dailies_dualmode.py::TestCcxtFullHistoryVerdictThroughTheDerive::test_okx_pnl_history_older_than_the_floor_is_not_full_history okx=1 history=1
  re-pointed: the 1000 USDT deposit-history row became a subType 11 USDT transfer bill 30 days ago, fed through the drain patch
test_derive_broker_dailies_dualmode.py::TestCcxtFullHistoryVerdictThroughTheDerive::test_okx_history_inside_the_floor_with_a_day_zero_deposit_is_inception okx=1 history=1
  re-pointed: the day-zero 5000 USDT deposit-history row became a subType 11 USDT transfer bill 30 days ago
test_derive_broker_dailies_dualmode.py::TestBybitUnifiedTransfersAreFlows::test_other_venues_keep_the_on_chain_reads_and_never_read_unified okx=1 history=1
  re-pointed: parametrized arm; the binance leg is unchanged, the okx leg moved to test_okx_reads_the_transfer_bills_never_the_on_chain_history_or_unified
test_job_worker.py::TestDeriveBrokerDailies::test_okx_keeps_structurally_external_withdrawal okx=1 history=1
  retired: premise (an OKX history row is a flow) is what the replace rule retires; rewritten in place as test_okx_books_neither_deposit_nor_withdrawal_history_transfer_bills_replace_them (not-vacuous: asserts the history is not booked and not read)
test_job_worker.py::TestDeriveBrokerDailies::test_retention_gap_segments_and_flags_complete_with_warnings okx=1 history=1
  re-pointed: DQ-02 segmentation subject kept on Bybit (365d floor), same offsets around the floor
test_okx_unit_switch_derive.py::TestRowsDatedAfterTheLatestCompletedDay::test_a_deposit_dated_today_is_left_to_the_next_derive_and_taken_out_of_the_anchor okx=1 history=1
  re-pointed: the 5000 USDT deposit-history row became a subType 11 USDT transfer bill at 00:05 UTC today (capped two minutes ago)
test_okx_unit_switch_edges.py::TestADepositBeforeTheFirstMarksReadIsCountedInIt::test_deposit_before_first_mark_leaves_the_early_days_true okx=1 history=1
  re-pointed: the day -14 03:00 deposit became a subType 11 USDT transfer bill at the same instant
test_okx_unit_switch_edges.py::TestADepositBeforeTheFirstMarksReadIsCountedInIt::test_deposit_before_first_mark_after_the_read_stays_on_its_own_day okx=1 history=1
  re-pointed: the day -14 12:00 deposit became a subType 11 USDT transfer bill at the same instant (passed with no flow reaching the derive; it pins the bill's instant, see the N1 finding)
test_okx_unit_switch_key_mode.py::TestTracerFounderShapedKeyDerive::test_flows_on_coin_days_are_the_native_flow_times_that_days_own_close okx=1 history=1
  re-pointed: the day -5 12:00 5000 USDT deposit became a subType 11 USDT transfer bill at the same instant; GREEN without plan 264-05 (a USDT movement is a stable row, not a coin row)
test_stitch_composite_job.py::test_ccxt_member_okx_history_older_than_the_floor_keeps_todays_day_zero okx=1 history=1
  not-vacuous: the composite member path (_reconstruct_ccxt_member) is untouched by the replace rule and still reads fetch_ccxt_transfers (264-03 SUMMARY L4)
```

Supplementary fates (not in the extraction; the three plan 264-03 arms that feed history to prove it is not booked, `okx=0` because `run_transfer_derive` is also an implicit-OKX harness the script does not recognise): `test_okx_transfer_flows_derive.py::...::test_d1_...`, `...::test_d2_...`, `...::test_d3_...` are `not-vacuous`.

The `comm` gate: `comm -23 c1.txt c2.txt | grep -a -c .` printed `0`; with one fate line deleted it printed `1`.

Census after the edits (`census-after.txt`), rows still `okx=1 history=1`: the replace pin `test_okx_books_neither_deposit_nor_withdrawal_history_transfer_bills_replace_them` and the new `test_okx_reads_the_transfer_bills_never_the_on_chain_history_or_unified` (both feed a history row on purpose, to assert it is neither read nor booked), and the stitch composite row. Nothing else feeds OKX history.

## Every superseded arm, by name, with its fate

The 13 hand-off ids of 264-03's SUMMARY, plus the one arm that passed vacuously:

| Id (264-03 hand-off) | Fate |
|---|---|
| `test_other_venues_keep_the_on_chain_reads_and_never_read_unified[okx]` | the `[okx]` id is retired from the parametrize list (the binance id stays and is unchanged); the OKX leg is the new `test_okx_reads_the_transfer_bills_never_the_on_chain_history_or_unified`: a transfer bill of 1000 on day -8 is the one flow, a history row of 777 on day -9 is not booked, neither the on-chain reader nor the Unified reader is awaited |
| `test_okx_history_inside_the_floor_with_a_day_zero_deposit_is_inception` | re-pointed (bill) |
| `test_okx_pnl_history_older_than_the_floor_is_not_full_history` | re-pointed (bill) |
| `test_the_token_set_is_exactly_the_shipped_closed_set` | the set gains `okx_transfer_bill_unreadable` and `okx_transfer_non_usd` |
| `test_the_derive_asks_for_the_read_deadline_because_it_alone_drains_the_flags` | OKX equality gains `"okx_transfers": True`; the Bybit and Binance equalities are unchanged |
| `test_flow_fetch_lower_bound_shares_normalized_terminus` | the LOW-2 subject moved to Bybit: `fetch_bybit_unified_flows` receives `_flow_since_ms`, which the harness already records |
| `test_okx_keeps_structurally_external_withdrawal` | renamed and rewritten as the replace pin (see the AST diff) |
| `test_retention_gap_segments_and_flags_complete_with_warnings` | moved to Bybit (365d floor); not rewritten to an OKX case, because plan 264-05 changes OKX's terminus |
| `test_transient_flow_fetch_error_is_retryable_not_a_segment` | the WR-04 subject moved to Binance |
| `test_key_mode_hands_the_read_the_resolver_since_plan_09` | OKX equality gains `"okx_transfers": True` |
| `test_a_deposit_dated_today_is_left_to_the_next_derive_and_taken_out_of_the_anchor` | re-pointed (bill, switched harness) |
| `test_deposit_before_first_mark_leaves_the_early_days_true` | re-pointed (bill) |
| `test_flows_on_coin_days_are_the_native_flow_times_that_days_own_close` | re-pointed (bill) and GREEN with no help from plan 264-05: the movement is a USDT deposit on a coin day, a stable row, not a switch-coin transfer. The orchestrator's note expected it might wait for 264-05's switch-coin valuation; it does not. A BTC transfer on a coin day is plan 264-05's and no arm here covers it |
| (not on the hand-off list) `test_deposit_before_first_mark_after_the_read_stays_on_its_own_day` | passed after 264-03 with no flow reaching the derive (its two oracles are flow-independent); re-pointed (bill at 12:00); it can fail on its subject, the instant of the bill, but not on an absent flow: see the N1 finding |

Facts the plan measured that were stale at this head, recorded: `_flow_harness` already patches `fetch_bybit_unified_flows` and records `since_ms` there (Phase 186), so the two Bybit re-points needed no body-level patch; and the parametrized own-transfer arm `test_ccxt_branch_excludes_own_transfer_end_to_end` has no OKX leg (binance and bybit only), so there was nothing to re-point there.

## Allow-lists with a reason per name

`allow-test_job_worker.txt`
- `TestDeriveBrokerDailies.test_okx_keeps_structurally_external_withdrawal -> ...test_okx_books_neither_deposit_nor_withdrawal_history_transfer_bills_replace_them`: rewritten in place to pin the replace rule (premise retired)
- `TestDeriveBrokerDailies.test_retention_gap_segments_and_flags_complete_with_warnings`: DQ-02 segmentation subject moved to Bybit
- `TestDeriveBrokerDailies.test_flow_fetch_lower_bound_shares_normalized_terminus`: LOW-2 subject moved to Bybit
- `TestDeriveBrokerDailies.test_transient_flow_fetch_error_is_retryable_not_a_segment`: WR-04 subject moved to Binance

`allow-test_derive_broker_dailies_dualmode.txt`
- `_okx_transfer_bills_in`: new module-private helper, the transfer-bill twin of `_stable_deposit` (imports `transfer_bill` and `Calendar` inside its body, so the module level is untouched)
- `_okx_transfer_read`: new module-private helper, feeds the derive the bills its walk would have read by patching the drain
- `TestCcxtFullHistoryVerdictThroughTheDerive.test_okx_pnl_history_older_than_the_floor_is_not_full_history`: the flow is a subType 11 USDT bill
- `TestCcxtFullHistoryVerdictThroughTheDerive.test_okx_history_inside_the_floor_with_a_day_zero_deposit_is_inception`: the day-zero flow is a subType 11 USDT bill
- `TestBybitUnifiedTransfersAreFlows.test_other_venues_keep_the_on_chain_reads_and_never_read_unified`: OKX leg removed from the parametrize list
- `TestBybitUnifiedTransfersAreFlows.test_okx_reads_the_transfer_bills_never_the_on_chain_history_or_unified`: new, the OKX leg re-pointed
- `TestRealizedReadRefusedByName.test_the_derive_asks_for_the_read_deadline_because_it_alone_drains_the_flags`: OKX kwargs equality gains `okx_transfers`
- `TestReadIncompleteMarkerHelpers.test_the_token_set_is_exactly_the_shipped_closed_set`: the token set gains the two 264-03 tokens

`allow-test_okx_unit_switch_derive.txt`
- `TestRefusalsKeepTodaysNamedFailure.test_key_mode_hands_the_read_the_resolver_since_plan_09`: OKX kwargs equality gains `okx_transfers`
- `TestRowsDatedAfterTheLatestCompletedDay.test_a_deposit_dated_today_is_left_to_the_next_derive_and_taken_out_of_the_anchor`: the deposit becomes a bill at the same instant

`allow-test_okx_unit_switch_edges.txt`
- `_usdt_deposit`: removed, replaced by `_usdt_transfer_in` (its only two callers are re-pointed)
- `_usdt_transfer_in`: new module-private helper at the same instant
- `TestADepositBeforeTheFirstMarksReadIsCountedInIt.test_deposit_before_first_mark_leaves_the_early_days_true`: bill at 03:00
- `TestADepositBeforeTheFirstMarksReadIsCountedInIt.test_deposit_before_first_mark_after_the_read_stays_on_its_own_day`: bill at 12:00

`allow-test_okx_unit_switch_key_mode.txt`
- `TestTracerFounderShapedKeyDerive.test_flows_on_coin_days_are_the_native_flow_times_that_days_own_close`: bill at the same instant

None of `_flow_harness`, `_build_ctx`, `_ccxt_key_derive_with_real_combine`, `_refused_key_derive` is in any allow-list (`grep -a -c` over the five lists prints 0 for each).

## Whole-file AST diff

### `ast-selftest.txt` (a scratch copy of `tests/test_job_worker.py` with one numeric literal inside `_flow_harness` changed)

```
NOT-ALLOW-LISTED TestDeriveBrokerDailies._flow_harness
reported=6 not_allow_listed=1
exit 1
```

### `ast-diff.txt` (the five files against the start commit)

```
=== test_job_worker
RENAMED TestDeriveBrokerDailies.test_okx_keeps_structurally_external_withdrawal -> TestDeriveBrokerDailies.test_okx_books_neither_deposit_nor_withdrawal_history_transfer_bills_replace_them
  pair TestDeriveBrokerDailies.test_okx_books_neither_deposit_nor_withdrawal_history_transfer_bills_replace_them
  asserts 1->2
  literals -['6000.0'] +['0.0']
CHANGED TestDeriveBrokerDailies.test_flow_fetch_lower_bound_shares_normalized_terminus
  asserts 2->2
  literals -[] +[]
CHANGED TestDeriveBrokerDailies.test_retention_gap_segments_and_flags_complete_with_warnings
  asserts 5->5
  literals -['100', '100', '120', '120', '80', '89', '90'] +['340', '364', '365', '400', '400', '480', '480']
CHANGED TestDeriveBrokerDailies.test_transient_flow_fetch_error_is_retryable_not_a_segment
  asserts 3->3
  literals -[] +[]
reported=5 not_allow_listed=0
exit 0
=== test_derive_broker_dailies_dualmode
ADDED TestBybitUnifiedTransfersAreFlows.test_okx_reads_the_transfer_bills_never_the_on_chain_history_or_unified
  asserts 0->2
CHANGED TestBybitUnifiedTransfersAreFlows.test_other_venues_keep_the_on_chain_reads_and_never_read_unified
  asserts 3->3
  literals -[] +[]
CHANGED TestCcxtFullHistoryVerdictThroughTheDerive.test_okx_history_inside_the_floor_with_a_day_zero_deposit_is_inception
  asserts 5->5
  literals -[] +[]
CHANGED TestCcxtFullHistoryVerdictThroughTheDerive.test_okx_pnl_history_older_than_the_floor_is_not_full_history
  asserts 5->5
  literals -[] +[]
CHANGED TestReadIncompleteMarkerHelpers.test_the_token_set_is_exactly_the_shipped_closed_set
  asserts 2->2
  literals -[] +[]
CHANGED TestRealizedReadRefusedByName.test_the_derive_asks_for_the_read_deadline_because_it_alone_drains_the_flags
  asserts 3->3
  literals -[] +[]
ADDED _okx_transfer_bills_in
  asserts 0->0
ADDED _okx_transfer_read
  asserts 0->0
reported=8 not_allow_listed=0
exit 0
=== test_okx_unit_switch_derive
CHANGED TestRefusalsKeepTodaysNamedFailure.test_key_mode_hands_the_read_the_resolver_since_plan_09
  asserts 4->4
  literals -[] +[]
CHANGED TestRowsDatedAfterTheLatestCompletedDay.test_a_deposit_dated_today_is_left_to_the_next_derive_and_taken_out_of_the_anchor
  asserts 4->4
  literals -['5000.0'] +['0', '1000', '1000', '120000', '50']
reported=2 not_allow_listed=0
exit 0
=== test_okx_unit_switch_edges
CHANGED TestADepositBeforeTheFirstMarksReadIsCountedInIt.test_deposit_before_first_mark_after_the_read_stays_on_its_own_day
  asserts 2->2
  literals -[] +[]
CHANGED TestADepositBeforeTheFirstMarksReadIsCountedInIt.test_deposit_before_first_mark_leaves_the_early_days_true
  asserts 2->2
  literals -[] +[]
REMOVED _usdt_deposit
  asserts 0->0
  literals -['0'] +[]
ADDED _usdt_transfer_in
  asserts 0->0
reported=4 not_allow_listed=0
exit 0
=== test_okx_unit_switch_key_mode
CHANGED TestTracerFounderShapedKeyDerive.test_flows_on_coin_days_are_the_native_flow_times_that_days_own_close
  asserts 3->3
  literals -['5000.0'] +['1000', '5', '50']
reported=1 not_allow_listed=0
exit 0
```

### Every assertion-count and literal change, named

- `test_okx_books_neither_...` (the renamed replace pin): asserts 1 to 2. The new assert is `"since_ms" not in captured` (the harness records `since_ms` only when a history reader ran). The oracle literal `6000.0` (+10000 deposit, -4000 withdrawal) becomes `0.0`: that is the point of the rewrite, since the replace rule retires the premise. The two fed history rows (10000.0 and 4000.0) are kept as the input.
- `test_retention_gap_segments_...`: asserts 5 to 5. Numeric literals changed because the subject moved from OKX (90d floor) to Bybit (365d floor), keeping the same shape: two realized days before the floor (120 and 100 become 480 and 400), one inside (80 becomes 340), the boundary deposit one day inside the floor (89 becomes 364), the terminus (90 becomes 365), the stale-day pair (120 and 100 become 480 and 400).
- `test_a_deposit_dated_today_...` (SF-02): asserts 4 to 4. `5000.0` the deposit amount is now the string `"5000.0"` of the bill (a string, not a numeric literal; the oracle `EQUITY_USD - 5000.0` is unchanged and still carries the number). Added: bill id `50`, the day offset `0`, the millisecond conversion `1000`, and the `120000` two-minute cap (the same cap `_today_bill` uses).
- `test_flows_on_coin_days_...`: asserts 3 to 3. `5000.0` is now the string of the bill; the oracle `ExternalFlow(deposit_day, 5000.0)` and the `payload["flows"]` equality are unchanged. Added: bill id `50`, the `5` day offset in the instant, the `1000` millisecond conversion.
- `_usdt_deposit` removed: its `dtime(hour, 0)` moved into `_usdt_transfer_in`. Both callers keep their `3` and `12` hours and the `500.0` amount (the new helper stringifies it).
- The three kwargs and token-set arms, the two D-11 arms, the two Bybit arms, the Binance arm and the two R3-05 arms: asserts and numeric literals unchanged.

## What each re-pointed arm now feeds

- `_flow_harness` and `_ccxt_key_derive_with_real_combine` mock `fetch_all_trades`, so the side channel the real walk fills is empty. The body wraps the run in `patch("services.job_worker.get_and_clear_last_okx_transfer_read", ...)` returning the one bill (a sync mock, since the drain is synchronous).
- `run_switched_derive` runs the real walk over `FakeOkx`, whose `OkxBillsArchive` honours `type`, so the bill is appended to `founder_bills(cal)` and passed as `bills=`. The shared harness is untouched.

## PROOF-01: N1 to N7 (each alone; byte backup, edit, RED, `cp` restore, silent `cmp`, GREEN)

Selection for every neuter (75 tests): the two plan 264-03 modules (`tests/test_okx_transfer_flows.py`, `tests/test_okx_transfer_flows_derive.py`) and the re-pointed arms of this plan. Each record below is the driver's output verbatim (`proof01.py`; `nK.txt`). Paths are relative to `analytics-service/`.

### N1: the derive stops passing `okx_transfers=True`

```
N1: the derive stops passing okx_transfers=True
$ cp services/job_worker.py backup/job_worker.py.N1
EDIT services/job_worker.py: '{"okx_transfers": True} if venue == "okx" else {}' -> '{}'
--- RED: pytest exit 1
FAILED tests/test_derive_broker_dailies_dualmode.py::TestRealizedReadRefusedByName::test_the_derive_asks_for_the_read_deadline_because_it_alone_drains_the_flags
FAILED tests/test_okx_transfer_flows_derive.py::TestKeyModeBooksTransferBills::test_a_transfer_out_in_the_reach_is_a_flow_and_the_earlier_days_keep_their_base
FAILED tests/test_okx_transfer_flows_derive.py::TestRefusalsByName::test_d4_a_non_stable_transfer_refuses_the_derive_by_its_own_token
FAILED tests/test_okx_transfer_flows_derive.py::TestRefusalsByName::test_d4b_an_unknown_transfer_subtype_refuses_by_name
FAILED tests/test_okx_transfer_flows_derive.py::TestStoredMarksAndTransfers::test_d10_stored_marks_on_both_sides_of_the_transfer_day_see_one_flow
FAILED tests/test_okx_transfer_flows_derive.py::TestStrategyModeSharesTheSeam::test_d7_strategy_mode_books_the_same_transfer
FAILED tests/test_okx_transfer_flows_derive.py::TestTransfersReplaceDepositAndWithdrawalHistory::test_d1_a_transfer_out_then_the_withdrawal_is_one_outflow
FAILED tests/test_okx_transfer_flows_derive.py::TestTransfersReplaceDepositAndWithdrawalHistory::test_d3_a_deposit_history_row_beside_a_transfer_in_books_the_transfer_once
FAILED tests/test_okx_unit_switch_derive.py::TestRefusalsKeepTodaysNamedFailure::test_key_mode_hands_the_read_the_resolver_since_plan_09
FAILED tests/test_okx_unit_switch_derive.py::TestRowsDatedAfterTheLatestCompletedDay::test_a_deposit_dated_today_is_left_to_the_next_derive_and_taken_out_of_the_anchor
FAILED tests/test_okx_unit_switch_edges.py::TestADepositBeforeTheFirstMarksReadIsCountedInIt::test_deposit_before_first_mark_leaves_the_early_days_true
FAILED tests/test_okx_unit_switch_key_mode.py::TestTracerFounderShapedKeyDerive::test_flows_on_coin_days_are_the_native_flow_times_that_days_own_close
12 failed, 63 passed in 7.05s
$ cp backup/job_worker.py.N1 services/job_worker.py
$ cmp backup/job_worker.py.N1 services/job_worker.py  -> exit 0, output ''
--- GREEN: pytest exit 0
75 passed in 11.75s
```

Predicted RED and observed: the tracer, D1, D3, D7, D10, both kwargs arms and three of the four re-pointed switched deposit arms. Findings:
- The fourth switched arm, `test_deposit_before_first_mark_after_the_read_stays_on_its_own_day`, stayed GREEN under N1. Its two oracles (rows of day -16 and day -18) do not depend on a flow that lands after the first mark's read, so the arm passes with or without the bill: it cannot fail on an ABSENT flow. It can fail on its subject, the bill's instant. Two scratch runs (`scratch_after_read.py` and `scratch_after_read_h3.py`, outside the repo, this arm's own marks): with the 12:00 bill and without it, days -16 and -18 are identical (3.50012250428765e-05 and 9.00112514064258e-05) while day -14's stored return moves (0.0001 with, 0.0051 without), so the bill reaches the derive; with the bill at 03:00 instead of 12:00, the same two days move to 3.5177116783002416e-05 and 9.046362608367886e-05 and no longer equal the arm's oracles, so an arm whose bill is counted into the mark WOULD be RED. The arm is therefore not vacuous on its subject; N1 is simply the wrong neuter for it (its own neuter is the bill's instant). No change was made to it beyond the re-point.
- The D-11 arms, the OKX leg of `test_okx_reads_the_transfer_bills_...` and the Bybit and Binance arms did not go RED under N1, as expected: they feed the bill through the drain patch, which does not depend on the keyword (the kwargs arms and the real-walk arms carry the keyword).
- D2 does not go RED under N1: with no transfer read, a history row books nothing either way.

### N2: the walk's typed pass skipped (the side channel stays an empty tuple)

```
N2: the walk's typed pass is skipped (the side channel stays an empty tuple)
$ cp services/exchange.py backup/exchange.py.N2
EDIT services/exchange.py: 'if okx_transfers and _okx_outcome == "complete":' -> 'if False and okx_transfers and _okx_outcome == "complete":'
--- RED: pytest exit 1
FAILED tests/test_okx_transfer_flows.py::TestTheTypedPass::test_w1_the_opted_in_walk_returns_every_transfer_bill_tagged_by_endpoint
FAILED tests/test_okx_transfer_flows.py::TestTheTypedPass::test_w3_a_typed_window_that_hits_the_cap_stops_the_walk_with_the_existing_flag
FAILED tests/test_okx_transfer_flows.py::TestTheTypedPass::test_w4_a_transfer_served_by_both_endpoints_appears_once_from_the_seven_day_one
FAILED tests/test_okx_transfer_flows.py::TestTheTypedPass::test_w5_a_coin_transfer_does_not_trip_the_realized_non_usd_census
FAILED tests/test_okx_transfer_flows.py::TestTheTypedPass::test_w6_the_typed_pass_costs_one_request_per_window_and_endpoint
FAILED tests/test_okx_transfer_flows_derive.py::TestKeyModeBooksTransferBills::test_a_transfer_out_in_the_reach_is_a_flow_and_the_earlier_days_keep_their_base
FAILED tests/test_okx_transfer_flows_derive.py::TestRefusalsByName::test_d4_a_non_stable_transfer_refuses_the_derive_by_its_own_token
FAILED tests/test_okx_transfer_flows_derive.py::TestRefusalsByName::test_d4b_an_unknown_transfer_subtype_refuses_by_name
FAILED tests/test_okx_transfer_flows_derive.py::TestStoredMarksAndTransfers::test_d10_stored_marks_on_both_sides_of_the_transfer_day_see_one_flow
FAILED tests/test_okx_transfer_flows_derive.py::TestStrategyModeSharesTheSeam::test_d7_strategy_mode_books_the_same_transfer
FAILED tests/test_okx_transfer_flows_derive.py::TestTransfersReplaceDepositAndWithdrawalHistory::test_d1_a_transfer_out_then_the_withdrawal_is_one_outflow
FAILED tests/test_okx_transfer_flows_derive.py::TestTransfersReplaceDepositAndWithdrawalHistory::test_d3_a_deposit_history_row_beside_a_transfer_in_books_the_transfer_once
FAILED tests/test_okx_unit_switch_derive.py::TestRowsDatedAfterTheLatestCompletedDay::test_a_deposit_dated_today_is_left_to_the_next_derive_and_taken_out_of_the_anchor
FAILED tests/test_okx_unit_switch_edges.py::TestADepositBeforeTheFirstMarksReadIsCountedInIt::test_deposit_before_first_mark_leaves_the_early_days_true
FAILED tests/test_okx_unit_switch_key_mode.py::TestTracerFounderShapedKeyDerive::test_flows_on_coin_days_are_the_native_flow_times_that_days_own_close
15 failed, 60 passed in 17.93s
$ cp backup/exchange.py.N2 services/exchange.py
$ cmp backup/exchange.py.N2 services/exchange.py  -> exit 0, output ''
--- GREEN: pytest exit 0
75 passed in 17.10s
```

Predicted RED (the tracer, W1) and observed: those and a superset (W3 to W6, D1, D3, D4, D4b, D7, D10 and the three real-walk re-pointed switched arms). The fourth switched arm stays GREEN for the reason under N1.

### N3: the derive's OKX branch removed (OKX falls back to deposit and withdrawal history)

```
N3: the derive's OKX branch is removed (OKX falls back to deposit and withdrawal history)
$ cp services/job_worker.py backup/job_worker.py.N3
EDIT services/job_worker.py: 'elif venue == "okx":\n                    # Phase 264 D-02 (CONTEXT "Planning decisions", replace rule).' -> 'elif False:\n                    # Phase 264 D-02 (CONTEXT "Planning decisions", replace rule).'
--- RED: pytest exit 1
FAILED tests/test_derive_broker_dailies_dualmode.py::TestBybitUnifiedTransfersAreFlows::test_okx_reads_the_transfer_bills_never_the_on_chain_history_or_unified
FAILED tests/test_derive_broker_dailies_dualmode.py::TestCcxtFullHistoryVerdictThroughTheDerive::test_okx_history_inside_the_floor_with_a_day_zero_deposit_is_inception
FAILED tests/test_derive_broker_dailies_dualmode.py::TestCcxtFullHistoryVerdictThroughTheDerive::test_okx_pnl_history_older_than_the_floor_is_not_full_history
FAILED tests/test_job_worker.py::TestDeriveBrokerDailies::test_okx_books_neither_deposit_nor_withdrawal_history_transfer_bills_replace_them
FAILED tests/test_okx_transfer_flows_derive.py::TestKeyModeBooksTransferBills::test_a_transfer_out_in_the_reach_is_a_flow_and_the_earlier_days_keep_their_base
FAILED tests/test_okx_transfer_flows_derive.py::TestRefusalsByName::test_d4_a_non_stable_transfer_refuses_the_derive_by_its_own_token
FAILED tests/test_okx_transfer_flows_derive.py::TestRefusalsByName::test_d4b_an_unknown_transfer_subtype_refuses_by_name
FAILED tests/test_okx_transfer_flows_derive.py::TestStoredMarksAndTransfers::test_d10_stored_marks_on_both_sides_of_the_transfer_day_see_one_flow
FAILED tests/test_okx_transfer_flows_derive.py::TestStrategyModeSharesTheSeam::test_d7_strategy_mode_books_the_same_transfer
FAILED tests/test_okx_transfer_flows_derive.py::TestTransfersReplaceDepositAndWithdrawalHistory::test_d1_a_transfer_out_then_the_withdrawal_is_one_outflow
FAILED tests/test_okx_transfer_flows_derive.py::TestTransfersReplaceDepositAndWithdrawalHistory::test_d2_a_deposit_history_row_with_no_transfer_bill_books_nothing
FAILED tests/test_okx_transfer_flows_derive.py::TestTransfersReplaceDepositAndWithdrawalHistory::test_d3_a_deposit_history_row_beside_a_transfer_in_books_the_transfer_once
FAILED tests/test_okx_unit_switch_derive.py::TestRowsDatedAfterTheLatestCompletedDay::test_a_deposit_dated_today_is_left_to_the_next_derive_and_taken_out_of_the_anchor
FAILED tests/test_okx_unit_switch_edges.py::TestADepositBeforeTheFirstMarksReadIsCountedInIt::test_deposit_before_first_mark_leaves_the_early_days_true
FAILED tests/test_okx_unit_switch_key_mode.py::TestTracerFounderShapedKeyDerive::test_flows_on_coin_days_are_the_native_flow_times_that_days_own_close
15 failed, 60 passed in 19.20s
$ cp backup/job_worker.py.N3 services/job_worker.py
$ cmp backup/job_worker.py.N3 services/job_worker.py  -> exit 0, output ''
--- GREEN: pytest exit 0
75 passed in 10.08s
```

Predicted RED (the tracer, D1, D2, the rewritten replace pin) and observed: all four, plus D3, D4, D4b, D7, D10, the OKX leg of the Unified test, both D-11 arms and the switched arms.

### N4: the coin-row refusal removed (coin rows dropped silently)

```
N4: the coin-row refusal is removed (coin rows are dropped silently)
$ cp services/job_worker.py backup/job_worker.py.N4
EDIT services/job_worker.py: 'if _okx_transfer_rows.coin_rows:' -> 'if False:'
--- RED: pytest exit 1
FAILED tests/test_okx_transfer_flows_derive.py::TestRefusalsByName::test_d4_a_non_stable_transfer_refuses_the_derive_by_its_own_token
1 failed, 74 passed in 5.90s
$ cp backup/job_worker.py.N4 services/job_worker.py
$ cmp backup/job_worker.py.N4 services/job_worker.py  -> exit 0, output ''
--- GREEN: pytest exit 0
75 passed in 6.57s
```

Predicted RED (D4) and observed: D4 only.

### N5: the unknown-subtype refusal removed

```
N5: the unknown-subtype refusal is removed
$ cp services/okx_transfer_flows.py backup/okx_transfer_flows.py.N5
EDIT services/okx_transfer_flows.py: 'if sub_type not in _FLOW_SUBTYPES:\n            raise _refuse("unknown_subtype", sub_type)' -> 'if False:\n            raise _refuse("unknown_subtype", sub_type)'
--- RED: pytest exit 1
FAILED tests/test_okx_transfer_flows.py::TestClassifierRefusals::test_a_long_subtype_is_not_named
FAILED tests/test_okx_transfer_flows.py::TestClassifierRefusals::test_an_unknown_subtype_with_an_amount_refuses
FAILED tests/test_okx_transfer_flows.py::TestClassifierRefusals::test_no_refusal_text_carries_a_venue_value[bill1]
FAILED tests/test_okx_transfer_flows.py::TestClassifierRefusals::test_one_bad_row_refuses_the_whole_read_and_nothing_is_dropped
FAILED tests/test_okx_transfer_flows_derive.py::TestRefusalsByName::test_d4b_an_unknown_transfer_subtype_refuses_by_name
5 failed, 70 passed in 11.16s
$ cp backup/okx_transfer_flows.py.N5 services/okx_transfer_flows.py
$ cmp backup/okx_transfer_flows.py.N5 services/okx_transfer_flows.py  -> exit 0, output ''
--- GREEN: pytest exit 0
75 passed in 9.69s
```

Predicted RED (the `unknown_subtype` arm, D4b) and observed: both, plus three more classifier arms that name or list the refusal.

### N6: the whole-window rule broken (typed rows of an incomplete window kept)

```
N6: the whole-window rule is broken (typed rows of an incomplete window are kept)
$ cp services/exchange.py backup/exchange.py.N6
EDIT services/exchange.py: 'if _okx_outcome != "complete":\n                    _okx_window_label = (' -> '_okx_transfer_rows.extend(_okx_window_transfers)\n                if _okx_outcome != "complete":\n                    _okx_window_label = ('
--- RED: pytest exit 1
FAILED tests/test_okx_transfer_flows.py::TestTheTypedPass::test_w3_a_typed_window_that_hits_the_cap_stops_the_walk_with_the_existing_flag
1 failed, 74 passed in 11.49s
$ cp backup/exchange.py.N6 services/exchange.py
$ cmp backup/exchange.py.N6 services/exchange.py  -> exit 0, output ''
--- GREEN: pytest exit 0
75 passed in 10.85s
```

Predicted RED (W3) and observed: W3 only.

### N7: the `from`/`to` check removed

```
N7: the from/to check is removed (the account codes are blanked before the comparison)
$ cp services/okx_transfer_flows.py backup/okx_transfer_flows.py.N7
EDIT services/okx_transfer_flows.py: 'remitting = str(bill.get("from", "") or "").strip()' -> 'remitting = ""'
EDIT services/okx_transfer_flows.py: 'beneficiary = str(bill.get("to", "") or "").strip()' -> 'beneficiary = ""'
--- RED: pytest exit 1
FAILED tests/test_okx_transfer_flows.py::TestClassifierRefusals::test_a_contradicting_account_code_refuses[11--6]
FAILED tests/test_okx_transfer_flows.py::TestClassifierRefusals::test_a_contradicting_account_code_refuses[11-18-6]
FAILED tests/test_okx_transfer_flows.py::TestClassifierRefusals::test_a_contradicting_account_code_refuses[11-18-]
FAILED tests/test_okx_transfer_flows.py::TestClassifierRefusals::test_a_contradicting_account_code_refuses[12--18]
FAILED tests/test_okx_transfer_flows.py::TestClassifierRefusals::test_a_contradicting_account_code_refuses[12-6-]
FAILED tests/test_okx_transfer_flows.py::TestClassifierRefusals::test_no_refusal_text_carries_a_venue_value[bill2]
6 failed, 69 passed in 5.69s
$ cp backup/okx_transfer_flows.py.N7 services/okx_transfer_flows.py
$ cmp backup/okx_transfer_flows.py.N7 services/okx_transfer_flows.py  -> exit 0, output ''
--- GREEN: pytest exit 0
75 passed in 5.74s
```

Predicted RED (the `direction_conflict` arms) and observed: the five parametrized contradiction arms and the no-venue-value arm. After N7 `git status` is clean for `analytics-service/services/`.

## Full suite and mypy

Full analytics suite at the code head (`pytest-end.txt`, the main checkout's borrowed venv, quantstats 0.0.81 against the 0.0.86 pin):

```
18 failed, 18439 passed, 104 skipped, 2 xfailed, 889 warnings in 617.62s (0:10:17)
```

The 18 failing ids are exactly plan 264-03's start baseline (`comm -23 end-ids baseline` prints 0 lines, `comm -13` prints 0 lines): the 18 `tests/test_metrics.py` and `tests/test_qstats_gate.py` ids that are the borrowed venv's quantstats version, none touched here. Plan 264-03's after-run had 31 failed and 18426 passed; this plan fixes its 13 hand-off ids (18426 + 13 = 18439 passed) and the net test count is unchanged (one new OKX arm, one `[okx]` parametrize id retired).

mypy strict, the CI invocation, from `analytics-service/` with the main checkout's venv interpreter: `Success: no issues found in 151 source files`, exit 0.

Derive census set (`<verification>`): `2575 passed, 1 skipped, 326 warnings in 100.62s`, exit 0.

## Diff gates (printed values)

- `git diff --quiet <start> HEAD -- services, conftest, _okx_bills, fixtures, test_okx_reach_guard, test_nav_marks_derive_apply` exit: 0.
- Ledger files (`TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json`) in `git diff --name-only <start> HEAD`: 0.
- `.planning` edits outside this phase directory: 0.

## Deviations from Plan

### Judgement calls and deviations

**1. [Census refinement] `run_switched_derive` counts as `okx=1`.** The plan's `okx` test (a "okx" string constant) missed the four switched-harness arms; the census script treats a call to that OKX-only harness as `okx=1`. `run_transfer_derive` (plan 264-03's harness) is NOT recognised by the script: its three history-feeding arms (D1 to D3) are listed by hand as supplementary `not-vacuous` fates, not extracted.

**2. [Stale plan measurement] The Bybit re-points needed no body-level patch** (`_flow_harness` already patches `fetch_bybit_unified_flows`), and **there is no OKX leg in the own-transfer arm** (binance and bybit only).

**3. [Finding, no change] `test_deposit_before_first_mark_after_the_read_stays_on_its_own_day` stays GREEN under N1** (it cannot fail on an absent flow) but is shown to fail on its subject, the bill's instant (two scratch runs, N1 finding). It needs no decision.

**4. [Quiet narrowing, chosen by the plan] The WR-04 arm on Binance.** Binance has no flow floor, so the third assertion of `test_transient_flow_fetch_error_is_retryable_not_a_segment` (no `flow_coverage_incomplete` pre-stamp) cannot fire there: the arm now pins "a transient fetch error bubbles, retryable, and writes nothing", not "and is never converted into a coverage segment" on a capped venue. The plan named Binance for this arm; the segment-conversion half is carried by `test_retention_gap_segments_and_flags_complete_with_warnings` on Bybit.

**5. [Known gap until plan 264-05] OKX has no DQ-02 segmentation arm.** The retention-gap, LOW-2 and flow-floor subjects now live on Bybit and Binance; plan 264-05 owns OKX's terminus and must add its own OKX arm for the band.

**4. [Convention] The AST diff reports the renamed replace pin as one RENAMED pair** (the tool takes `old -> new` lines in the allow-list), so its assertion-count and literal change is on the record.

### Auto-fixed Issues

None.

### State updates skipped by the brief's rules

The executor's standard `roadmap.update-plan-progress`, `state.*` handlers, `requirements.mark-complete` and `windows append` write outside this phase directory; the brief forbids `.planning` edits outside the phase dir, so the orchestrator owns them. Only this SUMMARY is committed under `.planning`. No stub or skipped test was added, so no ledger entry is owed.

## Known Stubs

None.

## Threat Flags

None: test files only; no endpoint, auth path, file access or schema surface.

## Self-Check

## Self-Check: PASSED

The five modified test files exist; commit `a61f21140b0b87e2572a2431445f1e3bd792aa76` is an ancestor of the branch head; the 75-test PROOF-01 selection is GREEN on the restored tree after every neuter; the full suite shows no failing id beyond plan 264-03's baseline; mypy strict is clean; the SUMMARY carries no full UUID and no home, private or venv path (the hygiene gates are printed after its commit in the hand-back).
