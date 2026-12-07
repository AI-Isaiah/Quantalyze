---
phase: 261-unitswitchedges-the-phase-256-unit-switch-survivors-re-point
plan: 05
subsystem: analytics-service
tags: [unit-switch, r3-07, r3-04, r3-05, estimate-from-holdings, builder]
requires:
  - phase: 256-okxunitswitch
    provides: "build_switched_series, the early (mark-anchored) run and the R2-02 withholding"
provides:
  - "SwitchedSeries.estimated_days and SwitchedSeries.mixed_from_day (defaulted fields)"
  - "build_switched_series keyword inputs coin_value_by_eod, flow_instants, usd_marks_read_at (Phase 256 defaults)"
  - "the R3-07 estimate U_d = qty(d-1) x (close_d - close_{d-1}) on the rebuilt run, all or nothing"
  - "meta['mixed_days_unvalued'] with complete_with_warnings on the no-estimate fallback"
  - "R3-04: the first-mark day on a mixed day is withheld when the run is not estimated"
  - "R3-05: the flow moved into the first mark counts on the mark day in the early run"
affects: [261-06, 261-07]
status: complete
actuals:
  tokens: 8300
  tasks: 3
  commits: 3
plan_head_before: 9b89c7a7c96645d351ba1183c5e4a6a1cc9d5626
plan_head_after: 85f0cf0d18637517106df2d91b303522cc38bd80
key-files:
  created:
    - analytics-service/tests/test_unit_switch_edges.py
  modified:
    - analytics-service/services/unit_switch_series.py
    - analytics-service/tests/test_unit_switch_series.py
decisions:
  - "The rebuilt run is the run anchored at estimate_horizon (first_mark when there is one, else S); its span days are that run's OWN index days in (mixed_from_day, horizon], so the estimate never creates a day (Phase 262 invariant)."
  - "R3-04 needs no separate cut: the early run's span ends AT first_mark, so withholding the span in the non-estimated regime already withholds the mark day. The Phase 256 expression stays, under 'not estimate_regime', where it yields nothing."
  - "The estimate is added to a COPY of the run's P&L dict; split is never mutated (pinned), so key-mode day P&L cannot carry U_d. job_worker.py and _switched_key_usd are untouched."
  - "coin_value_by_eod is keyed by the END-of-day ISO day (the shape end_of_day_holdings_from_rows produces), so the derive hands it over without a second shift."
---

# Phase 261 Plan 05: the builder's three money-math survivors (R3-07, R3-04, R3-05)

`build_switched_series` now estimates the unbooked coin move on the mixed days from the daily holdings when no mark precedes the move, withholds a first mark that sits on a mixed day when it cannot, and counts a flow that `apply_marks` moves into the first mark on that mark's day in the early run. Plans 06 and 07 wire the inputs from the derive; the builder stays pure.

## What was built

- `services/unit_switch_series.py` only (production): `SwitchedSeries` gains `estimated_days: tuple[str, ...] = ()` and `mixed_from_day: str | None = None`; `build_switched_series` gains `coin_value_by_eod`, `flow_instants`, `usd_marks_read_at`, all keyword-only with Phase 256 defaults. Inside `if usd_has_history:` the early run's funding and flows became named locals (`early_funding`, `early_flows`), the concat moved after the estimate, and the two named assignments `estimate_regime` and `estimate_horizon` plus `estimate_on_early` drive the estimate, the widened withholding and the `mixed_days_unvalued` flag. The R2-02 docstring paragraph is extended with the R3-07, R3-04 and R3-05 rules and the meaning of the new inputs. Not touched: the coin segment, `_convert_across_holes`, `_merge_meta`, the funding/flows split loops (the Phase 262 bound), the headline concat rule, `unpriced_days`' formula.
- `tests/test_unit_switch_edges.py` (new, 16 tests): the 256 round-3 fixture with its own `_r3_true_nav` oracle (and `_r305_true_nav` for the deposit scenario); every expected return is computed from the scenario, never from the builder.
- `tests/test_unit_switch_series.py`: one builder test re-asserted on purpose (below).

