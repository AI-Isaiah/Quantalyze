---
phase: 263-okxreachedges-the-phase-262-routed-edges
plan: 03
subsystem: analytics-service
tags: [okx, marks, apply_marks, reach, first-mark, switched, csv_daily_returns]
status: complete

requires:
  - phase: 262-okxreachguard
    provides: "_okx_bills_reach_day and the combine_realized_and_funding realized_reach_start guard that opens the OKX input on the first in-reach record"
  - phase: 263-02
    provides: "the composite bound, and the TODOS.md entry [263-COMPOSITE-SPARSE-FIRST-MARK] for the composite member's sparse case"
provides:
  - "okx_zero_lead: the pure, three-gated dense zero lead (SC-3)"
  - "A first OKX mark inside the bills reach keeps its stored row when no record lies in [reach, S), on the non-switched AND the switched derive"
  - "A switched-path probe (strategy and key mode) with csv and USD-segment agreement"
affects: [263-04, 263-05, 263-07]

actuals:
  tokens: 5440     # chars/4 over the realized analytics-service diff (21761 chars)
  tasks: 3
  commits: 4       # measured; 3 are this plan's, 1 is a docs(264) ROADMAP line another agent committed on this branch
plan_head_before: a7d5cacc27bedca38d2c948d2f484ef2456e9030
plan_head_after: b698abdb98bc20b9fc6f1590058dc2b154966906
commits: 4

tech-stack:
  added: []
  patterns:
    - "A gated dense flat lead at the marks-apply seam instead of a record inside the combiner (keeps the 262 D-02 pin)"

key-files:
  created:
    - analytics-service/tests/test_okx_sparse_first_mark.py
  modified:
    - analytics-service/services/broker_dailies.py
    - analytics-service/services/job_worker.py

key-decisions:
  - "The lead sits at the marks-apply seam, not in combine_realized_and_funding: a reach-day record inside the combiner turns TestNonSwitchedDeriveKeepsPreReachRows (262 D-02) RED"
  - "The switched probe was RED, so the call's gate dropped its switched-path condition; no Phase 261 function was edited"

requirements-completed: []
---

# Phase 263 Plan 03: OKX sparse first mark Summary

An OKX derive whose first stored mark lies inside the bills reach with no bill or funding record in `[reach, S)` now leads its series with a dense run of 0.0 days `[reach, S-1]` (`okx_zero_lead`, gated on three facts), so the first mark keeps a base and its stored row is not deleted, on the non-switched derive and on the switched derive the founder's accounts use.

## What shipped

