---
phase: 261-unitswitchedges-the-phase-256-unit-switch-survivors-re-point
plan: 07
subsystem: analytics-service
tags: [unit-switch, r3-05, sf3-01, derive, founder-pin, phase-gate]
requires:
  - phase: 261-05
    provides: "build_switched_series(flow_instants=, usd_marks_read_at=, mixed_from_day=) and the estimate_regime / estimate_horizon lines"
  - phase: 261-06
    provides: "the derive wiring of coin_value_by_eod and the present-only estimated_days"
  - phase: 261-01
    provides: "tests/test_unit_switch_founder_pin.py"
provides:
  - "the derive hands the builder the same flow instants it gives apply_marks, and the read time of each stored mark (R3-05)"
  - "_stored_mixed_from_day and the min(census, stored) mixed-from day (SF3-01)"
  - "a present-only unit_segments.mixed_from_day in the strategy record and in key_inputs"
  - "derive arms for both, N1 to N4, N-SC2 against the founder pin, and the whole-phase gate"
affects: []
status: complete
actuals:
  tokens: 3250
  tasks: 3
  commits: 2
plan_head_before: d702cdab7d0d6b869f4b749235afd419be77c78a
plan_head_after: 47cc0e4cf3d34ffebc9a8833824b837c2878ba59
key-files:
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_okx_unit_switch_edges.py
decisions:
  - "The R3-05 inputs are built in _book_switched_series beside _usd_marks from the same _stored_marks: usd_marks_read_at = {mark_day: datetime.fromisoformat(marked_at)} for the marks through S, and flow_instants is the closure's _event_flow_instants, the list the OKX apply block hands apply_marks."
  - "The mixed-from day is min(census first day, stored day), the stored day read only from an accepted record whose switch equals the current one; _stored_mixed_from_day returns None for anything that is not a real ISO day on or before S."
  - "mixed_from_day is written to the record present-only, from switched.mixed_from_day, so a record with no mixed days is byte-identical to before."
  - "Task 3 needed no file edit: it is verification and the PROOF-01 record, so it carries no commit of its own."
---

# Phase 261 Plan 07: R3-05 and SF3-01 at the derive, and the phase gate

The derive now passes the builder what plan 05 made it accept. A deposit made on the first mark's read day before that read counts on the mark day in the early run, as `apply_marks` places it, so the earlier USD days keep their true returns. The mixed-from day is persisted in `unit_segments` and the derive uses the earlier of the census first day and the stored day, so the estimated or withheld span does not shrink night by night as the oldest coin bills leave the bills window. The founder's switched account is pinned GREEN and goes RED under the phase's own neuter.

## What was built

`services/job_worker.py`, by symbol:

- `_stored_mixed_from_day(segments, last_usd_day) -> str | None`, placed after `_stored_unit_switch`: a `str` that fully matches `_UNIT_SEGMENT_DAY_RE`, that `date.fromisoformat` accepts, and that is `<= last_usd_day`; anything else is `None`. It never raises and never refuses.
- `_book_switched_series` (nested in `run_derive_broker_dailies_job`): `_mixed_from_day = min(census first day, stored day)`, the stored day taken only when `_stored_unit_switch(_stored_segments) == switch`; `_usd_marks_read_at` built from the same `_stored_marks` as `_usd_marks`; the builder call now passes `mixed_from_day=_mixed_from_day`, `flow_instants=_event_flow_instants`, `usd_marks_read_at=_usd_marks_read_at`.
- `_unit_segments_payload`: writes `mixed_from_day` only when `switched.mixed_from_day is not None`, after the day lists. It serves both modes, so `key_inputs.unit_segments` carries it too.

Not touched: `_resolve_unit_switch`, `_read_stored_unit_segments`, `_switched_key_usd` (`unpriced = list(coin.unpriced_days)` still occurs once), the apply block, the CR-02 prior arm, every Phase 263 symbol, the builder, the founder pin, STATE.md, ROADMAP.md, TODOS.md, CHANGELOG.md, VERSION, package.json.