## Commits

- `b2a82fcbc` feat(261-05): estimate from holdings or withhold and flag (R3-07, R3-04), the builder change, the Task 1 arms and the re-asserted builder test
- `c609703df` test(261-05): first mark on a mixed day, snapshot-drift oracle, no created day, founder shape
- `85f0cf0d1` feat(261-05): the moved flow counts on the first mark day in the early run (R3-05), with its arms

## PROOF-01 (verbatim)

Gate proof is by assertion. Arms that need a new input fail on the Phase 256 signature with `TypeError` (recorded, not the gate); the named neuters N1, N2, N3 are the gate proof for those.

### The defects on the Phase 256 code (scratch script, real builder, real `apply_marks`, same oracle)

```
R3-07 no marks 11-10: builder +0.97523 % oracle +1.04167 %
R3-04 marks from 11-17, 11-17: builder +0.00000 % oracle +1.26279 %
R3-05 deposit, 2026-11-06: builder +1.03093 % oracle +1.08696 %
R3-05 deposit, 2026-11-07: builder +1.02041 % oracle +1.07527 %
```

### Task 1 arms on the code before the change (RED by signature and by assertion)

```
E   TypeError: build_switched_series() got an unexpected keyword argument 'coin_value_by_eod'
E   AssertionError: assert None is True
tests/test_unit_switch_edges.py:171: AssertionError: assert None is True
FAILED test_estimate_no_marks_every_usd_day_equals_the_true_return
FAILED test_estimate_needs_every_span_day_and_otherwise_withholds_the_run_and_flags_it[no_coin_values_at_all]
FAILED test_estimate_needs_every_span_day_and_otherwise_withholds_the_run_and_flags_it[the_end_of_11_17_missing]
FAILED test_estimate_needs_every_span_day_and_otherwise_withholds_the_run_and_flags_it[the_close_of_11_16_missing]
FAILED test_estimate_reads_a_present_day_without_the_coin_as_a_zero_holding
FAILED test_estimate_never_mutates_the_booked_split
6 failed in 11.38s
```

The `no_coin_values_at_all` arm runs on the Phase 256 signature and is RED by `AssertionError` on the flag (`result.meta.get("mixed_days_unvalued") is True` reads `None`). The other five fail by `TypeError` on the missing keyword.

### Task 3 arms on the Task 2 code (RED by assertion before the move was added)

```
E   AssertionError: 2026-11-06
tests/test_unit_switch_edges.py:454: AssertionError: 2026-11-06
FAILED test_deposit_before_first_mark_counts_on_the_mark_day_in_the_early_run
FAILED test_deposit_before_first_mark_on_s_counts_on_s
2 failed, 2 passed, 12 deselected in 11.23s
```

### N2: the R3-04 cut back to `< first_mark` (edit: `withheld_usd_days = tuple(d for d in span_days if not estimate_on_early or d < estimate_horizon)`)

```
E   AssertionError: assert ('2026-11-15', '2026-11-16') == ('2026-11-15'... '2026-11-17')
FAILED test_first_mark_on_a_mixed_day_not_estimated_withholds_the_mark_day_and_the_next_mark_chains
1 failed, 11 deselected in 11.05s
cmp silent (restored)
1 passed, 11 deselected in 10.90s
```

### N1: every span day forced to fail (edit: `value = None` in place of the `coin_value_by_eod` lookup)

```
E   AssertionError: 2026-11-06
tests/test_unit_switch_edges.py:136: AssertionError: 2026-11-06
E   AssertionError: 2026-11-06
tests/test_unit_switch_edges.py:243: AssertionError: 2026-11-06
FAILED test_estimate_no_marks_every_usd_day_equals_the_true_return
FAILED test_first_mark_on_a_mixed_day_estimated_regime_equals_the_true_return
2 failed, 10 deselected in 11.37s
cmp silent (restored)
2 passed, 10 deselected in 11.21s
```

