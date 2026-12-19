---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
plan: 08
subsystem: analytics-service
tags: [binance, nav-marks, flows, composite, gap-closure]
requires:
  - phase: 274 plan 05
    provides: the 85-day Binance flow bound this plan reverses
provides:
  - Binance deposits and withdrawals fetched from the beginning of history again (BINANCE_DEPOSIT_TERMINUS_DAYS is None)
  - job_worker._drop_binance_flows_before_the_series, called in the single-key derive and in the composite member
  - F1: a composite member whose realized read failed on a non-network class degrades only itself
  - R3-M1 recorded as a named limit in the heavy-account walk test
affects: [274 re-verification, ship]
tech-stack:
  added: []
  patterns:
    - "pure clip helper with one direct unit case per arm, each proven under its own neuter"
key-files:
  created: []
  modified:
    - analytics-service/services/nav_twr.py
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_okx_reach_guard.py
    - analytics-service/tests/test_stitch_composite_job.py
    - analytics-service/tests/test_nav_twr.py
    - analytics-service/tests/test_binance_income_walk.py
    - analytics-service/tests/test_derive_broker_dailies_dualmode.py
    - analytics-service/tests/test_csv_analytics_runner.py
    - analytics-service/tests/test_allocator_equity_realized_basis.py
    - analytics-service/tests/test_job_worker.py
key-decisions:
  - "CONTEXT's 'first realized day' means the first UTC day of the realized records plus the funding rows (one Binance walk, both income types)"
  - "The clip's first mark day comes from an extra read_key_marks call made only for Binance with at least one converted flow"
  - "_binance_write_floor_day code is unchanged; only its docstring and two comments changed"
requirements-completed: [VDATA-01]
duration: single session
completed: 2026-12-10
status: complete
commits: 3
plan_head_before: 82894494e6683935d19da436dd2fe15f57e5587d
plan_head_after: 3f76faa70b86dd65be31423d2564e07766b944fc
actuals:
  tasks: 3
  commits: 3
---

# Phase 274 Plan 08: Binance flows from history with a series clip, F1, R3-M1 Summary

Binance flows are fetched from the epoch again, a pure clip drops any flow dated before the earlier of the first P&L day and the first applied mark day (in the derive and in the composite member), a dead composite member key degrades only its own leg, and R3-M1 is a named limit.

## Commits

| Task | Commit | Files |
|------|--------|-------|
| 1 (tracer) | `4f4d791cf` fix(274-08): Binance flows from history with a series clip (R3-H1, R3-H2) | services/nav_twr.py, services/job_worker.py, tests/test_okx_reach_guard.py, tests/test_stitch_composite_job.py, tests/test_nav_twr.py |
| 2 | `0247c9065` fix(274-08): a dead composite member key degrades only itself (F1) and the composite clip gate | services/job_worker.py, tests/test_stitch_composite_job.py |
| 3 | `3f76faa70` test(274-08): name the clustered-fills limit (R3-M1) and correct the comments that named the reversed flow bound | five test files (comments and docstrings only) |

## What changed

