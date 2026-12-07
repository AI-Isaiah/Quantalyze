---
phase: 261-unitswitchedges-the-phase-256-unit-switch-survivors-re-point
plan: 06
subsystem: analytics-service
tags: [unit-switch, r3-07, r3-04, estimate-from-holdings, derive, key-mode]
requires:
  - phase: 261-05
    provides: "build_switched_series(coin_value_by_eod=...), SwitchedSeries.estimated_days, meta mixed_days_unvalued"
  - phase: 261-04
    provides: "tests/test_okx_unit_switch_edges.py and the _unit_segments_payload venue_account_id parameter"
  - phase: 261-02
    provides: "mixed_days_unvalued as a guard key the runner promotes to complete_with_warnings"
provides:
  - "the derive hands the holdings the resolver already read to the builder as coin_value_by_eod"
  - "the fail-closed rule for a skipped spot row (placeable: its end-of-day day is removed; unplaceable: no holdings at all)"
  - "a present-only unit_segments.estimated_days (fresh plus carried), never also withheld"
  - "derive-level R3-07, R3-04 and key-mode arms, pinned against the real compose"
affects: [261-07]
status: complete
actuals:
  tokens: 5300
  tasks: 3
  commits: 4
plan_head_before: 77dc99a2cf86b8602488e40dc954dd974a4ef7a7
plan_head_after: 9fe1ff7d30565daa1da2d930c4db82376efaa710
key-files:
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_okx_unit_switch_edges.py
    - analytics-service/tests/test_okx_unit_switch_derive.py
decisions:
  - "The end-of-day holdings are computed ONCE in _resolve_unit_switch and serve derive_unit_switch and the estimate (from_rows(holdings_rows) occurs once)."
  - "A skipped spot row with a parseable asof removes its end-of-day day (asof - 1) from coin_value_by_eod; one with an unparseable asof makes _switch_eod_holdings None (no estimate, withhold and flag)."
  - "The key-mode fallback is the RE-RULED shape: _switched_key_usd is untouched, unpriced = list(coin.unpriced_days) stays, the compose keeps the benign flag."
  - "fresh_usd_start is computed once at the top of _unit_segments_payload so the withheld and the estimated carries share one expression."
---

# Phase 261 Plan 06: the nightly derive hands holdings to the builder (R3-07, R3-04)

A switched OKX strategy whose coin was bought before any stored mark now writes estimated returns for its mixed days from the daily holdings, names them in `unit_segments.estimated_days`, withholds none of them and raises no warning. With a holdings day missing it is withheld by name and carries `mixed_days_unvalued`, as before. An unparseable holdings row fails closed only where the span needs it.

## What was built

`services/job_worker.py` (by symbol, all inside `run_derive_broker_dailies_job` unless stated):

- Imports `EndOfDayHoldings`, `_parse_day`, `_parse_holdings_row` from `services.unit_switch`.
- Two derive-scope variables beside `_stored_switch`: `_switch_eod_holdings: EndOfDayHoldings | None` and `_switch_skipped_eod_days: frozenset[str]`.
- `_resolve_unit_switch`: after the `holdings_unavailable` return, computes `end_of_day_holdings_from_rows(holdings_rows)` once, walks the rows once to place each skipped spot row, assigns both variables with `nonlocal`, and hands the same list to `derive_unit_switch`.
- `_book_switched_series`: builds `coin_value_by_eod` (`None` when no holdings; else `{end-of-day day: float(values.get(coin, 0.0))}` minus the skipped days) and passes it to `build_switched_series`.
- Module-level `_unit_segments_payload`: `fresh_usd_start` is hoisted so both carries read it; `estimated_days` is carried from the stored record with the withheld rule (`day < fresh_usd_start`, validated ISO day), the fresh ones are those of `switched.estimated_days` present in the final headline, and the key is written only when the sorted union is non-empty.

Not touched: `_switched_key_usd`, `_read_stored_unit_segments`, the CR-02 prior arm, `_reconstruct_ccxt_member`, `_reconcile_full_delete`, the `_span_named` block, any mark writer, `UnitSwitchRead`, the founder pin. STATE.md and ROADMAP.md are not edited.

