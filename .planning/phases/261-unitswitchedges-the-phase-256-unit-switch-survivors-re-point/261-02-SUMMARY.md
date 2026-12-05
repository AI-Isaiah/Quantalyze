---
phase: 261-unitswitchedges-the-phase-256-unit-switch-survivors-re-point
plan: 02
subsystem: analytics
tags: [nav-twr, guard-keys, data-quality-flags, r3-07, pytest, mypy]
requires:
  - phase: 188-tinybase
    provides: the NAV_TWR_GUARD_KEYS registry and the lift/prestamp/bridge loops that iterate it
provides:
  - "mixed_days_unvalued as a declared NAV_TWR_GUARD_KEYS member (the R3-07 fallback warning the builder in plan 05 sets)"
affects: [261-05, 261-06]
status: complete
actuals:
  tokens: 5500
  tasks: 2
  commits: 1
plan_head_before: 20585f1f0ba4e3bf96ac7bf344cc1c601ca20420
plan_head_after: d1f6367739f696adaffbce5e20ff3bdd16542214
key-files:
  created:
    - analytics-service/tests/test_mixed_days_unvalued_flag.py
  modified:
    - analytics-service/services/nav_twr.py
    - analytics-service/services/analytics_runner.py
    - analytics-service/tests/test_nav_twr.py
    - analytics-service/tests/test_tiny_base_realized.py
decisions:
  - "The entry goes LAST in NAV_TWR_GUARD_KEYS (newest last, the 188 D-02 precedent), so the order pin in test_tiny_base_realized.py moves to [-2:] instead of inserting before tiny_base_guard."
  - "No TS change and no headline-basis.ts GUARD_FLAGS entry: the flag is not a chain break and CONTEXT R3-07 names no new viewer copy."
---

# Phase 261 Plan 02: mixed_days_unvalued guard flag Summary

`mixed_days_unvalued` is now the eleventh member of `NAV_TWR_GUARD_KEYS`, declared as a bool in `NavTWRMeta` and `DataQualityFlags`, so a pre-stamped flag is published by the CSV runner and promotes the row to `complete_with_warnings` through the existing loops (derive prestamp, runner lift, composite bridge).

## What was built

- `services/nav_twr.py`: `"mixed_days_unvalued"` appended last to `NAV_TWR_GUARD_KEYS` under a dated `# 261 R3-07:` comment; `mixed_days_unvalued: bool` declared in `NavTWRMeta` after `tiny_base_day_pnl` (bool only, no amount, T-73-02).
- `services/analytics_runner.py`: `mixed_days_unvalued: bool` declared in `DataQualityFlags` after `tiny_base_guard`, which keeps the lift loop's variable key legal under mypy strict. Nothing else (the lift loop already iterates the tuple).
- `tests/test_mixed_days_unvalued_flag.py` (new, 3 tests): promotion through the real `run_csv_strategy_analytics` harness (`_PRESTAMP`, `_rows`, `_run` imported by name from `tests/test_nav_marks_runner.py`), a control that the same rows stay `complete` without the flag, and the registry/declaration test.
- Two census pins moved deliberately, each with a dated note: `test_nav_twr_guard_keys_are_declared_and_single_sourced` (closed-set literal gains the key, `len == 10` becomes `== 11`) and `test_the_registry_places_the_guard_last_and_the_amounts_outside_it` (`[-1] == "tiny_base_guard"` becomes `[-2:] == ("tiny_base_guard", "mixed_days_unvalued")`).

## PROOF-01

