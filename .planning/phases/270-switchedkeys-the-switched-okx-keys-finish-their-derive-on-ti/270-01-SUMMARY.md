---
phase: 270-switchedkeys-the-switched-okx-keys-finish-their-derive-on-ti
plan: 01
subsystem: analytics-service / switched OKX derive
tags: [okx, unit-switch, derive_broker_dailies, defer_compute_job, late-close, DEBT-03]
requires: []
provides:
  - "a switched OKX derive that waits for a late latest-day BTC close (defer, no attempt burned) instead of ending failed_final"
  - "private late-close harness: fake queue restating the SQL accounting, mutable closes store, writer stub, pinned clock, bounded drive loop"
affects: [270-02]
tech-stack:
  added: []
  patterns:
    - "private sentinel returned up from a nested closure and checked at the call site before the generic isinstance(str) branch (mirrors okx_archive_job._defer_job)"
key-files:
  created:
    - analytics-service/tests/fixtures/okx_switched_late_close_harness.py
    - analytics-service/tests/test_okx_switched_late_close.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_benchmark_since_census.py
    - analytics-service/tests/test_okx_unit_switch_derive.py
key-decisions:
  - "Constants stay at CONTEXT's values: 900 s defer, 06:00Z cutoff on the UTC day after the latest completed day, 60 s writer bound"
  - "Cause detected by the predicate latest_close_day not in closes_by_day, never by the token; the empty-store site and every anchor cause keep today's refusal (D-B)"
  - "The shared reaper-threshold test is not edited; the arithmetic is recorded below"
requirements-completed: [DEBT-03]
status: complete
actuals:
  tokens: 11400
  tasks: 2
  commits: 3
plan_head_before: dad1dbc8183c671fbcf6d5edb35de3683ab8bd36
plan_head_after: 650e045287c0c6cd3c0d065b791d0c4a7b48282c
completed: 2026-12-09
---

# Phase 270 Plan 01: late latest-day BTC close no longer ends a switched OKX derive failed_final Summary

**A switched OKX derive whose latest completed day's BTC close is not stored yet asks the writer once, re-reads, and before 06:00Z of the next UTC day defers 15 minutes through the claim-token-fenced `defer_compute_job` (no attempt burned); at or after the cutoff today's transient refusal stands unchanged.**

## What was built

