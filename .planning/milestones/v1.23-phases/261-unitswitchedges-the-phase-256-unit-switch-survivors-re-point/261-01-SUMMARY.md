---
phase: 261-unitswitchedges-the-phase-256-unit-switch-survivors-re-point
plan: 01
subsystem: testing
tags: [okx, unit-switch, regression-pin, pytest, sc-2]
requires:
  - phase: 256-okxunitswitch
    provides: the unit-switch seam (build_switched_series, the derive harness) the pin measures
provides:
  - "SC-2 founder-shape pins (strategy derive, key derive, builder) with literals captured on the code before Phase 261"
affects: [261-02, 261-03, 261-04, 261-05, 261-06, 261-07]
status: complete
actuals:
  tokens: 6000
  tasks: 2
  commits: 2
plan_head_before: 2ad677fc79650b941cbe6ca4ad97143d2d6caab6
plan_head_after: f4aa724889ea05f44b546e764e61927913342aaa
key-files:
  created:
    - analytics-service/tests/test_unit_switch_founder_pin.py
  modified: []
decisions:
  - "Pin compares the record minus exactly mixed_from_day and account_binding, with estimated_days absent (RESEARCH Pitfall 2)."
  - "nav_mark.marked_at is the only value left out of the key payload comparison (wall clock at the derive); every other key, anchor_asof and last_success_snapshot included, is pinned."
---

# Phase 261 Plan 01: Founder-shape pin Summary

One new test module pins the founder's switched OKX account (marks that begin before the first coin bill, a mixed stretch, S after it) in strategy mode, key mode and at the builder, against literals captured on the merge-base code, and all three go RED when the R2-02 early run is disabled.

## What was built

`analytics-service/tests/test_unit_switch_founder_pin.py` (no production file, harness or existing test touched):

- `test_founder_shape_strategy_derive_is_unchanged`: DONE; csv rows by day offset; the `unit_segments` record minus `mixed_from_day`/`account_binding` (key set exact, `estimated_days` absent); the six prestamp flag keys (no `mixed_days_unvalued`).
- `test_founder_shape_key_derive_is_unchanged`: DONE; key csv rows; all 15 key payload keys minus `nav_mark.marked_at`; `unit_segments` minus the additive keys; `unpriced_days == []`.
- `test_founder_shape_builder_is_unchanged`: the private R2 inputs (usd_marks 11-08..11-20, `mixed_from_day=2026-11-14`) through `build_switched_series` with the Phase 256 keyword set only; headline, usd/coin returns by ISO day (a withheld day is `None`), `unpriced_days`, `withheld_days`, `coin_base_day`, meta; `getattr(result, "estimated_days", ()) == ()`.

The module owns its inputs (mixed holdings rows, marks, R2 builder inputs are restated privately; nothing is imported from `test_okx_unit_switch_derive` or `test_unit_switch_series`). Days in derive-mode literals are stored as offsets from today (the harness calendar is wall-clock relative); an ISO timestamp keeps its time of day behind the offset. Floats compare at `rel=1e-12, abs=1e-15` (capture on Python 3.14 / pandas 3.0.1, CI on 3.12 / pandas 3.0.3); everything else is exact.

## Capture (2026-12-01, merge-base code, services and harness diff empty)

Captured by a throwaway script (scratchpad, not committed) importing the module's own input builders; a second run was byte-identical. Counts: strategy rows 11 (offsets 8..18), strategy record 2 segments (USD 11 returns offsets 18..8, BTC 7 returns offsets 7..1), `unpriced_days == []`, `withheld_days == []`; strategy flag keys 6; key rows 11 (equal to the strategy rows); key payload keys 15; builder headline 21 days, usd 15, coin 6, `unpriced_days == ()`, `withheld_days == ()`, `coin_base_day == 2026-11-20`, 4 meta keys. The switch marker names S at offset 8 and the first coin day at offset 7, as expected. Strategy record keys at capture: `key_binding`, `segments`, `unpriced_days`, `version`, `withheld_days` (no `estimated_days`, `mixed_from_day` or `account_binding`).