Tests: `tests/test_okx_unit_switch_edges.py` gains `TestAKeyWithNoMarkBeforeTheCoinIsEstimatedFromHoldings` (7 arms), `TestAFirstMarkInsideTheMoveIsNeverReadAsZero` (2) and `TestKeyModeKeepsThePhase256Fallback` (2). `tests/test_okx_unit_switch_derive.py` gains `_mixed_holdings_rows_missing_one_day(cal)` and three deliberate flips.

## Commits

- `29c05dfb9` feat(261-06): derive hands the holdings to the builder, `estimated_days` in the record, the tracer arm and the three flipped tests
- `93dcbf392` test(261-06): the fallback flag, the fail-closed arms, R3-04 at the derive
- `8de874c00` test(261-06): key mode against the real compose
- `9fe1ff7d3` test(261-06): the carried estimated days, with N5

## The three deliberate test flips (RESEARCH Pitfall 1)

All three used `_mixed_holdings_rows(cal)` with no marks, a shape that is now ESTIMATED, so their withheld assertions would have been false. Each now uses `_mixed_holdings_rows_missing_one_day(cal)` (the same rows minus every row stamped `asof == day -11`, the end of day -12, which the span needs), keeps every existing assertion, and carries the dated note `2026-12-01 Phase 261 (R3-07, RESEARCH Pitfall 1)`.

| test | old input | new input | why / added |
|---|---|---|---|
| `TestAMixedAccountIsNotBookedAsCoinFromItsFirstBuy.test_s_is_the_persistent_majority_day_and_the_mixed_days_are_usd_days` | all holdings days | one day dropped | still pins S, the withheld mixed days and `marks_covered_from`; now also asserts `prestamp["data_quality_flags"]["mixed_days_unvalued"] is True` |
| `.test_a_mixed_day_with_no_pnl_is_withheld_not_read_as_zero` | all holdings days | one day dropped | day -12 stays absent from the stored rows |
| `TestASwitchPersistsAfterItsCoinBillsAgeOutOfTheBillsWindow.test_withheld_days_older_than_the_bills_window_are_carried_from_the_record` | all holdings days | one day dropped | the carried withheld list still equals the stored one; the estimated carry is pinned by `test_estimate_days_older_than_the_bills_window_are_carried_from_the_record` (N5) |

`_mixed_holdings_rows` itself is unchanged. Estimated twins live in `test_okx_unit_switch_edges.py`.

## PROOF-01 (verbatim; every neuter taken from a byte backup, restored with `cp`, `cmp` silent, then GREEN)

### RED on the wave-1 code (the tracer arm before the job_worker change)

```
E       AssertionError: {'key_binding': '1142eb84384688a57d62d85c9e83a0e404a21677819b1061b75649ecee8b9502', 'segments': [{'from_day': '2026-11....0}, {'date': '2026-11-29', 'value': 0.0}, ...], 'to_day': '2026-11-30', ...}], 'unpriced_days': [], 'version': 1, ...}
E       assert None == ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23']
E        +  where None = <built-in method get of dict object at 0x120147580>('estimated_days')
tests/test_okx_unit_switch_edges.py:449: AssertionError
FAILED tests/test_okx_unit_switch_edges.py::TestAKeyWithNoMarkBeforeTheCoinIsEstimatedFromHoldings::test_estimate_no_marks_the_mixed_days_are_estimated_and_named
1 failed, 10 deselected in 21.35s
```