`tests/test_okx_unit_switch_edges.py` gains `TestADepositBeforeTheFirstMarksReadIsCountedInIt` (2 arms), `TestTheMixedFromDaySurvivesTheBillsWindow` (8 test items: persisted in both modes, survives the window, record stands when the census is empty, four malformed values), and the helpers `_sf301_bills`, `_sf301_bills_no_coin_on_s`, `_holdings_missing_end_of_day_10`, `_marks_from_day_15`, `_usdt_deposit`, `_record_of`. The module docstring carries the R3-05 and SF3-01 CONTEXT quotes.

## Commits

- `58720ddca` feat(261-07): a flow made before the first mark's read counts on the mark day in the early run at the derive (R3-05)
- `47cc0e4cf` feat(261-07): the mixed-from day is persisted and survives the coin bills ageing out of the bills window (SF3-01)

## PROOF-01 (verbatim; every neuter taken from a byte backup, restored with `cp`, `cmp` silent, then GREEN)

### R3-05 RED on the wave-2 code (the first arm before the production change)

The first capture of the two new arms was a `NameError` (the test module lacked the `datetime` import); that is a test defect, fixed, and not the gate. The capture below is the one after the import fix:

```
E       assert 3.48270835302722e-05 == 3.50012250428765e-05 ± 1.0e-12
E         
E         comparison failed
E         Obtained: 3.48270835302722e-05
E         Expected: 3.50012250428765e-05 ± 1.0e-12
tests/test_okx_unit_switch_edges.py:747: AssertionError
FAILED tests/test_okx_unit_switch_edges.py::TestADepositBeforeTheFirstMarksReadIsCountedInIt::test_deposit_before_first_mark_leaves_the_early_days_true
1 failed, 1 passed, 21 deselected in 6.00s
```

The second arm (the deposit after the read) passes on both sides, as planned: a pin that nothing moves when the flow follows the read. GREEN after the change: `2 passed, 21 deselected`.

### N1 (the `flow_instants=_event_flow_instants,` argument line deleted)

```
E       assert 3.48270835302722e-05 == 3.50012250428765e-05 ± 1.0e-12
E         
E         comparison failed
E         Obtained: 3.48270835302722e-05
E         Expected: 3.50012250428765e-05 ± 1.0e-12
tests/test_okx_unit_switch_edges.py:747: AssertionError
FAILED tests/test_okx_unit_switch_edges.py::TestADepositBeforeTheFirstMarksReadIsCountedInIt::test_deposit_before_first_mark_leaves_the_early_days_true
1 failed, 22 deselected in 6.27s
cmp silent (restored)
2 passed, 21 deselected in 6.02s
```

### SF3-01 RED on the wave-2 code (the Task 1 code, before the mixed-from change)

```
E       AssertionError: assert None == '2026-11-17'
E        +  where None = <built-in method get of dict object at ...>('mixed_from_day')
tests/test_okx_unit_switch_edges.py:806: AssertionError          (strategy mode)
tests/test_okx_unit_switch_edges.py:806: AssertionError          (key mode)
tests/test_okx_unit_switch_edges.py:818: AssertionError          (survives the oldest coin bill leaving the window)
tests/test_okx_unit_switch_edges.py:847: AssertionError          (record stands when the census is empty)
FAILED ...::test_mixed_from_day_is_persisted_in_the_record[strategy]
FAILED ...::test_mixed_from_day_is_persisted_in_the_record[key]
FAILED ...::test_mixed_from_day_survives_the_oldest_coin_bill_leaving_the_window
FAILED ...::test_mixed_from_day_from_the_record_when_the_census_is_empty
4 failed, 4 passed, 23 deselected in 6.67s
```

The four malformed-value arms pass on the old code (nothing is named today either), as planned. GREEN after the change: `8 passed, 23 deselected in 6.10s`.

### N2 (census alone: `_mixed_from_day = _census_first`), `-k "survives_the_oldest or census_is_empty"`

```
E       assert '2026-11-23' == '2026-11-17'
tests/test_okx_unit_switch_edges.py:830: AssertionError
E       assert '2026-11-21' in []
tests/test_okx_unit_switch_edges.py:859: AssertionError
FAILED ...::test_mixed_from_day_survives_the_oldest_coin_bill_leaving_the_window
FAILED ...::test_mixed_from_day_from_the_record_when_the_census_is_empty
2 failed, 29 deselected in 5.88s
cmp silent (restored)
2 passed, 29 deselected in 5.95s
```