### N3: the moved flow dropped (edit: the `early_flows.append(ExternalFlow(first_mark, moved_in))` line replaced by `pass`)

```
E   AssertionError: 2026-11-06
tests/test_unit_switch_edges.py:454: AssertionError: 2026-11-06
FAILED test_deposit_before_first_mark_counts_on_the_mark_day_in_the_early_run
FAILED test_deposit_before_first_mark_on_s_counts_on_s
2 failed, 14 deselected in 16.41s
cmp silent (restored)
4 passed, 12 deselected in 13.51s
```

Each neuter was taken from a byte backup (`cp`), restored with `cp`, and `cmp` was silent before the GREEN re-run.

## Verification

- `tests/test_unit_switch_edges.py`: 16 passed (`-k deposit_before_first_mark`: exactly 4 passed).
- Unit-switch census (`test_unit_switch`, `test_unit_switch_series`, `test_unit_switch_edges`, `test_okx_unit_switch_derive`, `_key_mode`, `_readers`, `_fetch`, `test_okx_reach_guard`, plus `test_unit_switch_founder_pin`): `247 passed, 7 warnings`. Baseline for `test_unit_switch_series.py` before this plan: `34 passed`. The founder pin stayed GREEN and was not edited.
- CI mypy strict command: `Success: no issues found in 150 source files`. `ruff check` on the three files: all checks passed.
- `unpriced = list(coin.unpriced_days)` in `services/job_worker.py` still occurs once: the key-mode fallback is untouched. `job_worker.py` shows no diff from this plan.

## Deviations from Plan

### The re-asserted builder test, and why RESEARCH missed it

**1. [Planned, recorded per the plan] `test_marks_that_begin_inside_the_mixed_days_withhold_only_the_days_before_them` re-asserted.**
RESEARCH said the existing builder tests stay valid; that is wrong for this one, because it pinned the R3-04 defect itself (11-17, the first-mark day on a mixed day, finite and read as 0 %). Renamed `test_marks_that_begin_inside_the_mixed_days_withhold_the_days_through_the_first_mark`, now asserting 11-15, 11-16 and 11-17 NaN and `unpriced_days == (11-15, 11-16, 11-17)`, with the dated comment. It changes in Task 1 because the withheld set is the early run's span, which ends at the first mark. RESEARCH checked the derive-side tests that the holdings wiring flips (Pitfall 1) but not the builder suite's no-holdings arms, which land on the non-estimated regime where R3-04 now applies.

### Auto-fixed Issues

None.

### Notes on plan criteria

- The acceptance line "`git diff --name-only $(git merge-base HEAD origin/main) -- analytics-service/services` prints 1" cannot hold on this branch: the base also carries `analytics_runner.py`, `job_worker.py` and `nav_twr.py` from plans 01 to 04. Measured against this plan's own base, the only services file changed is `unit_switch_series.py` (`git diff --name-only 9b89c7a7c..HEAD -- analytics-service/services`).
- The plan's `estimate_on_early = first_mark is not None and estimate_horizon == first_mark` is written as is; the target selection adds `and early is not None` for mypy narrowing only.
- `ruff`-clean test imports: the helper imports named in the plan that the arms did not use were left out.

## Known limits (recorded, not fixed)

- The estimate is approximate by the coin's move between a day's close and the holdings snapshot (taken around 01:00Z, valued at its own price). The snapshot-drift arm pins that approximation exactly (0.2 % drift gives levels lower by `0.002 x qty x (close(20) - close(max(e, 14)))`).
- The estimate is all or nothing per run; one missing value or close withholds the whole span and raises `mixed_days_unvalued`. Key mode, in that fallback, stays as Phase 256 left it (RE-RULED 2026-12-01).

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema; the plan changes a pure function.

## Self-Check: PASSED

- FOUND: `analytics-service/tests/test_unit_switch_edges.py`, `analytics-service/services/unit_switch_series.py`, `analytics-service/tests/test_unit_switch_series.py`
- FOUND commits: `b2a82fcbc`, `c609703df`, `85f0cf0d1` (ancestors of HEAD)
