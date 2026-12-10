---
phase: 267-provenance-every-strategy-analytics-row-carries-a-true-prove
plan: 02
subsystem: analytics-service
tags: [provenance, series_completeness, sfox, nav-coverage-gap, proof-01, debt-06]
requires:
  - phase: 142.2
    provides: the sFOX completeness verdict (ledger_complete / sampled_gapped) keyed off the interior NAV gap count
provides:
  - "three pins in test_broker_dailies.py: late start and early end with out-of-span flows stay ledger_complete with no nav_coverage_gap_days; flows on both sides plus one interior hole count exactly 1 gap day and stay sampled_gapped"
  - "PROOF-01 records showing all three pins RED under a gap count that spans the flow days"
affects: [267-03]
status: complete
commits: 2
plan_head_before: b4420e8b73f54e54cf1743228a943fc98d42baff
plan_head_after: 11b0380c78c9b4dd05b06b49486f6a42d538939b
actuals:
  tokens: 3500
  tasks: 2
  commits: 2
tech-stack:
  added: []
  patterns: ["PROOF-01 on a neutered copy of the production file, restored from a byte backup"]
key-files:
  created: []
  modified:
    - analytics-service/tests/test_broker_dailies.py
key-decisions:
  - "DEBT-06 closed as already satisfied: no production change, pinning tests only (founder ruling 2026-12-10)"
requirements-completed: [DEBT-06]
---

# Phase 267 Plan 02: DEBT-06 pins for the sFOX interior-hole-only gap count Summary

`combine_sfox_balance_history` already counts interior NAV holes only, and three new pins now hold that property and are proven able to fail; `analytics-service/services/broker_dailies.py` is unchanged (`git diff --exit-code` exits 0).

## Founder ruling (quoted from CONTEXT)

CONTEXT section `DEBT-06 (founder ruling 2026-12-10: "take your recommendation")`: the premise of DEBT-06 does not hold at HEAD, because `span_idx` is the dense range over the OBSERVED sFOX balance-history days and out-of-span flow days are unioned only into the chain-link index, so a leading or trailing gap is never counted. The recommendation the founder accepted: "no production change; a pinning test (late-start and early-end accounts with flows outside the observed span stay `ledger_complete` with no `nav_coverage_gap_days`, beside an interior-hole arm that stays `sampled_gapped`); PROOF-01 RED shown on a neutered copy (`span_idx` widened to the flow union, the shape the finding described), restored from a byte backup and GREEN; the finding closed as already satisfied, with the evidence above."

DEBT-06 is therefore closed as already satisfied on the measured evidence (CONTEXT "Measured at HEAD"), with no production change. Deleting the DEBT-06 TODOS item belongs to plan 267-03, which cites the PROOF-01 records below.

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `24c07f01b` | `_sfox_flows` helper and the late-start pin |
| 2 | `11b0380c7` | early-end pin and the out-of-span-flows-plus-interior-hole pin |

Anchor check (`node scripts/verify-plan-anchors.mjs`) exited 0 before Task 1.

## Results

- Three new pins on HEAD (unmodified combiner): `3 passed, 47 deselected`.
- Verify set `tests/test_broker_dailies.py tests/test_sfox_reconstruct.py`: `106 passed, 3 warnings`.
- `git diff --exit-code -- analytics-service/services/broker_dailies.py`: exit 0 after every restore.
- mypy was not run: the plan changes a test file only, and CI's strict mypy invocation covers `services/ routers/ models/` and the entry-point modules, not `tests/`.

## PROOF-01 records

The RED is shown on a neutered copy, not on HEAD (on HEAD the three pins are GREEN by construction, which is the point of the ruling). Neuter site: the `nav_gap_days` line of `combine_sfox_balance_history`, which is what the finding described (the gap count reindexed over the full flow-union span). Widening `span_idx` at its own definition would reference `chain_idx` before assignment and fail on a name error, not on the verdict.

Byte backups in the session scratchpad: `broker_dailies.py.bak` (the combiner at the phase base) and `test_broker_dailies.full.py` (the test file with all three pins). Python interpreter: the shared venv at `<main checkout>/analytics-service/.venv`, from `analytics-service/`.

Neuter edit (the only change made to the production file, applied by a one-shot string replace asserting a single match):

```
-    nav_gap_days = int(nav.reindex(span_idx).isna().sum())
+    nav_gap_days = int(nav.reindex(pd.date_range(chain_idx.min(), chain_idx.max(), freq="D").as_unit("us")).isna().sum())
```

### Task 1: late-start arm

Command:
`python -m pytest "tests/test_broker_dailies.py::test_sfox_late_start_with_a_flow_before_the_first_nav_day_stays_ledger_complete" -q -p no:cacheprovider`

RED (neutered):
```
E       AssertionError: assert 'sampled_gapped' == 'ledger_complete'
1 failed in 45.82s
```

Restore: `cp broker_dailies.py.bak services/broker_dailies.py`, then `cmp broker_dailies.py.bak services/broker_dailies.py` printed `CMP_OK` (no difference).

GREEN (restored), same command: `1 passed in 36.77s`.

### Task 2: all three arms (early-end and combined newly recorded; late-start re-shown)

Command:
`python -m pytest tests/test_broker_dailies.py -p no:cacheprovider -k "late_start or early_end or out_of_span_flows_with_interior_hole" -q`

RED (neutered, same edit as above):
```
E       AssertionError: assert 'sampled_gapped' == 'ledger_complete'      (late start)
E       AssertionError: assert 'sampled_gapped' == 'ledger_complete'      (early end)
E       assert 20 == 1                                                    (flows on both sides + interior hole)
FAILED tests/test_broker_dailies.py::test_sfox_late_start_with_a_flow_before_the_first_nav_day_stays_ledger_complete
FAILED tests/test_broker_dailies.py::test_sfox_early_end_with_a_flow_after_the_last_nav_day_stays_ledger_complete
FAILED tests/test_broker_dailies.py::test_sfox_out_of_span_flows_with_interior_hole_counts_only_the_hole
3 failed, 47 deselected in 30.28s
```

The combined arm's 20 matches the plan-time measurement (the dense flow-union span minus the 10 observed days, the 03-15 hole included).

Restore: `cp broker_dailies.py.bak services/broker_dailies.py`, `cmp` printed `CMP_OK`.

GREEN (restored), verify set `tests/test_broker_dailies.py tests/test_sfox_reconstruct.py -q -p no:cacheprovider`: `106 passed, 3 warnings in 28.03s`. And the three new arms on the unmodified combiner: `3 passed, 47 deselected in 36.94s`.

## Deviations from Plan

None - plan executed exactly as written. One process note: the three tests were drafted in one edit, then the Task 2 pair was held back (scratchpad copy) so Task 1 committed alone as the tracer; the full file was restored for Task 2. The Task 1 RED/GREEN run was against the file containing only the late-start pin.

## Known Stubs

None.

## Threat Flags

None. No new network, auth or file surface; no production file changed.

## Self-Check: PASSED

- `analytics-service/tests/test_broker_dailies.py` has `def _sfox_flows` (1), `def test_sfox_late_start_` (1), `def test_sfox_early_end_` (1), `def test_sfox_out_of_span_flows_with_interior_hole_` (1).
- Commits `24c07f01b` and `11b0380c7` are ancestors of HEAD; `git rev-list --count` from the plan base is 2.
- `git diff --exit-code -- analytics-service/services/broker_dailies.py` exits 0.