The first line is the monotone-day argument in one number: with the census alone the persisted day moves from day -14 to day -8.

### N3 (the field never written: the `if switched.mixed_from_day is not None:` block removed from the payload), `-k mixed_from_day`

```
E       AssertionError: assert None == '2026-11-17'
tests/test_okx_unit_switch_edges.py:806: AssertionError
E       AssertionError: assert None == '2026-11-17'
tests/test_okx_unit_switch_edges.py:806: AssertionError
E       assert None == '2026-11-17'
tests/test_okx_unit_switch_edges.py:818: AssertionError
E       assert None == '2026-11-17'
tests/test_okx_unit_switch_edges.py:847: AssertionError
FAILED ...::test_mixed_from_day_is_persisted_in_the_record[strategy]
FAILED ...::test_mixed_from_day_is_persisted_in_the_record[key]
FAILED ...::test_mixed_from_day_survives_the_oldest_coin_bill_leaving_the_window
FAILED ...::test_mixed_from_day_from_the_record_when_the_census_is_empty
4 failed, 4 passed, 23 deselected in 6.40s
cmp silent (restored)
8 passed, 23 deselected in 6.72s
```

### N4 (not in the plan; added for T-261-22: `_stored_mixed_from_day` returns the raw stored value without validating it), `-k malformed_in_the_record`

```
E       AssertionError: {'estimated_days': ['2026-11-18', '2026-11-19', '2026-11-20'], 'key_binding': '1142eb84...
E   TypeError: '<' not supported between instances of 'int' and 'str'
E       AssertionError: {'estimated_days': ['2026-11-18', '2026-11-19', '2026-11-20'], 'key_binding': '1142eb84...
E       AssertionError: {'estimated_days': ['2026-11-18', '2026-11-19', '2026-11-20'], 'key_binding': '1142eb84...
FAILED ...::test_mixed_from_day_malformed_in_the_record_reads_as_none[not_a_day]
FAILED ...::test_mixed_from_day_malformed_in_the_record_reads_as_none[int]
FAILED ...::test_mixed_from_day_malformed_in_the_record_reads_as_none[text]
FAILED ...::test_mixed_from_day_malformed_in_the_record_reads_as_none[after_s]
4 failed, 27 deselected in 7.40s
cmp silent (restored)
8 passed, 23 deselected in 6.13s
```

All four malformed arms bite. The `int` case fails by `TypeError` (the min over a number and a day string), which is the failure a trusted-as-is field would cause in production; the other three fail by assertion.

### N-SC2 (the founder pin against this phase's own gate)

The neuter, from a byte backup of `services/unit_switch_series.py`:

```
432c432
<         estimate_regime = mixed_from_day is not None and (first_mark is None or first_mark > mixed_from_day)
---
>         estimate_regime = mixed_from_day is not None
435c435
<         estimate_horizon = first_mark if first_mark is not None else last_usd_day
---
>         estimate_horizon = last_usd_day
```

GREEN before: `3 passed in 6.91s`. Under N-SC2:

```
E       AssertionError: assert 'estimated_days' not in {'estimated_days': ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23'], 'key_binding'...
E       AssertionError: assert 'estimated_days' not in {'estimated_days': ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23'], 'key_binding'...
E           AssertionError: builder.headline.2026-11-15: None
E           assert (False)
FAILED tests/test_unit_switch_founder_pin.py::test_founder_shape_strategy_derive_is_unchanged
FAILED tests/test_unit_switch_founder_pin.py::test_founder_shape_key_derive_is_unchanged
FAILED tests/test_unit_switch_founder_pin.py::test_founder_shape_builder_is_unchanged
3 failed in 6.30s
cmp silent (restored)
3 passed in 5.75s
```

All three pins discriminate the phase neuter, as hand-traced in the plan (the two derive pins gain an `estimated_days` key; the builder pin withholds 11-15).

