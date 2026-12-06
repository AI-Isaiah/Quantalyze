---
phase: 265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed
plan: 05
subsystem: analytics-service
tags: [data_quality_flags, deribit, options, mark-to-market, factsheet]
requires:
  - 265-04
provides:
  - "run_derive_broker_dailies_job prestamps mtm_gated_reason = MTM_REASON_OPTIONS on every single-key strategy-mode cash-headline derive that attempted the MTM pass, success or degrade"
  - "a degrade reason replaced by the options reason is named in one operator-log WARNING on that derive"
affects:
  - 265-06
tech-stack:
  added: []
  patterns: ["one owner of the options literal: MTM_REASON_OPTIONS imported from stitch_composite, never retyped in job_worker.py"]
key-files:
  created: []
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_mtm_single_key.py
    - analytics-service/tests/test_csv_analytics_runner.py
    - src/lib/factsheet/composite-read-path.headline-basis.test.ts
    - src/lib/factsheet/composite-read-path.test.ts
    - src/lib/factsheet/composite-read-path.ts
    - src/app/factsheet/[id]/v2/basis-context.tsx
key-decisions:
  - "Stamp condition is mtm_attempted (set only inside the strategy-mode, cash-headline, has_option_activity gate); the pass gate itself is not changed"
  - "The options reason OVERRIDES the MTM degrade reasons: the withhold is strict equality on one string, so a degrade reason in the slot would leave a degraded single-key options book publishing the cash wallet"
  - "The superseded degrade reason is a fixed machine constant, logged in one WARNING; it is the only remaining read of mtm_gated_reason at the seam"
status: complete
commits: 2
plan_head_before: 1bc0ef6ab500b67969831969d217e8cce04b9c91
plan_head_after: 4e2f4f33ea16429fd502f55dafe79376c4bf08e0
verified_at_sha: 4e2f4f33ea16429fd502f55dafe79376c4bf08e0
drift_subjects:
  - analytics-service/services/job_worker.py
  - analytics-service/services/analytics_runner.py
  - src/lib/factsheet/composite-read-path.ts
  - src/lib/factsheet/headline-basis.ts
metrics:
  completed: 2026-12-06
actuals:
  tokens: 30000
  tasks: 2
  commits: 2
---

# Phase 265 Plan 05: Single-key options book carries the options reason Summary

A single-key Deribit options strategy now carries `mtm_gated_reason = "unsmoothed_options_book"` on its public flags whether its mark-to-market pass succeeds or degrades, so Phase 252's existing cash-wallet withhold reaches it. Closes `[252-SINGLEKEY-OPTIONS-CASH]` in code (the TODOS.md entry is deleted by the ship, not here).

## What changed

- `services/job_worker.py` (the prestamp seam in `run_derive_broker_dailies_job` and one import): `MTM_REASON_OPTIONS` is imported beside `MTM_REASON_SERIES_UNCOMPUTABLE`. When `mtm_attempted`, the prestamp stamps `MTM_REASON_OPTIONS`; when a degrade reason was also set, one `logger.warning` names the strategy and the superseded reason. The MTM-01 comment is rewritten to say why the options reason wins and that the wholesale prestamp still self-heals a book that stops showing option activity. Nothing else in the derive changed; no second options literal in job_worker.py code.
- No reader changed. The CSV rebuild carry (`analytics_runner.py`), `isOptionsCashWalletBook` and `singleKeyBasisOpts` already behaved as the plan relied on; the three cross-layer pins were GREEN at HEAD, as expected.
- Two TS comments corrected with dated `CORRECTED 2026-12-06 (Phase 265)` sentences (original text kept as lineage); no TS code or copy string changed.

## Tests

