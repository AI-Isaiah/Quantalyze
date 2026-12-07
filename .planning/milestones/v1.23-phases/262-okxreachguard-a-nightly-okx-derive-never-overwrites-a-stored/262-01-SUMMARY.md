---
phase: 262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored
plan: 01
subsystem: analytics-service
tags: [okx, derive, reconcile, funding, bills-reach, guard]
requires: []
provides:
  - "_okx_bills_reach_day: one helper for the OKX bills walk's first UTC day"
  - "the non-switched OKX derive passes the reach to combine_realized_and_funding"
  - "build_switched_series bounds USD-side funding by bills_from_day"
affects: [analytics-service/services/job_worker.py, analytics-service/services/unit_switch_series.py, analytics-service/services/broker_dailies.py]
tech-stack:
  added: []
  patterns: ["real-combine derive over a stateful csv fake (D-03)", "PROOF-01 neuter from a byte backup"]
key-files:
  created: [analytics-service/tests/test_okx_reach_guard.py]
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/services/unit_switch_series.py
    - analytics-service/services/broker_dailies.py
decisions:
  - "D-05 (orchestrator, after plan check): the stitched member _reconstruct_ccxt_member is NOT touched in plan 01"
metrics:
  tasks: 3
  tests_added: 8
status: complete
actuals:
  tasks: 3
  commits: 2
plan_head_before: a6041ebcd3be6a2b6af0d7454925a5a54a8c67bf
plan_head_after: 5169168189d0ae36a8f800500117391b94dc4679
---

# Phase 262 Plan 01: OKX bills-reach guard Summary