- `nav_twr.BINANCE_DEPOSIT_TERMINUS_DAYS: int | None = None`; the income-reach import is gone; comment block and three docstrings name Binance as the no-cap venue again, with a dated 2026-12-10 note.
- `job_worker._drop_binance_flows_before_the_series(external_flows, instants, *, realized, funding, first_mark_day)`: pure; clip day is the earlier of the first P&L day (realized plus funding, keyed like `_ccxt_full_history_verdict`) and the first applied mark day; a flow on the clip day is kept; nothing is clipped when neither day exists; `instants` is filtered in place; one INFO line with counts and the ISO clip day only.
- Derive call site: inside `if venue not in _NATIVE_RETURNS_VENUES:`, before the `try:` whose first branch tests `_unit_switch_read`, gated `venue == "binance" and external_flows`; first mark day is the minimum `mark_day` of all the key's stored marks (extra `read_key_marks`).
- Composite call site: in `_reconstruct_ccxt_member` right after `ccxt_rows_to_dated_flows`; first mark day is None when `mark_seq is None`, else the minimum `mark_day` of the member's marks filtered like `_apply_member_marks`' `relevant` (before the window end).
- F1: `_is_ccxt_network_error_class(name)` beside `_realized_refusal_token`; in `_reconstruct_ccxt_member`, a transient-only verdict containing `daily_pnl_fetch_error` whose validated `error_class` is not a ccxt `NetworkError` subclass raises `_CcxtMemberDegrade("daily_pnl_fetch_error")`; network classes and `read_deadline`-only still raise `ccxt.NetworkError`; the rate-limit and permanent-token arms are untouched.
- `_binance_write_floor_day`: code unchanged, docstring rewritten (income walk's first day; reason is "stored older rows survive"); two derive comments corrected.
- Tests: `TestBinanceMarksGapAcrossTheIncomeReach` (R3-H1, two rows plus a control), `TestBinanceFlowsAreClippedAtTheSeriesStart` (renamed; epoch premise; real-combiner spy), `TestDropBinanceFlowsBeforeTheSeries` (four unit cases), `_ccxt_fetch_patches(transfers=...)`, R3-H2 composite pin, composite clip gate, F1 arms (15), restored `test_nav_twr` pins, R3-M1 docstring, stale-reason comments.

## Decisions

- **"First realized day" (recorded decision 1).** CONTEXT's "first realized day" is read as the first UTC day of the realized records plus the funding rows (both income types of the one Binance walk). Funding counts because a funding-only day opens a Binance combine series (`realized_reach_start=None`, pinned by `test_binance_passes_no_realized_reach`). Gated by `test_a_funding_day_before_the_first_realized_day_opens_the_series` (N41).
- **Closed-window tail residual (recorded decision 1) CONFIRMED against the code.** `_apply_member_marks`' WR-03 tail comment reads: "once the window has CLOSED no later in-window mark will cover the days after the member's last applied mark, and Pitfall 7 dropped their realized rows, so the stitch would 0.0-fill them". So the stitch 0.0-fills the days a kept flow could open in that band, the published value is the same, and the pre-phase code (no clip, flows from 0) behaved identically. No STOP.
- The extra `read_key_marks` is made only for Binance with at least one converted flow; a flowless key and every other venue make no new call.
- Binance serving deposit history older than 85 days is UNVERIFIED against the live venue (no key exists, 0 Binance keys on PROD; the pre-phase code relied on the same premise; T-274-35). The write floor keeps stored rows older than the reach independent of it.

## Task 1 step 10: NAV guard flags

Scratch run (not committed) of the R3-H1 (both gap shapes) and R3-H2 GREEN fixtures, each with and without the deposit:

```
R3H2 with_deposit=True outcome=DONE dq_guards={} member_meta_guards={} degraded=None
R3H2 with_deposit=False outcome=DONE dq_guards={} member_meta_guards={} degraded=None
R3H1 gap=(88, 87, 86, 85, 84) with_deposit=True outcome=DONE combine_meta_guards={} status=complete
R3H1 gap=(88, 87, 86, 85, 84) with_deposit=False outcome=DONE combine_meta_guards={} status=complete
R3H1 gap=(86,) with_deposit=True outcome=DONE combine_meta_guards={} status=complete
R3H1 gap=(86,) with_deposit=False outcome=DONE combine_meta_guards={} status=complete
```

No `negative_nav_guard`, `dust_nav_guard`, `flow_coverage_incomplete` or `pnl_dominated_guard` appears with the deposit that does not appear without it.

## PROOF-01 transcripts

Scratch artefacts: backups and neuter script in the session scratchpad (`job_worker.t1.bak`, `job_worker.t2.bak`, `neuter.py`, `cycle.sh`). Each cycle is: backup with `cp`, neuter, RED run, restore with `cp`, `cmp`, GREEN run. `cmp` printing nothing means identical.

### N32, N33, N34 (RED on the unmodified plan-05 source; tests written first)

Command (run from `analytics-service`, with `-s` added to print the rows):
`pytest tests/test_okx_reach_guard.py tests/test_stitch_composite_job.py tests/test_nav_twr.py -k "MarksGapAcross or deposit_older_than_85_days or starts_at_the_epoch or terminus_constants or terminus_day_per_venue or reaches_inception_follows" -q --no-cov -p no:cacheprovider --tb=line -s`

```
R3-H1 row day-83: 0.05057976809276289 expected 0.0005712109672505713      (N32, five-night-gap, RED)
R3-H1 row day-85: 0.0501698980611633 expected 0.00019036740909956216       (N32, one-missed-night, RED)
   control test_control_a_deposit_inside_the_reach_on_a_gap_day_is_netted: passed (GREEN on HEAD by design)
R3-H2 row day-95: 4.8173076923076925 expected 0.009615384615384616         (N33, RED)
E   AssertionError: ('deposits', 1789430400000)
    assert 1789430400000 == 0                                               (N34, epoch premise, RED)
E   assert 85 is None                                                      (N34, test_per_venue_terminus_constants)
E   AssertionError: assert Timestamp('2026-04-12 00:00:00') is None         (N34, test_flow_coverage_terminus_day_per_venue)
E   assert False is True                                                    (N34, reaches_inception binance-86-True)
E   assert False is True                                                    (N34, reaches_inception binance-1000-True)
FAILED tests/test_okx_reach_guard.py::TestBinanceFlowsAreClippedAtTheSeriesStart::test_the_binance_flow_fetch_starts_at_the_epoch
FAILED tests/test_okx_reach_guard.py::TestBinanceMarksGapAcrossTheIncomeReach::test_the_first_mark_after_a_gap_does_not_book_a_gap_day_deposit_as_pnl[five-night-gap]
FAILED tests/test_okx_reach_guard.py::TestBinanceMarksGapAcrossTheIncomeReach::test_the_first_mark_after_a_gap_does_not_book_a_gap_day_deposit_as_pnl[one-missed-night]
FAILED tests/test_stitch_composite_job.py::test_ccxt_member_binance_deposit_older_than_85_days_is_not_published_as_pnl
FAILED tests/test_nav_twr.py::test_per_venue_terminus_constants - assert 85 i...
FAILED tests/test_nav_twr.py::test_flow_coverage_terminus_day_per_venue - Ass...
FAILED tests/test_nav_twr.py::test_ccxt_history_reaches_inception_follows_the_retention_floor[binance-86-True]
FAILED tests/test_nav_twr.py::test_ccxt_history_reaches_inception_follows_the_retention_floor[binance-1000-True]
8 failed, 11 passed, 371 deselected in 45.81s
```

GREEN after the fix (same command):

```
R3-H1 row day-83: 0.0005712109672505713 expected 0.0005712109672505713
R3-H1 row day-85: 0.00019036740909956216 expected 0.00019036740909956216
R3-H2 row day-95: 0.009615384615384616 expected 0.009615384615384616
19 passed, 375 deselected in 10.94s
```

### N35, the derive clip

Neuter: delete the `if venue == "binance" and external_flows:` block before the derive's `try:` (14 lines). Command: `pytest tests/test_okx_reach_guard.py -k "TestBinanceFlowsAreClippedAtTheSeriesStart" -q --no-cov -p no:cacheprovider --tb=line`.

```
E   AssertionError: ['2026-05-23']
FAILED tests/test_okx_reach_guard.py::TestBinanceFlowsAreClippedAtTheSeriesStart::test_a_deposit_older_than_the_first_income_day_reaches_no_combine_and_opens_no_day
1 failed, 3 passed, 27 deselected in 11.06s
cmp: identical
4 passed, 27 deselected in 12.05s
```

### N36, the derive clip's mark half

Neuter: `first_mark_day=min((_mk.mark_day for _mk in _clip_marks), default=None),` becomes `first_mark_day=None,` at the derive call site. Command: `pytest tests/test_okx_reach_guard.py -k "TestBinanceMarksGapAcrossTheIncomeReach" ...`.

```
E   assert 0.05057976809276289 == 0.00057121096...5713 ± 5.7e-07
E   assert 0.0501698980611633 == 0.00019036740...6216 ± 1.9e-07
FAILED tests/test_okx_reach_guard.py::TestBinanceMarksGapAcrossTheIncomeReach::test_the_first_mark_after_a_gap_does_not_book_a_gap_day_deposit_as_pnl[five-night-gap]
FAILED tests/test_okx_reach_guard.py::TestBinanceMarksGapAcrossTheIncomeReach::test_the_first_mark_after_a_gap_does_not_book_a_gap_day_deposit_as_pnl[one-missed-night]
2 failed, 1 passed, 28 deselected in 13.56s
cmp: identical
3 passed, 28 deselected in 11.81s
```

### N37, the write floor under flows from history

Neuter: `_binance_write_floor_day` returns `"1970-01-01"` as its first statement. Command: `pytest tests/test_okx_reach_guard.py -k "TestBinanceMarksOwnedDayOlderThanTheFlowFloor" ...`.

```
E   AssertionError: assert 9.996001599360256e-05 == 0.0123
FAILED tests/test_okx_reach_guard.py::TestBinanceMarksOwnedDayOlderThanTheFlowFloor::test_a_deposit_day_older_than_the_flow_floor_keeps_its_stored_row
1 failed, 1 passed, 29 deselected in 10.08s
cmp: identical
2 passed, 29 deselected in 7.37s
```

### N38, the composite clip (RED-first on the Task 1 tree, F1 code byte-identical to HEAD)

Neuter: delete the composite call-site block (29 lines, from `if venue == "binance" and external_flows:` to the noise guard). Command: `pytest tests/test_stitch_composite_job.py -k "pre_history_deposit_opens_no_day or non_network_realized_failure" -q --no-cov -p no:cacheprovider --tb=line`.

```
E   AssertionError: ['2026-05-23']          (the clip test: the combiner got the 200-day deposit, the series opened 200 days back)
FAILED tests/test_stitch_composite_job.py::test_ccxt_member_binance_pre_history_deposit_opens_no_day
16 failed, 181 deselected in 5.92s           (1 clip + 15 F1 arms; F1 is N40-RED below)
cmp: identical
GREEN rerun: 15 failed, 1 passed, 181 deselected in 5.48s    (clip GREEN, F1 still RED: its code was not written yet)
```

### N40, F1 RED on code byte-identical to HEAD

Same run as N38 (F1 code untouched). Every one of the 15 F1 arms printed:

```
E   AssertionError: NetworkError('stitch_composite: realized read failed transiently')
    + where None = getattr(NetworkError('stitch_composite: realized read failed transiently'), 'outcome', None)
FAILED tests/test_stitch_composite_job.py::test_ccxt_member_non_network_realized_failure_degrades_only_that_member[AuthenticationError-binance]   (and -okx, -bybit)
FAILED ...[PermissionDenied-binance|okx|bybit], [ExchangeError-binance|okx|bybit], [KeyError-binance|okx|bybit], [no-class-binance|okx|bybit]
```

GREEN after the fix: `pytest tests/test_stitch_composite_job.py -k "pre_history_deposit_opens_no_day or non_network_realized_failure"` printed `16 passed, 181 deselected`. The transient control `test_ccxt_member_transient_realized_read_failure_retries_the_job` and the rate-limit and permanent-token arms stay GREEN (whole module: `197 passed`).

### N39, the composite clip's mark half

Neuter: `first_mark_day=_first_mark_day,` becomes `first_mark_day=None,` at the composite call site. Command: `pytest tests/test_stitch_composite_job.py -k "deposit_older_than_85_days" ...`.

```
E   assert 4.8173076923076925 == 0.009615384615384616 ± 9.6e-06
FAILED tests/test_stitch_composite_job.py::test_ccxt_member_binance_deposit_older_than_85_days_is_not_published_as_pnl
1 failed, 196 deselected in 5.23s
cmp: identical
1 passed, 196 deselected in 5.21s
```

(Run against the code before a no-behaviour reformat of one F1 line into two statements; the composite call-site block is unchanged by that reformat.)

### N41 to N44, the pure helper's arms

Command for each: `pytest tests/test_okx_reach_guard.py -k "TestDropBinanceFlowsBeforeTheSeries" -q --no-cov -p no:cacheprovider --tb=line`.

- N41, funding half: first-P&L records built from `list(realized)` alone.
  ```
  E   AssertionError: assert [] == ['2026-09-03']
  FAILED ...TestDropBinanceFlowsBeforeTheSeries::test_a_funding_day_before_the_first_realized_day_opens_the_series
  1 failed, 3 passed, 27 deselected in 6.14s
  cmp: identical
  4 passed, 27 deselected in 5.77s
  ```
- N42, boundary: keep comparison `>=` becomes `>` for flows and instants.
  ```
  E   AssertionError: assert [] == ['2026-09-05']
  FAILED ...TestDropBinanceFlowsBeforeTheSeries::test_a_flow_on_the_clip_day_is_kept
  1 failed, 3 passed, 27 deselected in 5.55s
  cmp: identical
  4 passed, 27 deselected in 6.03s
  ```
- N43, empty case: when no candidate day exists, empty the instants and return `[]`.
  ```
  E   AssertionError: assert [] == [ExternalFlow...uantity=None)]
  FAILED ...TestDropBinanceFlowsBeforeTheSeries::test_no_pnl_day_and_no_mark_clips_nothing
  1 failed, 3 passed, 27 deselected in 6.77s
  cmp: identical
  4 passed, 27 deselected in 6.47s
  ```
- N44, in place: `instants[:] = kept_instants` becomes `instants = kept_instants`.
  ```
  E   AssertionError: assert ['2026-09-04', '2026-09-05'] == ['2026-09-05']
  E   AssertionError: assert ['2026-09-01'... '2026-09-06'] == ['2026-09-03', '2026-09-06']
  FAILED ...TestDropBinanceFlowsBeforeTheSeries::test_a_flow_on_the_clip_day_is_kept
  FAILED ...TestDropBinanceFlowsBeforeTheSeries::test_the_instants_list_is_filtered_in_place_and_stays_the_same_object
  2 failed, 2 passed, 27 deselected in 6.56s
  cmp: identical
  4 passed, 27 deselected in 10.63s
  ```
  The neuter also turned `test_a_flow_on_the_clip_day_is_kept` RED, because that case asserts the instants' contents too; the named case is RED as required.

## Gates

- Task 1 verify: `394 passed` (three files, `-n 4`), the nav_twr `python -I` check printed `nav_twr check ok`.
- `-k "binance or Binance"` sweep (Task 1): `5530 passed, 189 warnings in 63.81s`.
- Task 2 verify: `256 passed` (stitch composite, marks composite, reach guard); F1 `15 passed`.
- Full analytics suite, `pytest tests -q --no-cov -p no:cacheprovider -n auto --dist loadgroup`: `23359 passed, 104 skipped, 2 xfailed, 1229 warnings in 409.84s (0:06:49)`. The skips and xfails are pre-existing (marker-driven), none added here.
- Strict mypy (CI line): `Success: no issues found in 152 source files`.
- `node scripts/verify-plan-anchors.mjs` on this plan: `claims: 10 checked`, `OK: 1 plan file(s), no stale claims.`, exit 0.

## Deviations from Plan

**1. [Rule 1 - Bug in the plan's oracle] R3-H1 expected row formula.**
- **Found during:** Task 1 RED run (the control arm was RED on HEAD, where the plan says GREEN).
- **Issue:** the plan states the row equals `(nav[d] - nav[base] - 5000) / nav[base]`. `services/nav_marks_apply.py` rule 5 says a flow on a gap day sits in the BASE: `base = level(p) + sum(F_gap)` and `r = (M_d - base - F_d) / base`. The measured control row was 0.000571, which is `60 / (nav[base] + 5000)`, not `60 / nav[base]`.
- **Fix:** the expected value is `(nav[probe] - nav[base] - 5000) / (nav[base] + 5000)`, still computed from the fixture's own NAV dict and stated from the documented rule (an independent statement, not read back from the code). Both RED arms still print about 0.05 on HEAD and the control is GREEN on HEAD. R3-H2 is unaffected (its deposit is on the mark day itself, so the plan's `10 / nav[96]` is right).
- **Files:** `tests/test_okx_reach_guard.py`. **Commit:** 4f4d791cf.

**2. [Rule 3 - mypy] Composite call site uses `... or []`.** `external_flows` is `list[ExternalFlow]` in `_reconstruct_ccxt_member`, while the helper's return is Optional (the derive's). The call site is inside `if venue == "binance" and external_flows:`, so the list is never None there; `or []` satisfies strict mypy without changing behaviour. **Commit:** 4f4d791cf.