Clock-derived candidates, inspected at capture:

- `nav_mark.marked_at` carries the wall clock at the derive: LEFT OUT (the rest of `nav_mark`, `mark_day` offset 1, `nav_usd`, `open_pnl_usd`, is pinned).
- `anchor_asof` is the last founder mark's own `marked_at` (offset 7, 05:30Z), deterministic against the calendar: PINNED as `7T05:30:00+00:00`.
- `last_success_snapshot` is `None` at this shape: PINNED (`None`).

## PROOF-01

N1 neuter: in `analytics-service/services/unit_switch_series.py` the single line `if first_mark is not None:` replaced with `if False:` (backup `cp` to the scratchpad first, line count 1 before).

Task 1, GREEN on the unmodified tree: `1 passed in 10.75s`.

Task 1, N1 (strategy pin only, verbatim):

```
E           AssertionError: csv_rows.16: 1.8006082611842446e-05 != 3.50012250428765e-05
E           assert 1.8006082611842446e-05 == 3.50012250428765e-05 ± 1.0e-15
E             comparison failed
E             Obtained: 1.8006082611842446e-05
E             Expected: 3.50012250428765e-05 ± 1.0e-15

tests/test_unit_switch_founder_pin.py:115: AssertionError
FAILED tests/test_unit_switch_founder_pin.py::test_founder_shape_strategy_derive_is_unchanged
1 failed in 10.90s
```

Restore with `cp`, `cmp` of the backup against the restored file: silent. Rerun: `1 passed in 11.04s`.

Task 2, GREEN before the neuter: `3 passed in 21.55s`.

Task 2, N1 on the whole module (verbatim):

```
E           AssertionError: csv_rows.16: 1.8006082611842446e-05 != 3.50012250428765e-05
E           AssertionError: csv_rows.16: 1.8006082611842446e-05 != 3.50012250428765e-05
E           AssertionError: builder.headline.2026-11-06: 0.010148169180259422 != 0.010869565217391304
FAILED tests/test_unit_switch_founder_pin.py::test_founder_shape_strategy_derive_is_unchanged
FAILED tests/test_unit_switch_founder_pin.py::test_founder_shape_key_derive_is_unchanged
FAILED tests/test_unit_switch_founder_pin.py::test_founder_shape_builder_is_unchanged
3 failed in 11.46s
```

Restore with `cp`, `cmp` silent, rerun: `3 passed in 11.15s`. `git diff --quiet <merge-base> -- analytics-service/services` exits 0 after every restore.

The phase-specific neuter N-SC2 (the estimate admitted for the founder shape) is run by plan 07 against this module, once the estimate gate exists.

## Verification

- `python3 -m pytest tests/test_unit_switch_founder_pin.py -q -p no:cacheprovider -k founder_shape` from `analytics-service/`: 3 passed.
- Existing unit-switch suites (series, derive, key mode, readers, fetch, unit_switch): `212 passed, 7 warnings`.
- `git diff --name-only <merge-base> -- analytics-service` lists only `analytics-service/tests/test_unit_switch_founder_pin.py`.
- No mypy run: no analytics-service source changed (CI mypy covers `services/ routers/ models/` and the entry modules, not tests).

## Deviations from Plan

None. Task 1's commit holds the strategy pin and its literals only (a Task-1-shaped copy of the module); Task 2's commit adds the key and builder literals and tests, as the per-task commit rule requires.

## Known Stubs

None.

## Threat Flags

None. No network, auth or file surface; every amount is a round synthetic literal and the `key_binding` digests are hashes of synthetic ids (`strat-sw`, `key-sw`).

## Commits

- 7084dfc48 test(261-01): pin the founder-shape strategy derive against pre-phase literals
- f4aa72488 test(261-01): pin the founder-shape key derive and the builder

## Self-Check: PASSED

- FOUND: analytics-service/tests/test_unit_switch_founder_pin.py
- FOUND commits 7084dfc48 and f4aa72488 on the branch.