- New derive tests in `tests/test_mtm_single_key.py`: success path stamps the options reason with no superseded WARNING; degrade path stamps it (not `MTM_REASON_SUMMARY_COVERAGE`) and one WARNING names `mtm_summary_coverage_incomplete`.
- Cross-layer pins: `test_options_reason_survives_finalizer_single_key` (CSV rebuild), a `265 —` describe in `composite-read-path.headline-basis.test.ts` (applicable stored headline withheld; SFH-01 shape withheld; degrade-reason control not withheld), and `265 KEPT RESIDUAL` in `composite-read-path.test.ts` (both toggles stay available).
- Moved pins (15 failed after the fix, all in `tests/test_mtm_single_key.py`): each degrade test now calls `_assert_options_reason_overrides` (flag carries the options reason AND exactly one WARNING names that test's own degrade reason, so the degrade is still proven); success-path "no reason" assertions became "options reason"; both SC-4 cash-parity tests pop the options reason before comparing the cash track; the smoothed third-pass timeout test asserts the options reason with no superseded WARNING (the MTM pass succeeded).
- Negative controls (`_assert_no_options_reason_written` walks every upsert and rpc payload): perp-only, non-options Deribit, ccxt, key-mode and smoothed-headline. The key-mode control cannot go RED by a stamp mutation, because key mode returns before the strategy prestamp seam; it pins that the stamp does not move there.

## PROOF-01 evidence (verbatim)

Task 1, derive tests. Seam neutered to the degrade-only stamp (fixed file backed up first):

```
E       KeyError: 'mtm_gated_reason'
E       AssertionError: assert 'mtm_summary_...ge_incomplete' == 'unsmoothed_options_book'
FAILED tests/test_mtm_single_key.py::test_single_key_options_book_success_stamps_options_reason
FAILED tests/test_mtm_single_key.py::test_single_key_options_book_degrade_stamps_options_reason_and_names_the_degrade
2 failed, 42 deselected in 28.62s
cmp exit 0
2 passed, 42 deselected in 29.19s
```

Same two tests with only the WARNING neutered (`if False:` around the `logger.warning`): the degrade test goes RED, the success test stays GREEN, `cmp exit 0` after restore.

```
FAILED tests/test_mtm_single_key.py::test_single_key_options_book_degrade_stamps_options_reason_and_names_the_degrade
1 failed, 1 passed, 42 deselected in 16.55s
cmp exit 0
```

CSV-carry pin, `if _mtm_reason and not _was_composite:` neutered to `if False and ...` in `analytics_runner.py`:

```
E       AssertionError: the prestamped options reason must SURVIVE the finalizer's wholesale data_quality_flags rebuild; it was wiped - got {'csv_source': True, 'cumulative_method': 'geometric', 'benchmark_unavailable': True, 'benchmark_note': 'Benchmark data unavailable.'}
FAILED tests/test_csv_analytics_runner.py::test_options_reason_survives_finalizer_single_key
1 failed, 110 deselected in 12.08s
cmp exit 0
1 passed, 110 deselected in 11.82s
```

Single-key read-path pins, `isOptionsCashWalletReason` neutered to `return false` in `headline-basis.ts` (the degrade-reason control correctly stays GREEN):

```
     × an applicable stored headline carrying the options reason reads all seven scalars null and a withheld verdict 6ms
     × the SFH-01 shape (no applicable stored headline) with the options reason is withheld too, never the whole-record computation 1ms
AssertionError: cumulative_return: expected +0 to be null
AssertionError: cumulative_return: expected undefined to be null
      Tests  2 failed | 1 passed | 53 skipped (56)
cmp exit 0
      Tests  3 passed | 53 skipped (56)
```

Toggles pin, `singleKeyBasisOpts` neutered so `mtmGate.available` is false whenever a reason is present:

```
     × 265 KEPT RESIDUAL: the options reason leaves BOTH basis toggles available on a complete single-key row 10ms
AssertionError: expected { available: false, …(1) } to deeply equal { available: true, …(1) }
      Tests  1 failed | 139 skipped (140)
cmp exit 0
      Tests  1 passed | 139 skipped (140)
```

Task 2, the moved pins and controls. Neuter A (degrade-only stamp) over the whole `tests/test_mtm_single_key.py`: every restated pin RED.

```
17 failed, 27 passed, 4 warnings in 23.00s
cmp exit 0
```

The 17 are the 15 moved pins plus the two new derive tests. Neuter B (stamp unconditionally, `if True:` for `if mtm_attempted:`) proves the controls bite:

```
FAILED tests/test_mtm_single_key.py::test_perp_only_book_runs_single_pass
FAILED tests/test_mtm_single_key.py::test_non_options_deribit_authoritatively_nulls_by_basis
FAILED tests/test_mtm_single_key.py::test_ccxt_venue_authoritatively_nulls_by_basis
FAILED tests/test_mtm_single_key.py::test_sc4_cash_parity_mtm_on_vs_off
FAILED tests/test_mtm_single_key.py::test_sc4_cash_parity_mtm_degraded
FAILED tests/test_mtm_single_key.py::test_smoothed_headline_config_flag_on_allowed
6 failed, 38 passed, 4 warnings in 15.08s
cmp exit 0
44 passed, 4 warnings in 18.16s
```

## Gates

- `python3 -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` -> `Success: no issues found in 150 source files`.
- Whole analytics pytest: `19 failed, 18420 passed, 104 skipped, 2 xfailed, 4035 warnings in 695.33s`. The 19 are exactly the known local-env drift (`tests/test_metrics.py`, `tests/test_qstats_gate.py`, `tests/test_xdist_group_is_real.py`; quantstats 0.0.81 vs pinned 0.0.86, no pytest-xdist). No other failure.
- Five TS files (`composite-read-path.headline-basis.test.ts`, `composite-read-path.test.ts`, `headline-basis.test.ts`, `options-cash-wallet-withhold.census.test.ts`, `basis-context.test.tsx`): `Test Files  5 passed (5)`, `Tests  393 passed (393)`.
- Acceptance greps: `MTM_REASON_OPTIONS` in `job_worker.py` = 3 (threshold 2); non-comment `unsmoothed_options_book` in `job_worker.py` = 0; `MTM_REASON_OPTIONS` in `test_mtm_single_key.py` = 3 at the Task 1 commit (more after the moves); `Phase 265` in each TS file = 1.

## Residual for the ship CHANGELOG (Notes)

The single-key page keeps the persisted un-smoothed mark-to-market and smoothed objects toggle-able for an options book. The composite arm withholds the smoothed object on this reason; the single-key arm does not. CONTEXT scopes the stamp only, so this is recorded and pinned (`265 KEPT RESIDUAL`), not widened.

Also for Notes: a DEGRADED single-key options book now shows the options copy ("open option positions are not valued at market prices, so its headline figures measured on the cash wallet are withheld") in the disabled basis toggle instead of the degrade-specific copy (timeout, anchor race, coverage). That copy is true there; the degrade cause moved to an operator-log WARNING.

PROD carries no single-key Deribit options strategy today (CONTEXT, measured 2026-12-06). Any series this touches is corrected by a re-derive, never a backfill UPDATE.

## Deviations from Plan

- Task 1 was committed before Task 2, so `HEAD` between those commits has 15 pins in `tests/test_mtm_single_key.py` red until Task 2's commit. Same branch, two commits, no push between (the same split plan 04 recorded).
- The Task 2 `test_smoothed_headline_config_flag_on_allowed` control went into the second definition of that name. `tests/test_mtm_single_key.py` defines the test twice (pre-existing); the first definition is shadowed and never runs. Not touched.
- No other deviation. No file outside `files_modified` touched; no TODOS.md, CHANGELOG.md, VERSION, package.json edit; no migration.

## Known Stubs

None.

## Threat Flags

None. T-265-11 (options reason stamped on option activity, pinned at the prestamp, the CSV carry and the single-key read path) and T-265-12 (the superseded degrade reason named in one WARNING, pinned) are mitigated and tested.

## Self-Check: PASSED

- All seven modified files FOUND; commits `ef7010085` and `4e2f4f33e` are ancestors of HEAD.