1. `services/broker_dailies.py`: `okx_zero_lead(returns, funding_rows, first_mark_day, reach_day)` beside `combine_realized_and_funding`, plus `timedelta` in the `datetime` import. It returns `returns` unchanged unless all of: (1) S is after the reach day; (2) no index entry (NaN included) is dated before S; (3) at least one raw funding row has a readable day before the reach (the evidence that the walk saw the days from the reach on; a true leading edge has none, which keeps GC1-01). Otherwise it prepends 0.0 for every calendar day `[reach, S-1]` on the input's index unit, keeping the name.
2. `services/job_worker.py`, inside `run_derive_broker_dailies_job` only: `okx_zero_lead` added to the local `from services.broker_dailies import` line, and one gated statement in the `if _marks_refusal is None:` block, immediately before the `try:` that assigns `_applied_marks = apply_marks(`: `if venue == "okx": returns = okx_zero_lead(returns, funding, _marks_in[0].day, _okx_bills_reach_day(_utc_now()))`. The reach is read through `_utc_now()` (the span block's seam the tests freeze), never the wall clock.
3. `tests/test_okx_sparse_first_mark.py` (new): 14 tests, 7 driven + 5 pure + 2 switched probe cases.

## Commits

| Commit | Message |
|--------|---------|
| 26cf06f07 | fix(263-03): a first OKX mark inside the bills reach keeps its row when the reach day has no record |
| 72c8dec12 | test(263-03): the sparse first-mark rule at its edges, and GC1-01 unchanged |
| b698abdb9 | fix(263-03): the sparse first-mark rule covers the switched OKX derive |

(`git rev-list --count` over the plan range also counts `8c3231093`, a one-line `docs(264)` ROADMAP edit committed on this branch by another agent between Task 1 and Task 2; it is not part of this plan.)

## Arms (14 passed)

| Class | Arms | Pins |
|-------|------|------|
| TestSparseFirstMarkKeepsItsRow | S at 60 and 88 days back (strict, value 0.0), S 1 day inside (presence only, 0.0 or the stored value) | the row survives with pre-reach funding and no record in `[reach, S)` |
| TestLeadingEdgeIsUnchanged | no funding before the reach | GC1-01: S's row is still reconciled away |
| TestRecordedDaysAreUnchanged | record on the reach day; first mark before the reach; record before S | each needs no lead (gate 1, gate 2) |
| TestOkxZeroLead (pure) | 5 | one arm per gate (the readable-day guard in gate 3 included) and the lead's shape, unit and name |
| TestSwitchedPathSparseFirstMark | strategy mode, key mode | row written, no csv delete names S, csv and USD segment agree on every day from reach+5 to S |

The mark-step literal: the surviving row at S equals exactly `0.0`. That literal was typed in the tracer arm before the GREEN run and the GREEN run confirmed it. Reason: with no input day before S, `apply_marks` measures the first mark against its own wallet (`r_S` taken as 0.0 because S is absent from the input) and the stored marks carry open profit 0, so its return is 0.0, never the stale stored value.

## Verbatim readings

### Baseline before any edit (`wave-head.txt`)

```
qstats-gate reconciliation: services/metrics.py has 30 text occurrence(s) of 'qs.stats.' vs 11 AST quantstats node(s); the text count includes comments and docstrings, which cannot call anything (phase start: 30 vs 9)
272 passed, 105 warnings in 43.03s
```

### Final wave line (`wave-final.txt`, the plan's wave set including the new module)

```
286 passed, 105 warnings in 28.26s
```

Derive census (`grep -a -l -E 'run_derive_broker_dailies_job|apply_marks|combine_realized_and_funding' tests/test_*.py`): before Task 3's extension `2713 passed, 1 skipped, 341 warnings in 542.23s`; after it (with the 2 probe cases) `2715 passed, 1 skipped, 341 warnings in 296.33s`. The one skip is pre-existing.

### mypy strict (CI command, from `analytics-service/`)

Before (`mypy-head.txt`): `Success: no issues found in 150 source files`
After (each task): `Success: no issues found in 150 source files`

### RED on the 262 code, Task 1 (`red-head-task1.txt`, unmodified services)

```
E       AssertionError: the first mark's stored row was deleted for want of a base
E       assert ('strat-1', '2026-10-02') in {('strat-1', '2026-10-03'): 0.0001, ('strat-1', '2026-10-04'): 9.999000099990002e-05, ...}
tests/test_okx_sparse_first_mark.py:127: AssertionError
FAILED tests/test_okx_sparse_first_mark.py::TestSparseFirstMarkKeepsItsRow::test_the_first_mark_row_survives_with_no_reach_day_record[60]
1 failed in 12.99s
```

By assertion on the first mark row's presence, not a harness error.

### RED on the 262 code, driven arms (`red-head-task2.txt`; both service files replaced by `git show 26cf06f07~1:...`, restored with `cp` from `*.task2`, `cmp` silent for both)

```
E       AssertionError: the first mark's stored row was deleted for want of a base
E       assert ('strat-1', '2026-10-02') in {('strat-1', '2026-10-03'): 0.0001, ...}   (S = today-60)
E       AssertionError: the first mark's stored row was deleted for want of a base
E       assert ('strat-1', '2026-09-04') in {('strat-1', '2026-09-05'): 0.0001, ...}   (S = today-88)
E       AssertionError: assert ('strat-1', '2026-08-31') in {('strat-1', '2026-09-01'): 0.0001, ...}   (S = today-92)
FAILED ...::TestSparseFirstMarkKeepsItsRow::test_the_first_mark_row_survives_with_no_reach_day_record[60]
FAILED ...::TestSparseFirstMarkKeepsItsRow::test_the_first_mark_row_survives_with_no_reach_day_record[88]
FAILED ...::TestSparseFirstMarkKeepsItsRow::test_the_first_mark_row_survives_one_day_inside_the_reach
3 failed, 4 passed, 5 deselected in 57.15s
```

The pure class was deselected (it needs the new helper; the test module reaches the helper through `import services.broker_dailies as broker_dailies` so the module still imports on the 262 code). The plan predicted two strict cases RED; the third, the 1-day-inside presence arm, is also RED on the 262 code (262 deletes S there too), which is consistent: it asserts presence only and was not weakened. The leading-edge, reach-day-record, first-mark-before-reach and record-before-S arms passed (4 passed), as predicted.

## PROOF-01: N1 to N4

Each neuter was applied ALONE to a copy of the committed file after a byte backup (`<file>.nK`), the named files were run, the file was restored with `cp` from the backup, `cmp` printed nothing (silent), and the file was rerun GREEN.

### N1: the call (gate false: `if False and venue == "okx" and _unit_switch is None:`)

```
-                if venue == "okx" and _unit_switch is None:
+                if False and venue == "okx" and _unit_switch is None:
E       AssertionError: the first mark's stored row was deleted for want of a base   (S = today-60)
E       AssertionError: the first mark's stored row was deleted for want of a base   (S = today-88)
E       AssertionError: assert ('strat-1', '2026-08-31') in {...}                    (S = today-92)
FAILED ...::TestSparseFirstMarkKeepsItsRow::test_the_first_mark_row_survives_with_no_reach_day_record[60]
FAILED ...::TestSparseFirstMarkKeepsItsRow::test_the_first_mark_row_survives_with_no_reach_day_record[88]
FAILED ...::TestSparseFirstMarkKeepsItsRow::test_the_first_mark_row_survives_one_day_inside_the_reach
3 failed, 9 passed in 87.51s (0:01:27)
```
Restore: `cp job_worker.py.N1 services/job_worker.py`; `cmp` silent. GREEN: `12 passed in 62.44s (0:01:02)`. Predicted RED: every sparse case. Observed exactly those three.

### N2: gate 3 (delete the funding-before-the-reach condition in `okx_zero_lead`)

```
E       AssertionError: assert ('strat-1', '2026-10-02') not in {('strat-1', '2026-10-02'): 0.0, ('strat-1', '2026-08-30'): 0.0, ...}
E       AssertionError: Series are different
E       Series length are different
E       [left]:  5, DatetimeIndex(['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08'], ...)
E       [right]: 1, DatetimeIndex(['2026-09-08'], ...)
E       AssertionError: the marked era holds a stale row, or lost the day this derive measured
FAILED tests/test_okx_sparse_first_mark.py::TestLeadingEdgeIsUnchanged::test_no_funding_before_the_reach_still_clears_the_first_mark_row
FAILED tests/test_okx_sparse_first_mark.py::TestOkxZeroLead::test_unchanged_when_no_funding_row_predates_the_reach
FAILED tests/test_tiny_base_reconcile.py::test_key_leading_edge_stale_rows_are_deleted
FAILED tests/test_tiny_base_reconcile.py::test_strategy_leading_edge_stale_rows_are_deleted
FAILED tests/test_tiny_base_reconcile.py::test_key_under_two_measured_days_clears_the_marked_era
5 failed, 16 passed in 60.04s (0:01:00)
```
Restore: `cp` from `broker_dailies.py.N2`; `cmp` silent. GREEN: `21 passed, 3 warnings in 64.39s (0:01:04)`. Predicted RED: the leading-edge arm, its pure arm and the three GC1-01 arms. Observed exactly those five.

### N3: gate 2 (delete the no-input-day-before-S condition)

```
E           ValueError: apply_marks: returns index holds a repeated day
E           ValueError: apply_marks: returns index holds a repeated day
E       AssertionError: Series are different   (test_unchanged_when_a_real_input_day_precedes_the_first_mark)
E       AssertionError: Series are different   (test_unchanged_when_a_nan_input_day_precedes_the_first_mark)
FAILED ...::TestRecordedDaysAreUnchanged::test_a_funding_record_on_the_reach_day_needs_no_lead
FAILED ...::TestRecordedDaysAreUnchanged::test_a_record_before_the_first_mark_adds_no_zero_day
FAILED ...::TestOkxZeroLead::test_unchanged_when_a_real_input_day_precedes_the_first_mark
FAILED ...::TestOkxZeroLead::test_unchanged_when_a_nan_input_day_precedes_the_first_mark
4 failed, 8 passed in 62.07s (0:01:02)
```
Restore: `cp` from `broker_dailies.py.N3`; `cmp` silent. GREEN: `12 passed in 54.17s`. Predicted RED: the record-before-S arm and its pure arm. Observed those plus two more: the reach-day-record arm (its funding record on the reach day is also an input day before S, so the dense lead overlaps it) and the NaN pure arm (the plan's gate list names NaN under gate 2). **Finding to read, not a weakening:** the two driven arms go RED through a raised `ValueError: apply_marks: returns index holds a repeated day` out of the derive, not through their own assertions, because a lead over an existing input day always duplicates that day. The real dispatcher would classify that exception; the arm's purpose (a lead over real days is refused by the gate) is proven by the raise appearing only without the gate.

### N4: the switched-path condition restored (`if venue == "okx" and _unit_switch is None:` in the extended code)

```
E       AssertionError: the first mark's row was not written on the switched derive
E       assert '2026-11-01' in {'2026-11-02': 0.0001, '2026-11-03': 9.999000099990002e-05, ...}
E       AssertionError: the first mark's row was not written on the switched derive
E       assert '2026-11-01' in {'2026-11-02': 0.0001, '2026-11-03': 9.999000099990002e-05, ...}
FAILED ...::TestSwitchedPathSparseFirstMark::test_the_first_mark_row_survives_on_the_switched_derive[False]
FAILED ...::TestSwitchedPathSparseFirstMark::test_the_first_mark_row_survives_on_the_switched_derive[True]
2 failed, 12 passed in 20.63s
```
Restore: `cp` from `job_worker.py.N4`; `cmp` silent. GREEN: `14 passed in 15.97s`. Predicted RED: both switched probe arms. Observed exactly those two.

Every arm went RED as predicted except the extras named above; no arm was weakened.

## Switched-path probe: the branch taken is EXTENSION

The probe (`run_switched_derive`, founder-shaped bills with their first bill at day -18, a single funding row 113 days back, closes from 100 days back, the key's stored USD marks daily from S = day -30 to day -15, in strategy and key mode):

- On the post-Task-2 code (`switched-probe-post-t2.txt`) and on the 262 code (`switched-probe-262.txt`) both modes were RED by assertion:
  ```
  E       AssertionError: the first mark's row was not written on the switched derive
  E       assert '2026-11-01' in {'2026-11-02': 0.0001, '2026-11-03': 9.999000099990002e-05, ...}
  FAILED ...::TestSwitchedPathSparseFirstMark::test_the_first_mark_row_survives_on_the_switched_derive[False]
  FAILED ...::TestSwitchedPathSparseFirstMark::test_the_first_mark_row_survives_on_the_switched_derive[True]
  2 failed, 12 deselected
  ```
  An exploratory run also showed the reconcile delete `in:date: ['<S>']` in both modes (S's stored row deleted).
- Extension: the call's gate changed from `venue == "okx" and _unit_switch is None` to `venue == "okx"`, with the comment updated. The two Phase 261 hunks are untouched: the acceptance grep over the whole `job_worker.py` diff against the merge base (`_read_stored_unit_segments|_key_binding|_unit_segments_payload|_book_switched_series|_switched_key_usd` on `+`/`-` lines) prints 0.
- After the extension: 14 passed. Both modes write S's row, no csv delete names it, and the USD segment (`unit_segments.segments[0].returns`; strategy mode from the `strategy_analytics` prestamp, key mode from the `key_inputs:` payload) equals the csv rows on every day from reach+5 to S (`abs=1e-12`), so the planning reading holds: the USD segment is built from the final headline after the marks, so a lead added at the seam reaches csv and segment alike. No STOP condition arose.
- N4 above proves the probe fails without the extension.

`TestSwitchedDeriveKeepsPreReachRows`, `test_okx_unit_switch_derive.py` and the rest of the wave set stayed green after the extension.

## Known limits

1. The zero lead is not applied to the composite member: a bounded OKX composite member whose first mark lies inside the reach with no record before it still loses that mark's base. Booked as `[263-COMPOSITE-SPARSE-FIRST-MARK]` in `TODOS.md` by 263-02 (trigger "the first OKX composite member", CONTEXT "SC-3 coverage"). This plan did not edit `TODOS.md`.
2. The key-mode under-two-day exit names `covered_from` without the OKX reach adjustment the main path has (RESEARCH open question 4). Recorded for the reviewer, below MEDIUM, not booked.

## Deviations from Plan

None to the production design. Notes that are not deviations:

- **Test-module import form.** The pure arms call `broker_dailies.okx_zero_lead(...)` through `import services.broker_dailies as broker_dailies` rather than `from services.broker_dailies import okx_zero_lead`, so the module still imports on the 262 code and the driven classes can be run there for the RED capture (the plan's step 1 only says the pure class cannot run there).
- **Comment placement.** The call's comment sits above the `if` rather than between the `if` and the statement, so the acceptance grep (`-B3` finds `venue == "okx"`) holds.
- **RED capture counts.** `red-head-task2.txt` shows 3 failed rather than the predicted 2 (the 1-day-inside presence arm is also RED on 262 code); N3 reddened two extra arms (see above).
- **Foreign commit.** `8c3231093` (a `docs(264)` ROADMAP line) landed on this branch during the plan; it is not this plan's and touches no code.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or trust-boundary file access. T-263-13 (N2), T-263-14 (N1), T-263-15 (N3), T-263-16 (the call reads `_okx_bills_reach_day(_utc_now())`, pinned by the acceptance grep; N2 reddens the three GC1-01 arms only with this clock) and T-263-27 (the switched probe, csv/segment agreement, N4) are each proven able to fail above.

## Self-Check: PASSED

- `analytics-service/tests/test_okx_sparse_first_mark.py` exists; `def okx_zero_lead` occurs once in `analytics-service/services/broker_dailies.py`; the call line occurs once as non-comment code in `analytics-service/services/job_worker.py`.
- Commits 26cf06f07, 72c8dec12, b698abdb9 are ancestors of HEAD; no file deletions in any of them.
- Acceptance greps: shared harnesses and the switched harness `git diff --quiet` against the merge base exit 0; no CHANGELOG/VERSION/package.json in the diff (0); the Phase 261 symbol grep prints 0; the OKX gate grep prints 1.
- Module: 14 passed (7 driven, 5 pure, 2 switched); mypy strict clean (150 files); derive census 2715 passed, 1 skipped.
- STATE.md and ROADMAP.md were not modified by this plan.