A nightly OKX derive no longer rebuilds the days before the 93-day bills reach from funding alone: the non-switched derive passes the reach to the combiner on OKX only, and the switched builder drops USD-side funding older than `bills_from_day`, both from one helper, `_okx_bills_reach_day`.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 (tracer) | d55ab383f | fix(262-01): a nightly OKX derive passes the bills reach to the combiner |
| 2 | 516916818 | fix(262-01): the switched builder bounds its USD-side funding by the bills reach |
| 3 | (this SUMMARY's commit) | docs(262-01): summary |

`commits: 2` in the frontmatter is the measured count of code commits (`git rev-list --count plan_head_before..HEAD` taken before the SUMMARY commit); `plan_head_after` is the head of the second code commit, 516916818.

## What changed

- `services/job_worker.py`: new module-level `_okx_bills_reach_day(now_utc)` beside `_ccxt_full_history_verdict`; the non-switched `else:` call of `combine_realized_and_funding` in `run_derive_broker_dailies_job` passes `realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None`; `_book_switched_series` passes `bills_from_day=_okx_bills_reach_day(_now_utc)` (value-identical to the inline expression it replaced).
- `services/unit_switch_series.py` `build_switched_series`: one bound in the funding split loop, on the `day_iso <= last_usd_day` branch, so the whole USD run, the R2-02 early run and `usd_has_history` read one bounded `funding_usd_side`. Funding ON the reach day stays. One docstring sentence.
- `services/broker_dailies.py`: the `realized_reach_start` docstring paragraph only (no code).
- `tests/test_okx_reach_guard.py` (new, 8 arms): `TestNonSwitchedDeriveKeepsPreReachRows` (1), `TestOtherVenuesPassNoReach` (2, bybit and binance), `TestSwitchedBuilderBoundsUsdFunding` (4), `TestSwitchedDeriveKeepsPreReachRows` (1).

Not touched, verified against the merge-base: `services/okx_archive_rebuild.py`, `_ccxt_full_history_verdict` and its calls, the flow fetch, `_reconstruct_ccxt_member`, every shared test harness, `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json`. `git diff --stat` of `analytics-service/services` names exactly `job_worker.py`, `unit_switch_series.py`, `broker_dailies.py`.

## Verification

- New module: `8 passed`.
- Census baseline (before any production edit, new module excluded because it is untracked and would not exist at HEAD):
  `1 failed, 3556 passed, 1 skipped, 419 warnings in 86.91s (0:01:26)`. The one failure,
  `tests/test_nav_marks_reads.py::test_every_uniform_read_venue_stamps_its_read_time_where_it_reads`, came from running this census concurrently with my own edits and PROOF-01 neuters of `job_worker.py` (that test reads the file's source). Re-run alone on the finished tree: `37 passed`. So the true baseline reads 3557 passed, 1 skipped, which is the plan's planning reading.
- Census after (same command, now also collecting the new module):
  `3565 passed, 1 skipped, 419 warnings in 83.40s (0:01:23)`, which is 3557 plus the 8 new arms.
- mypy strict (the CI command): `Success: no issues found in 151 source files`.
- Task 1 verify list: `182 passed`. Task 2 verify list: `120 passed`.
- Acceptance counts: `def _okx_bills_reach_day` 1; non-comment `realized_reach_start=` in `job_worker.py` 1 (the plan's revised count); non-comment `exchange_module.OKX_BILLS_REACH_DAYS` 1 (inside the helper only); `day_iso < bills_from_day` 1; `bills_from_day=_okx_bills_reach_day(_now_utc)` 1; `is every caller today` in `broker_dailies.py` 0.

## RED at HEAD (captured before each fix, unmodified production code)

`red-head-task1.txt` (`$SCRATCH/262/`), the OKX arm fails by assertion on the stored row, the two other-venue arms pass:

```
E       AssertionError: assert -3.0058011963088763e-05 == 0.0123
E        +  where -3.0058011963088763e-05 = <built-in method get of dict object at 0x...>(('strat-1', '<today-103>'))
tests/test_okx_reach_guard.py:251: AssertionError
FAILED tests/test_okx_reach_guard.py::TestNonSwitchedDeriveKeepsPreReachRows::test_a_stored_row_older_than_the_bills_reach_survives_an_okx_derive
1 failed, 2 passed in 5.71s
```

`red-head-task2.txt`, the production builder still unmodified: the three bounded-funding builder arms and the switched derive arm fail on their DATE assertions, the reach-day pin passes:

```
E       assert '2026-11-03' >= '2026-11-09'
E       assert '2026-11-02' >= '2026-11-05'
E       AssertionError: assert 10 == 0          (len(usd_returns) for the pre-reach-only-funding arm)
E       assert False   (['2026-08-20', '2026-08-21', '2026-08-22', '2026-08-23', '2026-08-24', '2026-08-25', ...] all >= the reach)
FAILED ...TestSwitchedBuilderBoundsUsdFunding::test_pre_reach_usd_funding_does_not_open_the_usd_run
FAILED ...TestSwitchedBuilderBoundsUsdFunding::test_the_r2_02_early_run_is_bounded_too
FAILED ...TestSwitchedBuilderBoundsUsdFunding::test_only_pre_reach_usd_funding_leaves_no_usd_history
FAILED ...TestSwitchedDeriveKeepsPreReachRows::test_pre_reach_usd_funding_writes_no_row_before_the_reach
4 failed, 1 passed, 3 deselected in 5.81s
```

`red-head-task3.txt` does not exist: Task 3's stitched-member arm is out of plan 01 (D-05).

## PROOF-01 (each guard neutered ALONE from a byte backup)

**N1, the non-switched kwarg.** Backup `$SCRATCH/262/backup/job_worker.py.n1`. Deleted the one line containing `realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None,` in `run_derive_broker_dailies_job`. Run `-k "TestNonSwitchedDeriveKeepsPreReachRows or TestOtherVenuesPassNoReach"`:
```
E       AssertionError: assert -3.0058011963088763e-05 == 0.0123
FAILED tests/test_okx_reach_guard.py::TestNonSwitchedDeriveKeepsPreReachRows::test_a_stored_row_older_than_the_bills_reach_survives_an_okx_derive
1 failed, 2 passed in 6.24s
```
Restore: `cp $SCRATCH/262/backup/job_worker.py.n1 analytics-service/services/job_worker.py`; `cmp` of the two files printed nothing (silent). GREEN: `3 passed in 6.09s`.

**N4, the OKX-only condition.** Backup `$SCRATCH/262/backup/job_worker.py.n4`. Replaced `realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None,` with `realized_reach_start=_okx_bills_reach_day(_now_utc),`. Run, same `-k`:
```
E       AssertionError: assert '2026-09-01' == '2026-08-07'
E       AssertionError: assert '2026-09-01' == '2026-08-07'
FAILED tests/test_okx_reach_guard.py::TestOtherVenuesPassNoReach::test_old_funding_still_opens_the_series_off_okx[bybit]
FAILED tests/test_okx_reach_guard.py::TestOtherVenuesPassNoReach::test_old_funding_still_opens_the_series_off_okx[binance]
2 failed, 1 passed in 6.17s
```
The OKX arm stayed GREEN (the 1 passed). Restore with `cp` from the `.n4` backup; `cmp` silent. GREEN: `3 passed in 6.33s` (the whole module at that point; the 8-arm module is run after N2 below).

**N2, the builder's USD-side bound.** Backup `$SCRATCH/262/backup/unit_switch_series.py.n2`. Deleted the two lines `if bills_from_day is not None and day_iso < bills_from_day:` / `continue` in the funding split loop. Run `-k "TestSwitchedBuilderBoundsUsdFunding or TestSwitchedDeriveKeepsPreReachRows"`:
```
FAILED ...TestSwitchedBuilderBoundsUsdFunding::test_pre_reach_usd_funding_does_not_open_the_usd_run
FAILED ...TestSwitchedBuilderBoundsUsdFunding::test_the_r2_02_early_run_is_bounded_too
FAILED ...TestSwitchedBuilderBoundsUsdFunding::test_only_pre_reach_usd_funding_leaves_no_usd_history
FAILED ...TestSwitchedDeriveKeepsPreReachRows::test_pre_reach_usd_funding_writes_no_row_before_the_reach
4 failed, 1 passed, 3 deselected in 6.15s
```
The reach-day pin stayed GREEN (the 1 passed). Restore with `cp` from the `.n2` backup; `cmp` silent. GREEN: `8 passed in 6.20s`.

**N3** (the stitched member) is dropped with the member (D-05).

## Reconcile delete in the derive arm

Measured with a one-off probe of the same harness (OKX, real combiner, the stored row at today-103): the derive ended DONE with the reach at today-93, the first upsert at today-88 (the in-reach funding-only day), and NO `csv_daily_returns` delete was issued (the realized series is dense through the reach, so the reconcile has nothing absent to delete; the hull's lower end is the first upserted day). The arm's delete-bound assertions therefore hold vacuously on the dense series and would fail on a delete reaching before the reach.

## Census tests changed under the intent-change rule

None. No existing test was edited.

## Ageing risk (named, unchanged)

`grep -a -l fetch_funding_okx analytics-service/tests/test_*.py` lists 17 other modules. None of them runs `run_derive_broker_dailies_job`'s non-switched OKX path with the REAL combiner and non-empty literal-calendar-date funding inside today's reach: the derive harnesses patch the combiner or return empty funding; `test_stitch_composite_job.py` feeds OKX funding through the stitched member, which this plan does not guard; `test_okx_archive_apply.py` exercises the archive job (a separate call site). No such test is expected to age out of the reach because of this change.

## Deviations from Plan

None in code. Process notes:
- [Plan revision D-05] Task 3's steps 1 to 3 (stitched member) are skipped by the orchestrator's revision; new arms total 8 and the `realized_reach_start=` count is 1.
- The census baseline is contaminated by a concurrent run (see Verification); recorded, not chased.

## Known limits handed to part 2 and later plans

- `services/okx_archive_rebuild.py`'s docstring claim that its live-only call receives the derive's keyword arguments is now inaccurate, and its `live_first_day` can be earlier than the derive's span start. D-02 forbids editing it in part 1; part 2 (restore) owns it.
- The stitched OKX member (`_reconstruct_ccxt_member`) still receives unguarded funding. The composite stitch owns its series wholesale and deletes every stored row before its first day, so the guard there needs its own design (D-05). PROD holds no OKX composite member (measured 2026-11-28), so nothing is damaged today. Routed to a later plan of this phase.
- `_switched_key_usd` (key mode) still sums pre-reach USD funding through S; no reader states a pre-reach day there (deliberate non-change).
- Key mode goes through the same non-switched call and carries the guard; only strategy mode is tested (SC-1 names strategy mode).
- A funding-only-day edge: the guard drops by the fetch's reach, so a UTC midnight between the bills walk and `_now_utc` drops at most one extra funding day, and the reconcile then keeps that day's stored row (T-262-05, accepted).

## Next

Parts (2) restore and (3) lost mark follow as later plans of Phase 262, written from fresh PROD reads. The restore runs only after this fix is DEPLOYED on Railway (founder ruling, not just merged), or the next nightly derive flattens it again.

## Threat Flags

None. No new network endpoint, auth path, file access or schema change.

## Self-Check: PASSED

Created files exist (`analytics-service/tests/test_okx_reach_guard.py`, this SUMMARY); commits d55ab383f and 516916818 are ancestors of HEAD.
