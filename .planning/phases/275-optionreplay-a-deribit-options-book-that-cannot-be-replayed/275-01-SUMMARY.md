---
phase: 275-optionreplay-a-deribit-options-book-that-cannot-be-replayed
plan: 01
status: complete
requirements: [VDATA-02]
---

# 275-01 SUMMARY: OPTIONREPLAY closed as met by Phase 252 plan 08

No analytics code changed, and no worker run was taken (D-01). The PROD readings that show key C's replay now builds are in `275-CONTEXT.md` (R-1 to R-5).

## Task 1: PROOF-01 on the three shape gates

Run 2026-12-14 from `analytics-service/` at `origin/main` `63cb7b912`. Backup: `cp services/deribit_txn.py <scratchpad>/deribit_txn.py.bak`. Command for every leg:

```
python -m pytest tests/test_deribit_assignment.py -k d09 -q -p no:randomly
```

Baseline before any neuter: `27 passed, 76 deselected`.

**N1, shape 1 too wide.** Edit: `if not (change_shape == ROW_FIELD_ZERO and position_shape == ROW_FIELD_ZERO):` → `if False:  # NEUTER N1`. RED:

```
FAILED tests/test_deribit_assignment.py::test_d09_an_exercise_row_refuses_in_the_replay
FAILED tests/test_deribit_assignment.py::test_d09_exercise_refusal_is_its_own_class_with_the_same_instrument_census
FAILED tests/test_deribit_assignment.py::test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically[nonzero_change]
FAILED tests/test_deribit_assignment.py::test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically[change_omitted]
FAILED tests/test_deribit_assignment.py::test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically[change_none]
FAILED tests/test_deribit_assignment.py::test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically[change_non_numeric]
FAILED tests/test_deribit_assignment.py::test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically[position_omitted]
FAILED tests/test_deribit_assignment.py::test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically[position_none]
FAILED tests/test_deribit_assignment.py::test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically[position_blank]
FAILED tests/test_deribit_assignment.py::test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically[position_non_numeric]
FAILED tests/test_deribit_assignment.py::test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically[nonzero_position]
11 failed, 16 passed, 76 deselected in 12.60s
```

Restored with `cp`; `cmp` exit 0.

**N1b, shape 1 too narrow.** Edit: the same guard → `if True:  # NEUTER N1b`. RED:

```
FAILED tests/test_deribit_assignment.py::test_d09_measured_shape_exercise_closes_in_the_replay
FAILED tests/test_deribit_assignment.py::test_d09_smoothed_e2e_measured_shape_exercise_then_later_activity_ingests
2 failed, 25 passed, 76 deselected in 17.71s
```

Restored with `cp`; `cmp` exit 0.

**N2, shape 2.** Edit in `_expiry_close`: `if position != 0.0:` → `if False:  # NEUTER N2`. RED:

```
FAILED tests/test_deribit_assignment.py::test_d09_an_unobserved_expiry_shape_refuses_in_the_replay[nonzero_position]
FAILED tests/test_deribit_assignment.py::test_d09_expiry_refusals_are_their_own_class_with_the_row_shape[nonzero_position]
FAILED tests/test_deribit_assignment.py::test_d09_a_row_of_an_unlisted_type_on_the_instrument_is_counted_as_other
3 failed, 24 passed, 76 deselected in 10.70s
```

Restored with `cp`; `cmp` exit 0.

**N3, shape 3 (position).** Edit in `_expiry_close`: the position `except LedgerValuationError as e: raise _expiry_refusal(str(e), row, rows) from e` → `return 0.0  # NEUTER N3`. RED:

```
FAILED tests/test_deribit_assignment.py::test_d09_non_numeric_expiry_position_keeps_the_coerce_float_text_and_the_subclass
1 failed, 26 passed, 76 deselected in 13.19s
```

Restored with `cp`; `cmp` exit 0.

**N4, shape 3 (change).** Edit in `_expiry_close`: the change `except LedgerValuationError as e: raise _expiry_refusal(str(e), row, rows) from e` → `change = 0.0  # NEUTER N4`. RED:

```
FAILED tests/test_deribit_assignment.py::test_d09_non_numeric_expiry_change_keeps_the_coerce_float_text_and_the_subclass
1 failed, 26 passed, 76 deselected in 18.28s
```

Restored with `cp`; `cmp` exit 0.

**GREEN after the last restore:** `27 passed, 76 deselected in 17.11s`. `git status` showed no change under `analytics-service/`.

## Task 2: records

- ROADMAP: Phase 275 ticked, dated D-01 corrections on SC-1 and SC-3, the D-02 acceptance on SC-2, plan list, Progress row 1/1 Complete.
- REQUIREMENTS: VDATA-02 ticked with a dated note; traceability row Complete.
- STATE: Current Position, last activity, progress block.
- `TODOS.md`: `[189-OPTIONREPLAY-NEXT-MILESTONE]` deleted.
- CHANGELOG, VERSION and package.json bumped together.

## Deviations

None from the plan. The worker count of the 189 spec was dropped by D-01 before this plan was written.
