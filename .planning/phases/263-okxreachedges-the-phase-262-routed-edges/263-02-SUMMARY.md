---
phase: 263-okxreachedges-the-phase-262-routed-edges
plan: 02
subsystem: analytics-service
tags: [okx, composite, stitch, csv_daily_returns, reach, reconcile]
status: complete

requires:
  - phase: 262-okxreachguard
    provides: "_okx_bills_reach_day and the combine_realized_and_funding realized_reach_start guard"
provides:
  - "An OKX composite member is bounded by the bills reach (SC-2)"
  - "The composite csv persist deletes no stored row dated before the reach when an OKX member is present (SC-2)"
  - "Two MEDIUM trigger-gated TODOS.md entries for the composite residual limits"
affects: [263-03, 263-04, 263-05, 263-07]

actuals:
  tokens: 5850     # chars/4 over the realized diff (git diff of analytics-service and TODOS.md, 23400 chars)
  tasks: 2
  commits: 3
plan_head_before: 912250b35c3d2af709522410b34342155355acef
plan_head_after: 967e7be19aaf61efea7f6afdbf2a3a3c729f7dec
commits: 3

tech-stack:
  added: []
  patterns:
    - "A private stateful csv fake honouring eq, lt, gt, gte, lte, in_ (the shared stitch fake ignores range filters)"

key-files:
  created:
    - analytics-service/tests/test_okx_composite_reach.py
  modified:
    - analytics-service/services/job_worker.py
    - TODOS.md

key-decisions:
  - "The floor is computed from `venues`, which includes degraded members, so a degraded OKX member's stored pre-reach rows are kept too"
  - "Arm A reads the payload only, so neutering the floor leaves it GREEN and the bound is isolated"

requirements-completed: []
---

# Phase 263 Plan 02: OKX composite member bound and preserve Summary

An OKX composite member passes `realized_reach_start=_okx_bills_reach_day(_now_utc)` to the combiner, and the composite persist floors all three `csv_daily_returns` deletes at that reach when an OKX member is present, so a stored pre-reach row survives and no funding-only day before the reach is written.

## What shipped

Two hunks in `analytics-service/services/job_worker.py`, by symbol:

1. `_reconstruct_ccxt_member`: one added keyword on its `combine_realized_and_funding` call, `realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None` (Bybit and Binance pass None).
2. `run_stitch_composite_job` csv persist: `_okx_floor: str | None = _okx_bills_reach_day(datetime.now(timezone.utc)) if "okx" in venues else None`, assigned before the upserts and threaded into `_reconcile_full_delete` as a default-bound `floor` parameter. The `lt` statement is skipped when `first_day` is not after the floor and otherwise carries `.gte("date", floor)`; the `gt` statement carries `.gte("date", floor)`; the gap day list is filtered to days at or after the floor before batching. Rows the payload carries are still upserted whatever their date. With no OKX member `_okx_floor is None` and the F5(a) wholesale reconcile is unchanged.

No Phase 261 symbol and nothing in `run_derive_broker_dailies_job` was touched. No shared test harness was edited (verified: `git diff` against the merge base on the three shared harness files exits 0). No CHANGELOG, VERSION or package.json change.

## Commits

| Commit | Message |
|--------|---------|
| 1c03232df | fix(263-02): an OKX composite member is bounded by the bills reach and keeps its stored pre-reach rows |
| ed6d44f0e | test(263-02): every composite delete is floored at the reach when an OKX member is present |
| 967e7be19 | docs(263-02): book the composite member's two residual limits |

## Arms (5 passed)

| Arm | Class | Pins |
|-----|-------|------|
| B (tracer) | TestOkxMemberKeepsPreReachRows | stored rows at today-103 and today-100 unchanged, no upserted day before today-93 (the `lt` delete and the bound) |
| A | TestOkxMemberIsBoundedByTheReach | payload carries no day before the reach (payload only) |
| C | TestGapDeleteIsFlooredAtTheReach | pre-reach in-span gap day survives, a gap day inside the reach is still deleted |
| E | TestGtDeleteIsFlooredAtTheReach | a row after the payload's last day and before the reach survives |
| D | TestNonOkxCompositeKeepsTheWholesaleReconcile | a Deribit-only composite still deletes a row before its first day (F5(a)) |

**Arm E member outcome: the OKX member whose window lies wholly before the reach is KEPT EMPTY, not degraded.** `degraded_members` was absent from the persisted data quality flags (read as `None` from the headline row) and the job ended DONE; the member contributes no day, and the stitch did not refuse the composite, so the filter-recording fallback was not needed. The arm asserts the surviving stored row only, not the degrade state.

## Verbatim readings

### Baseline before any edit (`wave-head.txt`, the pre-existing wave set without the new module)