## PROOF-01 for the whole phase

Assembled from the six earlier SUMMARYs and this one. The verbatim RED, neuter, restore and GREEN output of each row is in the SUMMARY named in the second column; the scratch captures of this plan are `red-wave2-r305.txt`, `n1.txt`, `red-wave2-sf301.txt`, `n2.txt`, `n3.txt`, `n4.txt`, `nsc2.txt` under `${SCRATCH}/261-07/`.

| survivor / gate | RED shown (plan, file) | neuter and the arms it turns RED | restore | GREEN |
|---|---|---|---|---|
| R3-02 account binding on the record (re-pointed key keeps its switch) | 261-04, `test_okx_unit_switch_edges.py::TestARepointedKeyOnTheSameAccountKeepsItsSwitch` on the code before the plan: `ambiguous_boundary` refusal | N1 read loses the account arm: `repoint_inside`, `repoint_beyond`; N2 write omits `account_binding`: 5 arms incl. the uid-leak arms; N3 accept without comparing: `repoint_to_another_account`, `repoint_with_an_unstamped_key` | `cp`, `cmp` silent each | `-k repoint` 10 passed |
| R3-07 estimate from holdings (builder) | 261-05, `test_unit_switch_edges.py`: `TypeError` on the Phase 256 signature plus `assert None is True` on the flag; the defect itself measured on the 256 code (`+0.97523 %` against oracle `+1.04167 %`) | N1 every span day forced to fail: `no_marks_every_usd_day_equals_the_true_return`, `estimated_regime_equals_the_true_return` | `cp`, `cmp` silent | 16 passed |
| R3-04 first mark on a mixed day is not read as zero (builder) | 261-05, same file; defect measured on the 256 code (`+0.00000 %` against oracle `+1.26279 %`) | N2 cut back to `< first_mark`: `not_estimated_withholds_the_mark_day_and_the_next_mark_chains` | `cp`, `cmp` silent | 16 passed |
| R3-07 / R3-04 at the derive and in key mode | 261-06, `test_okx_unit_switch_edges.py::TestAKeyWithNoMarkBeforeTheCoinIsEstimatedFromHoldings`: `assert None == [...estimated days...]` | N1 `coin_value_by_eod=None`: 3 arms; N2 `estimated_days` never written: 2 arms; N3 skipped days not removed: `unparseable_spot_row_in_the_span_fails_closed`; N4 rejected key-mode ruling: `key_inputs_mismatch`; N5 carried estimated days dropped: `days_older_than_the_bills_window_are_carried` | `cp`, `cmp` silent each | derive and key-mode arms 22 passed |
| `mixed_days_unvalued` reaches the row as a warning | 261-02, `test_mixed_days_unvalued_flag.py`: flag dropped, not a guard key | N1 tuple entry deleted from `NAV_TWR_GUARD_KEYS`: 2 arms | `cp`, `cmp` silent | 3 passed |
| TS parse and render of `estimated_days` | 261-03, `FactsheetView.unit-switch.test.tsx`: 3 render arms failed before the change | N1 parse neutered: 8 arms (7 parse, 1 through-parse render arm added by the plan) | `cp`, `cmp` silent | 85 passed |
| R3-05 flow before the first mark's read, in the early run | 261-05, `test_unit_switch_edges.py`: `AssertionError: 2026-11-06` (builder, instants as input); defect measured on the 256 code (`+1.03093 %` against `+1.08696 %`) | N3 moved flow dropped: `deposit_before_first_mark_counts_on_the_mark_day_in_the_early_run`, `..._on_s_counts_on_s` | `cp`, `cmp` silent | 16 passed |
| R3-05 at the derive | this plan, `test_okx_unit_switch_edges.py::TestADepositBeforeTheFirstMarksReadIsCountedInIt::test_deposit_before_first_mark_leaves_the_early_days_true` (`3.48e-05` against `3.50e-05`) | N1 `flow_instants` argument deleted: the same arm | `cp`, `cmp` silent | 2 passed |
| SF3-01 mixed-from day persisted and monotone | this plan, `TestTheMixedFromDaySurvivesTheBillsWindow` (4 arms RED) | N2 census alone: 2 arms; N3 field not written: 4 arms; N4 unvalidated stored value: 4 malformed arms | `cp`, `cmp` silent each | 8 passed |
| SC-2 the founder's account does not move | 261-01, `test_unit_switch_founder_pin.py` (captured before the phase; N1 `if False:` on the early run turned 3 pins RED) | N-SC2 estimate admitted for any mixed account: all 3 pins RED (this plan) | `cp`, `cmp` silent | 3 passed |