(The first capture was RED by `KeyError: 'estimated_days'`; the arm was tightened to `record.get(...)` so the plan's "RED by assertion" holds. The capture above is the final one.)

### N3 (the fail-closed rule: skipped days no longer removed from `coin_value_by_eod`)

```
E       AssertionError: assert [] == ['2026-11-18'... '2026-11-23']
tests/test_okx_unit_switch_edges.py:524: AssertionError
FAILED tests/test_okx_unit_switch_edges.py::TestAKeyWithNoMarkBeforeTheCoinIsEstimatedFromHoldings::test_estimate_an_unparseable_spot_row_in_the_span_fails_closed
1 failed, 17 deselected in 12.84s
cmp silent (restored)
1 passed, 17 deselected in 14.22s
```

### N1 (`coin_value_by_eod=None` at the builder call)

```
E       AssertionError: {'key_binding': '1142eb84...', 'segments': [...], 'unpriced_days': [], 'version': 1, ...}
tests/test_okx_unit_switch_edges.py:449: AssertionError
E       AssertionError: assert None == ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23']
tests/test_okx_unit_switch_edges.py:492: AssertionError
E       AssertionError: {'key_binding': '1142eb84...', 'segments': [...], 'unpriced_days': [], 'version': 1, ...}
tests/test_okx_unit_switch_edges.py:560: AssertionError
FAILED ...::test_estimate_no_marks_the_mixed_days_are_estimated_and_named
FAILED ...::test_estimate_an_unparseable_spot_row_outside_the_span_does_not_block_it
FAILED ...::test_first_mark_on_a_mixed_day_estimated_names_the_days_through_the_mark
3 failed, 15 deselected in 42.99s
cmp silent (restored)
3 passed, 15 deselected in 20.96s
```

### N2 (`estimated_days` never written to the record)

```
E       AssertionError: {'key_binding': '1142eb84...', 'segments': [...], 'unpriced_days': [], 'version': 1, ...}
tests/test_okx_unit_switch_edges.py:449: AssertionError
E       AssertionError: {'key_binding': '1142eb84...', 'segments': [...], 'unpriced_days': [], 'version': 1, ...}
tests/test_okx_unit_switch_edges.py:560: AssertionError
FAILED ...::test_estimate_no_marks_the_mixed_days_are_estimated_and_named
FAILED ...::test_first_mark_on_a_mixed_day_estimated_names_the_days_through_the_mark
2 failed, 16 deselected in 14.70s
cmp silent (restored)
2 passed, 16 deselected in 15.71s
```

### N4 (the rejected key-mode ruling: `unpriced = sorted({*coin.unpriced_days, *switched.withheld_days})` in `_switched_key_usd`)

```
E       AssertionError: ['key_inputs_mismatch']
tests/test_okx_unit_switch_edges.py:636: AssertionError
FAILED tests/test_okx_unit_switch_edges.py::TestKeyModeKeepsThePhase256Fallback::test_key_mode_fallback_names_no_unpriced_day_and_the_compose_does_not_block
1 failed, 19 deselected in 20.95s
cmp silent (restored)
1 passed, 19 deselected in 20.31s
```

An earlier N4 capture (before the arm asserted the compose first) failed on the payload line `assert [...six days...] == []` instead; the arm now reaches the compose assertion first so the neuter shows `key_inputs_mismatch`, the RESEARCH measurement. After the restore `grep -a -c 'unpriced = list(coin.unpriced_days)' services/job_worker.py` prints 1.

### N5 (the carried estimated days dropped: `estimated_days = sorted({*estimated_fresh})`)

```
E       AssertionError: {'key_binding': '1142eb84...', 'segments': [...], 'unpriced_days': [], 'version': 1, ...}
FAILED ...::TestAKeyWithNoMarkBeforeTheCoinIsEstimatedFromHoldings::test_estimate_days_older_than_the_bills_window_are_carried_from_the_record
1 failed, 20 deselected in 10.67s
cmp silent (restored)
1 passed, 20 deselected in 14.10s
```

## Verification

- `-k "estimate_no_marks or repoint"`: 11 passed (10 R3-02 items plus the tracer arm). `-k "estimate or first_mark_on_a_mixed_day"`: 8 passed. `-k key_mode`: 3 passed (the two new arms plus plan 04's key-mode arm).
- Derive census, baseline before this plan and after (the plan's second verify set: `test_unit_switch`, `test_okx_unit_switch_derive`, `_key_mode`, `_readers`, `_fetch`, `test_okx_reach_guard`): `194 passed` before, `194 passed` after Task 1 (no test lost; the three flipped tests still pass).
- Harness census built by the plan's grep (`okx_unit_switch_derive_harness|build_switched_series|_unit_segments_payload`): 8 files (`test_okx_reach_guard`, `test_okx_unit_switch_derive`, `_edges`, `_key_mode`, `_readers`, `test_unit_switch_edges`, `test_unit_switch_series`, `test_unit_switch_founder_pin`): `153 passed`; the same plus `test_unit_switch.py` and `test_okx_unit_switch_fetch.py`: `267 passed`.
- `tests/test_okx_unit_switch_edges.py` plus the founder pin: `24 passed`. The founder pin alone: `3 passed`, unedited (`git diff` of the pin over this plan is empty).
- Wider analytics suite (every `tests/test_*.py` naming `unit_segments` or `job_worker` outside the unit-switch modules): `7437 passed, 52 skipped, 2 xfailed`, run in the background while the Task 3 arms were being finished (started after the N4 restore; the later N5 neuter touched `job_worker.py` for seconds and the run still passed).
- CI mypy strict command: `Success: no issues found in 150 source files`.
- Acceptance greps: `coin_value_by_eod=coin_value_by_eod` 1; `nonlocal _switch_eod_holdings, _switch_skipped_eod_days` 1; `from_rows(holdings_rows)` 1; the dated Pitfall-1 note 3; `def test_estimate_` 7; `def test_first_mark_on_a_mixed_day_` 2; `def test_key_mode_` 2.

## Deviations from Plan

**1. [Rule 1 - plan premise] The compose arm needs the key's dropped-day P&L to reach the benign flag.**
- Found during: Task 3.
- Issue: the plan's compose wiring (the Phase 256 model test's) passes no `dropped_day_pnl_by_key`; with a single key that composes with flags `['sole_key']` only, so `missing_return_inside_coverage` is absent and the plan's assertion could not hold. The flag RESEARCH measured appears when the compose is given the payload's own dropped-day P&L, which is what the production caller passes.
- Fix: `_compose_key` passes `dropped_day_pnl_by_key={"K": read_dropped_day_pnl(payload)}`. Measured: flags `['missing_return_inside_coverage', 'sole_key']`, `degrade_reasons == []`. The arm also asserts the withheld mixed days are in that dropped-day P&L, which is what makes the flag the right one (the estimated arm asserts none of them is).
- Files: `analytics-service/tests/test_okx_unit_switch_edges.py`. Commit: `8de874c00`.

**2. [Rule 1 - test arm quality] Two arms were first RED by the wrong class.** The tracer arm failed by `KeyError`, and the N4 capture failed on the payload line instead of the compose. Both arms were tightened (`record.get(...)`, compose asserted before the payload shape) and the neuters re-run; the captures above are the final ones.

**3. [Measurement note]** The first run of the final census one-liner printed `no tests ran` from a `tail -1` over a shell-variable file list; the plan's own command form (command substitution, `tail -2`) printed `153 passed`, recorded above. No source change between the two.

Otherwise: plan executed as written. No auth gates.

## Known limits (recorded, not fixed)

- The estimate is approximate by the coin's move between a day's close and the holdings snapshot (plan 05 pins the approximation); estimated days are named, never presented as booked P&L.
- All or nothing per run: one missing holdings day, one skipped spot row in the span or one undatable spot row withholds the whole span and raises `mixed_days_unvalued`. Key mode in that fallback stays as Phase 256 left it (RE-RULED): the withheld days ride the payload's dropped-day P&L and the compose carries the benign flag, not a stated unpriced hole.
- An undatable skipped spot row anywhere in the holdings blocks the estimate for the whole run, even if it belongs to a day outside the span (it cannot be placed, so it may belong to the span).
- Estimated days older than this derive's own USD days are carried from the stored record exactly like withheld days; if a later derive can no longer estimate a day it carried as estimated, the carried name stays until a derive reaches that day again (same behaviour as the carried withheld list).

## Known Stubs

None.

## Threat Flags

None. No endpoint, auth path or schema change; the only new record content is a list of ISO days. No log line was added (T-261-21); T-261-18 is pinned by N3 and the two skipped-row arms, T-261-19 by N2, T-261-20 by N4.

## Self-Check: PASSED

- FOUND: `analytics-service/services/job_worker.py`, `analytics-service/tests/test_okx_unit_switch_edges.py`, `analytics-service/tests/test_okx_unit_switch_derive.py`
- FOUND commits (ancestors of HEAD): `29c05dfb9`, `93dcbf392`, `8de874c00`, `9fe1ff7d3`; `git rev-list --count 77dc99a2c..HEAD` was 4 before this summary commit.