```
qstats-gate reconciliation: services/metrics.py has 30 text occurrence(s) of 'qs.stats.' vs 11 AST quantstats node(s); the text count includes comments and docstrings, which cannot call anything (phase start: 30 vs 9)
244 passed, 75 warnings in 31.30s
```

### Final wave line (the plan's wave set including `test_okx_composite_reach.py`)

```
249 passed, 87 warnings in 37.26s
```

Stitch census (`grep -a -l -E 'run_stitch_composite_job|_reconstruct_ccxt_member' tests/test_*.py`, 18 files): `682 passed, 167 warnings in 81.01s`.
TODOS.md-reading vitest files (8 files): `Test Files  8 passed (8)`, `Tests  338 passed (338)`.

### mypy strict (CI command, from `analytics-service/`)

Before: `Success: no issues found in 150 source files`
After: `Success: no issues found in 150 source files`

### RED on the 262 code, Task 1 (`red-head-task1.txt`, unmodified `job_worker.py`)

```
E       AssertionError: assert 5.134788189987163e-05 == 0.0123
E        +  where 5.134788189987163e-05 = <built-in method get of dict object at 0x11e7b1380>('2026-08-20')
E        +    and   '2026-08-20' = _day(103)
FAILED tests/test_okx_composite_reach.py::TestOkxMemberKeepsPreReachRows::test_a_stored_row_before_the_reach_survives_and_no_funding_only_day_is_written
1 failed in 19.02s
```

The stored row at today-103 was overwritten with a funding-only value (about 5e-05). It fails by assertion on a stored row's value, not on a harness error.

### RED on the 262 code, all arms (`red-head-task2.txt`; `job_worker.py` replaced by `git show 1c03232df~1:...`, restored from `job_worker.py.task2` with `cp`, `cmp` silent)

```
E       AssertionError: assert 5.134788189987163e-05 == 0.0123
tests/test_okx_composite_reach.py:276: AssertionError
E       AssertionError: assert '2026-08-10' >= '2026-08-30'
tests/test_okx_composite_reach.py:297: AssertionError
E       AssertionError: a pre-reach gap day must survive unchanged
tests/test_okx_composite_reach.py:322: AssertionError
E       AssertionError: assert 0.0 == 0.0123
tests/test_okx_composite_reach.py:344: AssertionError
FAILED ...::TestOkxMemberKeepsPreReachRows::test_a_stored_row_before_the_reach_survives_and_no_funding_only_day_is_written
FAILED ...::TestOkxMemberIsBoundedByTheReach::test_no_member_day_before_the_reach_is_built_from_funding_alone
FAILED ...::TestGapDeleteIsFlooredAtTheReach::test_a_gap_day_before_the_reach_survives_and_one_after_it_is_still_deleted
FAILED ...::TestGtDeleteIsFlooredAtTheReach::test_a_row_after_the_last_payload_day_and_before_the_reach_survives
4 failed, 1 passed, 6 warnings in 13.95s
```

A, B, C and E RED by `AssertionError`; D GREEN (the guard arm), as predicted.

## PROOF-01: N1 to N5

Each neuter was applied ALONE to a copy of the committed `job_worker.py` after a byte backup (`job_worker.py.nK`), the module was run, then the file was restored with `cp` from the backup, `cmp` was silent, and the module was rerun GREEN. Each of the five restores printed no `cmp` output (the `&& echo` after it fired), and the final `job_worker.py` equals HEAD (`git diff --quiet HEAD -- services/job_worker.py` exits 0).

### N1: the bound (delete the member's `realized_reach_start` kwarg line, second occurrence)

RED output:
```
E       AssertionError: assert 5.134788189987163e-05 == 0.0123
E       AssertionError: assert '2026-08-10' >= '2026-08-30'
E       AssertionError: a gap day inside the reach is still reconciled away
E       AssertionError: assert 0.0 == 0.0123
FAILED ...::TestOkxMemberKeepsPreReachRows::test_a_stored_row_before_the_reach_survives_and_no_funding_only_day_is_written
FAILED ...::TestOkxMemberIsBoundedByTheReach::test_no_member_day_before_the_reach_is_built_from_funding_alone
FAILED ...::TestGapDeleteIsFlooredAtTheReach::test_a_gap_day_before_the_reach_survives_and_one_after_it_is_still_deleted
FAILED ...::TestGtDeleteIsFlooredAtTheReach::test_a_row_after_the_last_payload_day_and_before_the_reach_survives
4 failed, 1 passed, 6 warnings in 13.33s
```
Restore: `cp job_worker.py.N1 services/job_worker.py`; `cmp` silent. GREEN: `5 passed, 12 warnings in 15.72s`.
Predicted RED: A, B, with C and E possible. Observed: A, B, C, E (the unbounded member covers today-90 in C and its own window in E), D GREEN.