## Phase gate (run at the end of this plan, from `analytics-service/` unless noted)

- Founder pin `-k founder_shape`: `3 passed`.
- Unit-switch suites (plan list: `test_unit_switch`, `_series`, `_edges`, founder pin, the five `test_okx_unit_switch_*`, `test_okx_reach_guard`, `test_nav_twr`, `test_mixed_days_unvalued_flag`, `test_tiny_base_realized`): `479 passed, 7 warnings`.
- Harness and guard-key census (`grep -a -l 'okx_unit_switch_derive_harness\|build_switched_series\|_unit_segments_payload\|NAV_TWR_GUARD_KEYS' tests/test_*.py`, run through bash word-splitting): `1467 passed, 1 skipped`. The one skip is `tests/test_job_worker.py:4677`, `LANE_DB_URL unset (local dev)`: it needs the local-stack lane CI boots; it is pre-existing and unrelated to this phase.
- mypy strict (the CI command): `Success: no issues found in 150 source files`.
- vitest over the six factsheet files: `Test Files  6 passed (6)`, `Tests  139 passed (139)`.
- `npm run typecheck`: exit 0. `npm run lint`: exit 0, zero ` error ` lines, planning-hygiene checks OK.
- `git diff --quiet <merge-base> -- supabase`: exit 0 (no migration, no SQL file).
- `grep -a -c 'unpriced = list(coin.unpriced_days)' analytics-service/services/job_worker.py`: 1.
- Ledger files (`CHANGELOG.md`, `VERSION`, `package.json`, `TODOS.md`) changed against the merge-base: 0.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The new test module lacked the `datetime` imports**
- **Found during:** Task 1, first RED run (both arms failed by `NameError`, not by assertion).
- **Issue:** `_usdt_deposit` uses `datetime`, `dtime` and `timezone`, which the module did not import.
- **Fix:** one import line, `from datetime import datetime, time as dtime, timezone`, before the RED was re-captured. The recorded RED is the corrected run.
- **Files modified:** `tests/test_okx_unit_switch_edges.py`. **Commit:** `58720ddca`.

### Additions beyond the plan

- **N4** (above): the plan's malformed arms pass on the old code, so nothing showed they could fail. A neuter that trusts the stored value turns all four RED. Test-evidence only; no production change.

## Known limits (recorded, not fixed)

- A record written before this phase whose coin bills have already aged out has no stored mixed-from day and no census, so its mixed days stay unnamed, exactly as before. Nothing invents a day.
- Per-key marks after a re-point: named as a known limit by the plan; this plan changes nothing about it.
- Secret rotation together with a re-point: named as a known limit by the plan; this plan changes nothing about it.
- The key-mode account binding is inert (the plan's wording); this plan changes nothing about it.
- `origin/main` already carries `factsheet-v2-payload-v33` (plan 03 note): the cache key literal must be re-keyed to v34 when this branch merges.

## Known Stubs

None.

## Threat Flags

None. The only new input read back from storage is `mixed_from_day`, validated by `_stored_mixed_from_day` (T-261-22; N4). No new endpoint, auth path or file access.

## Self-Check: PASSED

- FOUND: `analytics-service/services/job_worker.py` (`def _stored_mixed_from_day` 1, `flow_instants=_event_flow_instants` 1, `usd_marks_read_at=_usd_marks_read_at` 1, the census-only `mixed_from_day=` argument 0).
- FOUND: `analytics-service/tests/test_okx_unit_switch_edges.py` (`class TestTheMixedFromDaySurvivesTheBillsWindow`).
- FOUND commits `58720ddca` and `47cc0e4cf` on the branch.