- `services/job_worker.py`: four `_SWITCH_CLOSE_*` constants (defer 900 s, cutoff 6 h after 00:00Z of the next day, writer bound 60 s, the private sentinel `switch_close_pending`, deliberately outside `_UNIT_SWITCH_TRANSIENT_TOKENS` and `_UNIT_SWITCH_DETAIL_TOKENS`), `_switch_close_cutoff`, `_land_latest_switch_close` (the bounded `get_benchmark_returns("BTC", days=2, since=<latest day>, require_persist=True)` call; a failure is logged by class name only, a programming error also goes to Sentry, all paths return normally), `_defer_switch_close` (mirrors `_check_circuit_breaker`'s defer; lost ownership becomes DEFERRED, any other error is re-raised for `dispatch`), the new branch in `_book_switched_series` right after `closes_by_day` is built (before the held-transfer loop and `split_daily_pnl_at_switch`, so a landed close reaches both), and the sentinel check as the FIRST check at the call site.
- `tests/fixtures/okx_switched_late_close_harness.py` (private): `ClosesStore`, `WriterStub`, `FakeQueue` (each method quotes the `baseline.sql` text it restates), `run_claim` (the real `dispatch` per claim), `drive` (bounded at 40 iterations).
- `tests/test_okx_switched_late_close.py`: arms `test_late_close`, `test_writer_lands[at_first_claim|after_sources_return]`, `test_never_arrives`, `test_transfer`, `test_late_close_strategy`, each selected by node id.
- `tests/test_benchmark_since_census.py`: the one new `EXPECTED_SINCE_SITES` row `("job_worker.py", "_land_latest_switch_close"): 1`.
- `tests/test_okx_unit_switch_derive.py`: `test_no_close_for_the_latest_completed_day_refuses_transient` pinned at 06:30Z with the writer stubbed down, asserting the writer call shape and `closes_reads == 2`.

## Commits

| Commit | Message |
|---|---|
| 815b28edd | feat(270-01): a switched OKX derive waits for a late latest-day BTC close instead of failing final (fix, harness, `test_late_close`, census row, edited existing test) |
| 28417cc6a | test(270-01): late-close arms - the writer lands it, the close never lands, a transfer on the latest day, strategy mode |
| 650e04528 | test(270-01): drop an unused helper and import from the late-close harness |

Pre-fix base commit (plan 02's parent for pre-fix runs if needed): `dad1dbc8183c671fbcf6d5edb35de3683ab8bd36`. sha256 of the pre-fix `analytics-service/services/job_worker.py`: `6766a94e8b4ff14b318e991fa89eded91d095f6e9d2de78e72e544bb6bf99273`. Task 1's sha `815b28edd` is the parent plan 02 uses for pre-fix runs (`git show dad1dbc81:analytics-service/services/job_worker.py` reproduces the pre-fix file; verify with the sha256 above). Byte backups: `$SCRATCH/job_worker.prefix.py` (pre-fix) and `$SCRATCH/job_worker.fixed.py` (fixed).

## PROOF-01 N0 (pre-fix RED, ROADMAP SC-2 "RED on today's scheduling")

Run against the UNMODIFIED `job_worker.py` (the Task 1 test file and harness, no fix). Command, from `analytics-service/`:

```
python3 -m pytest "tests/test_okx_switched_late_close.py::test_late_close" -q -p no:cacheprovider
```

First run (summary line): `FAILED tests/test_okx_switched_late_close.py::test_late_close - AssertionError...` / `1 failed in 72.15s`. Re-run with `--tb=short`, filtered to the assertion lines, gave the first assertion line verbatim (`1 failed in 39.73s`):

```
E   AssertionError: test_late_close: the late close ended the night status=failed_final attempts=3 at=2026-12-08T00:42:30+00:00 last_error='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: switch_anchor_unpriced)' claims=[('00:40:00', 'failed'), ('00:40:30', 'failed'), ('00:42:30', 'failed')] (expected done after deferrals)
E   assert 'failed_final' == 'done'
```

The failure is the arm's own assertion (not a collection error); the red state was not committed.

## GREEN lines

- `python3 -m pytest "tests/test_okx_switched_late_close.py::test_late_close" -q -p no:cacheprovider` -> `1 passed`
- `...::test_never_arrives` -> `1 passed`; `...::test_writer_lands` -> `2 passed`
- `tests/test_okx_switched_late_close.py` in full -> `6 passed`
- `tests/test_benchmark_since_census.py tests/test_okx_unit_switch_derive.py` -> `55 passed`

## Pass counts (baseline before any edit, then after)

| File | Baseline | After |
|---|---|---|
| tests/test_okx_switched_late_close.py | n/a (new) | 6 passed |
| tests/test_okx_unit_switch_derive.py | 45 passed | 45 passed |
| tests/test_okx_unit_switch_key_mode.py | 11 passed | 11 passed |
| tests/test_okx_unit_switch_edges.py | 56 passed | 56 passed |
| tests/test_okx_unit_switch_readers.py | 8 passed | 8 passed |
| tests/test_okx_transfer_flows_switched.py | 43 passed | 43 passed |
| tests/test_okx_transfer_flows_derive.py | 16 passed | 16 passed |
| tests/test_derive_broker_dailies_dualmode.py | 116 passed | 116 passed |
| tests/test_okx_sparse_first_mark.py | 18 passed | 18 passed |
| tests/test_unit_switch_founder_pin.py | 3 passed | 3 passed |
| tests/test_okx_reach_guard.py | 16 passed | 16 passed |
| tests/test_unit_switch_series.py | 34 passed | 34 passed |
| tests/test_benchmark_since_census.py | 10 passed | 10 passed |
| tests/test_job_worker.py | 141 passed, 1 skipped | 141 passed, 1 skipped |
| tests/test_main_worker.py | 103 passed | 103 passed |

mypy strict, exactly as CI runs it (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 151 source files`.

## Reach check (no harness-using test reaches the writer unstubbed)

A line appending `PYTEST_CURRENT_TEST` to a reach log was inserted as the first statement of the new branch (local `import os`), and the eleven harness-using files (the first eleven of the baseline list, without the new file) ran serially: 366 passed. The log held exactly one line:

```
tests/test_okx_unit_switch_derive.py::TestRefusalsKeepTodaysNamedFailure::test_no_close_for_the_latest_completed_day_refuses_transient (call)
```

That is the edited test, which stubs the writer. The neuter was restored with `cp $SCRATCH/job_worker.fixed.py analytics-service/services/job_worker.py`; `cmp` against the backup printed nothing and exited 0, and a grep for the inserted line found 0 occurrences. No other test needed a pin.

## Additional measurements (advisor-prompted, one-off, not committed)

- A DEFERRED claim wrote no `read_incomplete` marker and enqueued no compose: its capture held only the `defer_compute_job` rpc and no upsert. The post-cutoff FAILED claim of the `test_never_arrives` drive held the `enqueue_compute_job` rpc (the compose enqueue) and an `allocator_equity_derived` upsert (the marker). Both claims also carry the same `nav_mark_refusal` delete, which runs before the booking and is today's behaviour. (Plan 02's `test_no_marker` pins this properly.)
- A non-lost-ownership defer error (`RuntimeError`) is not swallowed: `dispatch` classified it and the row went `failed_retry` (not DEFERRED). The only enclosing `except` around the call site is `NavReconstructionError`.

## Acceptance criteria

All Task 1 and Task 2 greps were run: the four new `job_worker.py` symbols each count 1; the new census row counts 1 and the `run_derive_broker_dailies_job` row still counts 1; `require_persist=True` appears 1 time in `test_okx_unit_switch_derive.py`; `test_late_close` 1 definition; the four other arm names 4 definitions; the private harness file present. `git diff --stat dad1dbc81 HEAD -- analytics-service/tests/fixtures/okx_unit_switch_derive_harness.py supabase/migrations analytics-service/tests/test_okx_transfer_flows_switched.py` printed nothing (the plan names `887b2cabf`, the plan-time base; the executed base is `dad1dbc81`).

## Decisions made

- The pinned `_utc_now` seam decides the cutoff; the raw `_now_utc` that derives `latest_close_day` is NOT moved (about 30 test files pin `_utc_now` to fixed dates). The harness therefore pins only the time of day, always on the real UTC date (documented in the harness docstring; a midnight-straddling run races the real clock, as the shared harness does).
- Strategy mode reaches the same branch; a deferred strategy-mode claim calls the status bridge with the job as trigger, so the strategy reads `computing` while the close is pending (RESEARCH A2, accepted, pinned by `test_late_close_strategy`). The four affected keys are key mode.

## Reaper-threshold arithmetic (`TestReaperThresholdInvariant`, `tests/test_main_worker.py`)

That test does not model a defer and is NOT edited. On paper its pessimistic 4-hop ceiling of 43,920 s plus a 6 h defer (21,600 s) is 65,520 s, which is more than the reaper's 16 h (57,600 s). The defer applies only before 06:00Z of the day after the latest completed day, and a real switched chain after the close lands takes minutes, so the 16 h headroom is real.

## SC-1 note

SC-1 (writer named, arrival measured) is recorded in CONTEXT `### SC-1 measurement` and is cited, not re-measured: the writer is `services.benchmark.get_benchmark_returns`; arrivals over the 30 nights 2026-11-08..12-07 were 00:05Z on 15, 00:10Z-00:28Z on 13, and 01:49Z on 2 (the latest 01:49:35Z on 2026-12-02, after key `dd0876fa`'s derive ended `failed_final` at 01:48:51Z).

## Deviations from Plan

None to the fix. Three test-harness notes, none a deviation of behaviour:

1. **[Rule 3 - hygiene] The harness patch list is the shared list with the four planned changes plus three inlined defaults.** The funding, transfers and `read_key_marks` patches are inlined to their default empty answers (the shared harness takes them as parameters this harness does not need), so the "verbatim copy with exactly four changes" is true of the patch targets, not of every parameter. Commit 815b28edd.
2. **[Rule 1 - cleanup] An unused `late_closes_date` helper and its `date` import were removed from the harness** (they were never used). Commit 650e04528.
3. **The `test_late_close` arm's per-claim "no marker" assertion was reduced to "a deferred claim wrote no csv rows"**; the marker/compose absence is measured in the one-off above and pinned by plan 02's `test_no_marker`.

## Known Stubs

None.

## Threat Flags

None. The new surface (a bounded call to the existing benchmark writer, a claim-token-fenced defer RPC) is the plan's threat model T-270-01 to T-270-06; log lines carry class names and a closed literal only.

## Self-Check: PASSED

- Files present: `analytics-service/tests/fixtures/okx_switched_late_close_harness.py`, `analytics-service/tests/test_okx_switched_late_close.py`, and the modified `job_worker.py`, census and existing test.
- Commits 815b28edd, 28417cc6a and 650e04528 are on `wt/270-p01`.
- The fixed `job_worker.py` equals `$SCRATCH/job_worker.fixed.py` byte for byte.