### N2: the floor (the floor expression replaced by `None`)

RED output:
```
E       AssertionError: assert None == 0.0123
E       AssertionError: a pre-reach gap day must survive unchanged
E       AssertionError: assert None == 0.0123
FAILED ...::TestOkxMemberKeepsPreReachRows::test_a_stored_row_before_the_reach_survives_and_no_funding_only_day_is_written
FAILED ...::TestGapDeleteIsFlooredAtTheReach::test_a_gap_day_before_the_reach_survives_and_one_after_it_is_still_deleted
FAILED ...::TestGtDeleteIsFlooredAtTheReach::test_a_row_after_the_last_payload_day_and_before_the_reach_survives
3 failed, 2 passed, 12 warnings in 38.32s
```
Restore: `cp` from `job_worker.py.N2`; `cmp` silent. GREEN: `5 passed, 12 warnings in 20.13s`.
Predicted RED: B, C, E with A GREEN. Observed exactly that (A and D passed).

### N3: the gap filter (remove only the two lines filtering `_gap_days`)

RED output:
```
E       AssertionError: a pre-reach gap day must survive unchanged
FAILED ...::TestGapDeleteIsFlooredAtTheReach::test_a_gap_day_before_the_reach_survives_and_one_after_it_is_still_deleted
1 failed, 4 passed, 12 warnings in 12.24s
```
Restore: `cp` from `job_worker.py.N3`; `cmp` silent. GREEN: `5 passed, 12 warnings in 14.68s`. Predicted RED: C. Observed: C only.

### N4: the `lt` handling (first statement of `_reconcile_full_delete` back to its unconditional form)

RED output:
```
E       AssertionError: assert None == 0.0123
FAILED ...::TestOkxMemberKeepsPreReachRows::test_a_stored_row_before_the_reach_survives_and_no_funding_only_day_is_written
1 failed, 4 passed, 12 warnings in 13.89s
```
Restore: `cp` from `job_worker.py.N4`; `cmp` silent. GREEN: `5 passed, 12 warnings in 13.06s`. Predicted RED: B. Observed: B only.

### N5: the OKX gating (floor computed whatever the venues)

RED output:
```
E       AssertionError: F5(a): the wholesale reconcile still deletes it
FAILED ...::TestNonOkxCompositeKeepsTheWholesaleReconcile::test_a_stored_row_before_a_deribit_only_composites_first_day_is_deleted
1 failed, 4 passed, 12 warnings in 14.73s
```
Restore: `cp` from `job_worker.py.N5`; `cmp` silent. GREEN: the final full wave run (`249 passed`) and the module's `5 passed` after restore. Predicted RED: D. Observed: D only.

Every arm went RED as predicted (N1 additionally reddened C and E, which the plan allowed). No arm was weakened.

## TODOS.md

Two MEDIUM entries were booked in the `## TRIGGER-GATED` section under a new `### Phase 263 (OKXREACHEDGES) — routed items` block, trigger "the first OKX composite member" (CONTEXT "Residual limits"), owner "a follow-up phase":

- `[263-COMPOSITE-SPARSE-FIRST-MARK]` (0.017): SC-3's zero lead is applied on the single-key derive only; a bounded OKX composite member whose first mark lies inside the reach with no record before it loses that mark's base.
- `[263-COMPOSITE-HEADLINE-PREREACH-ROWS]` (0.018): the composite headline reads the in-memory stitched series while the preserved pre-reach rows sit outside it, so headline and stored series differ on those days.

TODOS.md lost no line (`grep -a -c -E '^-[^-]'` over its diff against the merge base prints 0) and both headlines match the plan's acceptance grep (2). **`[186-COMPOSITE-MEMBER-READ-GAPS]` stays open**; this plan does not close it. The ship's CHANGELOG entry names both new ids.

## Deviations from Plan

None. The plan executed as written. Two notes that are not deviations:

- The one-member OKX composite was accepted by the stitch, so the tracer and arm A use a single OKX member and no Deribit helper member was needed.
- Arm E's OKX member is kept empty (see above), so the filter-recording fallback was not used.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or trust-boundary file access; the change narrows deletes on an existing table. Threat register mitigations T-263-09 (arms B, C, E; N2, N3, N4), T-263-10 (arm A; N1) and T-263-11 (arm D; N5) are each proven able to fail above.

## Self-Check: PASSED

- `analytics-service/tests/test_okx_composite_reach.py` exists; `analytics-service/services/job_worker.py` carries `_okx_floor` (4 non-comment occurrences) and 2 `realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None` lines.
- Commits 1c03232df, ed6d44f0e, 967e7be19 are ancestors of HEAD; no unexpected file deletions in any of them.
- STATE.md and ROADMAP.md were not modified by this plan.