RED before the change (code at the plan's start, `git diff` of the two service files against the merge-base empty), verbatim assertion lines:

```
FAILED tests/test_mixed_days_unvalued_flag.py::test_mixed_days_unvalued_promotes_complete_with_warnings
FAILED tests/test_mixed_days_unvalued_flag.py::test_mixed_days_unvalued_is_a_guard_key_and_a_declared_field
2 failed, 1 passed in 12.43s

E       AssertionError: the flag was dropped: {'csv_source': True, 'cumulative_method': 'geometric', 'benchmark_unavailable': True, 'benchmark_note': 'Benchmark data unavailable.', 'marks_since': '2026-03-06', 'marks_covered_from': '2026-03-06', 'mark_gap_days': ['2026-03-08'], 'insufficient_window': True}
E       assert None is True
E       AssertionError: assert 'mixed_days_unvalued' in ('dust_nav_guard', 'negative_nav_guard', 'pnl_dominated_guard', 'flow_coverage_incomplete', 'unrealized_pnl_in_anchor', 'unrealized_pnl_unreadable', ...)
```

The control (`test_without_mixed_days_unvalued_the_same_rows_stay_complete`) passed on the code before the change, so the harness baseline is clean.

GREEN after the change: `3 passed in 11.34s`; the Task 1 verify command (`-k "mixed_days_unvalued or guard_keys or registry_places"` over the three files): `5 passed, 196 deselected in 12.65s`.

N1 neuter: in `analytics-service/services/nav_twr.py` only the new tuple line `    "mixed_days_unvalued",` was deleted (byte backup to the scratchpad by `cp` first, file otherwise untouched). Run under N1 (`-k promotes`):

```
FAILED tests/test_mixed_days_unvalued_flag.py::test_mixed_days_unvalued_promotes_complete_with_warnings
1 failed, 2 deselected in 13.61s
```

and the whole module under N1, captured on a second neuter pass (the first capture's 15-line tail cut the assertion text off):

```
E       AssertionError: the flag was dropped: {'csv_source': True, 'cumulative_method': 'geometric', 'benchmark_unavailable': True, 'benchmark_note': 'Benchmark data unavailable.', 'marks_since': '2026-03-06', 'marks_covered_from': '2026-03-06', 'mark_gap_days
E       assert None is True
E       AssertionError: assert 'mixed_days_unvalued' in ('dust_nav_guard', 'negative_nav_guard', 'pnl_dominated_guard', 'flow_coverage_incomplete', 'unrealized_pnl_in_anchor', 'unrealized_pnl_unreadable', ...)
FAILED tests/test_mixed_days_unvalued_flag.py::test_mixed_days_unvalued_promotes_complete_with_warnings
FAILED tests/test_mixed_days_unvalued_flag.py::test_mixed_days_unvalued_is_a_guard_key_and_a_declared_field
2 failed, 1 passed in 11.91s
```

Restore after each neuter: `cp <backup> services/nav_twr.py`, then `cmp <backup> services/nav_twr.py` printed nothing (silent; the shell echoed `CMP_SILENT` after it). GREEN again: `3 passed in 11.34s`.

## Census (Task 2)

`grep -a -l 'NAV_TWR_GUARD_KEYS\|NavTWRMeta\|DataQualityFlags' analytics-service/tests/test_*.py` lists 19 files: test_account_unit, test_analytics_runner, test_csv_analytics_runner, test_derive_broker_dailies_dualmode, test_deribit_ingest, test_job_worker_deribit, test_job_worker, test_ledger_refresh_hop2_oracle, test_ledger_refresh_publish_guard, test_mixed_days_unvalued_flag, test_mt5_parity_findings, test_native_nav, test_mtm_single_key, test_nav_marks_runner, test_nav_twr, test_tiny_base_realized, test_tiny_base_runner, test_transforms, test_stitch_composite_job.

Result over exactly that list (run under bash so the command substitution splits): `1303 passed, 1 skipped`. The one skip is `tests/test_job_worker.py:4677`, `LANE_DB_URL unset (local dev)`: it needs the local-stack lane, which runs in CI, and is pre-existing and unrelated to the tuple. Beyond the two pins moved above, no reader needed an edit: `test_stitch_composite_job.py` (seeds every guard key, asserts all cleared) passes with the new member, which also covers the composite bridge clearing it; `test_navmtm_flags_never_promote_status` still resolves `sorted(NAV_TWR_GUARD_KEYS)[0]` to `dust_nav_guard`; `test_job_worker.py` set intersections pass.

mypy strict (CI command): `Success: no issues found in 150 source files`.

Founder pin `tests/test_unit_switch_founder_pin.py` (not touched): `3 passed in 11.88s`.

Acceptance greps: new non-comment tuple entry count 1; `mixed_days_unvalued: bool` count 1 in `nav_twr.py` and 1 in `analytics_runner.py`; `len(NAV_TWR_GUARD_KEYS) == 11` count 1; `headline-basis.ts` mentions 0; `git diff` of `src` against the merge-base exits 0; the services diff against the merge-base names exactly `analytics_runner.py` and `nav_twr.py`.

Note on the plan's second `<verify>` command: its `$(grep ...)` expansion does not word-split under zsh, which reports `no tests ran`; it was run under bash for the result above.

## Deviations from Plan

None - plan executed exactly as written. Task 2 needed no file edit (no census pin beyond the two named), so it carries no commit of its own.

## Known Stubs

None.

## Threat Flags

None. The flag is a bool declared in both TypedDicts and written as `True` only by the guard loops (T-261-03); registry membership is what makes the warning survive the prestamp, runner rebuild and composite bridge, and the runner arm plus N1 show that can fail (T-261-04).

## Commits

- d1f636773: feat(261-02): mixed_days_unvalued is a guard key, so a withheld USD run's row carries the warning