**3. Test ordering in R3-H2.** The fetch-`since == 0` assertion runs after the row assertions, so the RED run prints the row value (4.8173) rather than failing first on `since`. No assertion was weakened.

**4. Acceptance wording.** Two dated notes in `job_worker.py` that said "the flow floor's day" were reworded to "the flow-floor date" so the plan's own `grep -c "flow floor's day"` acceptance is 0.

Otherwise: plan executed as written. No auth gates, no checkpoints.

## Known Stubs

None.

## Threat Flags

None. The extra `read_key_marks` call is a read of the key's own rows through the existing helper; the clip log line carries counts and an ISO day only (T-274-34).

## Notes for the orchestrator

- Add `- [ ] 274-08-PLAN.md` to ROADMAP `### Phase 274` and move `**Plans:**` to 8 (this executor did not touch ROADMAP or STATE).
- VERIFICATION truth 6 can be re-verified; SECURITY W-1 and W-2 move from routed to mitigated (T-274-28, T-274-29).
- CHANGELOG themes: Fixed (a Binance deposit older than 85 days no longer published as P&L on marks-owned days, derive and composite; a dead composite member key degrades only its own leg), Changed (Binance flows fetched from history again, clipped at the series start; reverses 274-05's bound), Tests (R3-H1 and R3-H2 pins, clip gates in both paths, F1 arms, restored pins), Notes (R3-M1 named limit: clustered fills, about 950 a day, `read_deadline`; the venue's deposit-history premise is unverified).
- `T-274-32` (accepted): the Binance transfer fetch walks about 229 ninety-day windows per kind from the epoch again; the composite member's fetch has no per-crawl bound beyond the stitch job's handler timeout. 0 Binance keys on PROD.

## Self-Check: PASSED

- Files exist: `services/nav_twr.py`, `services/job_worker.py`, the eight test files, this SUMMARY.
- Commits present on `worktree-agent-274-08`: `4f4d791cf`, `0247c9065`, `3f76faa70`; `git rev-list --count 82894494e..HEAD` printed 3 before this SUMMARY's own commit.
- Acceptance greps: `def _drop_binance_flows_before_the_series` 1, call sites 2 (3 matches with the definition), `flow floor's day` 0, `Binance 85d = its income reach` 0, `_is_ccxt_network_error_class(_realized_verdict.error_class)` 1, `about 950 fills a day` 1, `about 1600|1600/day|up to about 1500` 0, `bounds Binance flows by it` 0.
