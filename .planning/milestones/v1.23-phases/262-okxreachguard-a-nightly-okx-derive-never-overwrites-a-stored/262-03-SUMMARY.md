---
phase: 262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored
plan: 03
subsystem: analytics-service
tags: [okx, bybit, binance, nav-mark, derive, refusal, write-once]
requires: []
provides:
  - "the ccxt branch (OKX, Bybit, Binance) stores the closed UTC day's NAV mark right after its equity read, before any later read can refuse or raise"
  - "_nav_mark_written_early: the shared tail skips the writer when the early call ran, so one derive writes once and records a refused mark once"
affects: [analytics-service/services/job_worker.py]
tech-stack:
  added: []
  patterns: ["hoist a nested writer above the venue chain and call it from two sites behind a flag", "PROOF-01 neuter from a byte backup"]
key-files:
  created: [analytics-service/tests/test_nav_mark_before_refusal.py]
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_derive_broker_dailies_dualmode.py
    - analytics-service/tests/test_nav_marks_reads.py
    - analytics-service/tests/test_job_worker_deribit.py
decisions:
  - "The writer is hoisted inside the venue try block (8-space indent), right after the marks variable block, body unchanged"
  - "No explicit mypy declarations were needed: the hoist and the call left mypy strict clean"
metrics:
  tasks: 3
  tests_added: 9
status: complete
actuals:
  tokens: 8800
  tasks: 3
  commits: 2
plan_head_before: afe7dfac1b8def62208bfe0bfc9d9c5ac67c9bf7
plan_head_after: 3074eb7d124ac06260371e1d60d5cde4dd07ac97
---

# Phase 262 Plan 03: Save the balance reading before a refusal Summary

A refused OKX, Bybit or Binance derive whose equity read succeeded now stores that UTC day's NAV mark before any later read can refuse or raise: the nested writer is hoisted above the venue chain, called once right after the ccxt equity read, and the shared tail skips its own call through `_nav_mark_written_early`.

Founder ruling 2026-11-28, verbatim choice "Urgent phase now (Recommended)", scope item (3): "Save the balance reading before a refusal".

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 (tracer) + census follow-ups | 10b38bc37 | fix(262-03): a refused OKX, Bybit or Binance derive stores the day's mark it already read |
| 2 | 3074eb7d1 | test(262-03): every refusal after the ccxt equity read keeps the mark, one write per derive |
| 3 | (this SUMMARY's commit) | docs(262-03): summary |

`commits: 2` is the measured count of code commits (`git rev-list --count plan_head_before..HEAD` taken before the SUMMARY commit, base from the persisted ledger). Task 3 changed no code beyond what Task 1's commit carries (see "Census tests changed" for why the three census edits ride with Task 1: the commit had to be green).

## What changed

- `services/job_worker.py`, inside `run_derive_broker_dailies_job` only:
  1. one new flag `_nav_mark_written_early: bool = False` in the marks variable block;
  2. `async def _write_nav_mark_for_this_derive()` MOVED verbatim (body byte-identical apart from +4 indent) from after the exchange `finally:` to right after that block, before `if venue == "deribit":`; the banner's first paragraph is reworded to say where it is called, the rest of the banner moved with it, and the tail keeps a short comment with the convergence-point notes;
  3. ONE early-call block in the ccxt `else:` branch, right after the `_read_marked_equity_once_per_day` / `_read_okx_option_refusal_once_per_day` read and before the OKX `_read_stored_unit_segments()` refusal: `_stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()` then `_nav_mark_written_early = True`;
  4. the shared-tail call guarded by `if not _nav_mark_written_early:`.
- `tests/test_nav_mark_before_refusal.py` (new, 9 collected arms, 8 `def test_`): `TestARefusedDeriveKeepsItsMark` (realized refusal, funding refusal, bills timeout, rate limit, key-mode refusal, Bybit and Binance refusal, 7 ids) and `TestOneWritePerDerive` (clean derive writes once, a refused mark is recorded once and never fails the derive).

Not touched, verified against the merge-base: every unit-switch symbol (`git diff` of `job_worker.py` carries 0 lines naming `_read_stored_unit_segments`, `_resolve_unit_switch`, `_book_switched_series`, `_unit_segments_payload`, `_carry_older_points`), `tests/test_nav_marks_derive_apply.py`, `tests/test_nav_marks_writer.py`, `tests/conftest.py`, `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json`, and the Deribit, sFOX and MT5 branches.

## Verification

Census command (from `<verification>`), last lines, verbatim:

- Baseline (before any edit, new module not yet written): `3692 passed, 6 skipped, 411 warnings in 90.44s (0:01:30)` (`census-head.txt`)
- After the move alone (new module excluded, nothing else changed): `1 failed, 3691 passed, 6 skipped, 411 warnings in 156.73s (0:02:36)` (`census-after-move.txt`). The one failure is `tests/test_job_worker_deribit.py::test_no_per_account_dispatch_flag_source_scan`, see "Census tests changed". It is NOT a no-op move as predicted; fixed under the intent-neutral rule below. mypy after the move: `Success: no issues found in 151 source files`, identical to the baseline.
- After (all three tasks, new module included): `3701 passed, 6 skipped, 411 warnings in 82.47s (0:01:22)`, which is 3692 plus the 9 new arms.
- Whole analytics suite (every file under `tests/` except `test_metrics.py` and `test_qstats_gate.py`, whose local quantstats 0.0.81 differs from the 0.0.86 pin): `17870 passed, 107 skipped, 2 xfailed, 848 warnings in 445.74s (0:07:25)`, no failure. Run after the production change and the census edits.
- mypy strict (the CI command): baseline `Success: no issues found in 151 source files`; after the move `Success: no issues found in 151 source files`; final `Success: no issues found in 151 source files`.
- Task 1 verify list (`test_nav_marks_derive_apply`, `_reads`, `_writer`, `_refusal_record`, `test_okx_reach_guard`): `137 passed`.
- Acceptance counts: `async def _write_nav_mark_for_this_derive` 1; `await _write_nav_mark_for_this_derive()` 2; non-comment `_nav_mark_written_early` 3; the def precedes the chain (awk exit 0); shared harnesses `git diff --quiet` exit 0; unit-switch lines in the diff 0; ledger files in the diff 0.

## Explicit declarations added for mypy

None. mypy strict reported no `has-type` or any other error once the def sat above the first assignments of `equity`, `balance_error`, `open_unrealized_usd`, `upnl_unreadable`, `account_state`, `cash_basis_open_profit_usd` and `cash_basis_open_profit_native` (they are read only under their own venue's condition at run time, and the nested def sees them when it runs).

## RED at HEAD (captured on unmodified production code)

`red-head-task1.txt` (tracer arm, before the move): failed by assertion on the spy's call count, outcome FAILED as expected, not a harness error:

```
E       AssertionError: expected exactly one mark written before the refusal, saw 0
E       assert 0 == 1
FAILED tests/test_nav_mark_before_refusal.py::TestARefusedDeriveKeepsItsMark::test_a_realized_read_refusal_after_the_equity_read_stores_the_mark
1 failed in 5.02s
```

`red-head-task2.txt` (whole module on `job_worker.py` from `10b38bc37~1`, restored from the `.task2` backup with `cp`, `cmp` silent): the seven refusal/raise ids fail by assertion on the write spy, the two `TestOneWritePerDerive` arms pass, as predicted:

```
E       AssertionError: expected exactly one mark written before the refusal, saw 0   (x7)
FAILED ...TestARefusedDeriveKeepsItsMark::test_a_realized_read_refusal_after_the_equity_read_stores_the_mark
FAILED ...TestARefusedDeriveKeepsItsMark::test_a_funding_read_refusal_stores_the_mark
FAILED ...TestARefusedDeriveKeepsItsMark::test_a_bills_timeout_stores_the_mark
FAILED ...TestARefusedDeriveKeepsItsMark::test_a_rate_limit_stores_the_mark
FAILED ...TestARefusedDeriveKeepsItsMark::test_a_key_mode_refusal_stores_the_mark
FAILED ...TestARefusedDeriveKeepsItsMark::test_a_bybit_or_binance_refusal_stores_the_mark[bybit]
FAILED ...TestARefusedDeriveKeepsItsMark::test_a_bybit_or_binance_refusal_stores_the_mark[binance]
7 failed, 2 passed in 5.01s
```

## PROOF-01 (each guard neutered ALONE from a byte backup)

**N1, the early call.** Backup `$SCRATCH/262-03/backup/job_worker.py.n1`. Deleted exactly the two statements `_stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()` and `_nav_mark_written_early = True` in the ccxt branch (`git diff --stat`: 2 deletions). Run on the module:

```
E       AssertionError: expected exactly one mark written before the refusal, saw 0   (x7)
FAILED ...test_a_realized_read_refusal_after_the_equity_read_stores_the_mark
FAILED ...test_a_funding_read_refusal_stores_the_mark
FAILED ...test_a_bills_timeout_stores_the_mark
FAILED ...test_a_rate_limit_stores_the_mark
FAILED ...test_a_key_mode_refusal_stores_the_mark
FAILED ...test_a_bybit_or_binance_refusal_stores_the_mark[bybit]
FAILED ...test_a_bybit_or_binance_refusal_stores_the_mark[binance]
7 failed, 2 passed in 4.89s
```

Both `TestOneWritePerDerive` arms stayed GREEN: with the early call gone the tail writes once and records once, so those arms pin the flag, not the call. Restore: `cp job_worker.py.n1 services/job_worker.py`; `cmp` printed nothing (silent). GREEN: `9 passed in 4.83s`.

**N2, the tail guard.** Backup `$SCRATCH/262-03/backup/job_worker.py.n2`. Replaced `    if not _nav_mark_written_early:` with `    if True:`. Run on the module:

```
E       AssertionError: the early call stored the mark, so the tail must not write it again: 2
E       assert 2 == 1   (clean derive: 2 writes)
E       AssertionError: assert 2 == 1   (refused mark: 2 records)
FAILED ...TestOneWritePerDerive::test_a_clean_derive_writes_the_mark_once
FAILED ...TestOneWritePerDerive::test_a_refused_mark_is_recorded_once
2 failed, 7 passed in 4.90s
```

The seven refusal arms stayed GREEN (they expect at least the early write, which a second write at the tail does not remove: refused derives return before the tail). Restore with `cp` from the `.n2` backup; `cmp` silent. GREEN: `9 passed in 4.82s`.

## Refusal-writes-nothing grep list and status

`grep -a -l -E "_writes_other_than_marker|assert_refusal_cost_nothing|read_incomplete:|marks nothing|writes nothing|\[\"upserts\"\] == \[\]|\[\"deletes\"\] == \[\]" analytics-service/tests/test_*.py` lists 24 files (benchmark_refresh, benchmark_since, computation_error_provenance_census, derive_broker_dailies_dualmode, derive_allocator_equity_job, job_worker, ledger_refresh_composite_nondestructive, ledger_refresh_nondestructive, legacy_allocator_jobs_retired, live_db_dsn, mt5_derive_branch, mt5_handover, nav_marks_allocated, nav_marks_l4_read, nav_marks_apply, nav_marks_derive_apply, okx_unit_switch_key_mode, stitch_composite_job, sync_trades_enqueue_failure_bridge_live, sync_trades_store_truth, seedhold_bound, trade_read_store_live, trade_read_store, writer_residual_parity). All green after the change in the whole-suite run above; only `test_derive_broker_dailies_dualmode.py` needed an edit.

## Census tests changed (intent-change rule)

The census, not the plan's prediction, was the authority. The predicted `test_a_rate_limited_read_defers_to_the_429_arm_and_marks_nothing` did NOT go red (its capture reads only `upserts` and `rpc_calls`, and the mark seam's `nav_mark_refusal` clear is a delete). Three other tests did, each solely because of the mark seam:

1. `tests/test_derive_broker_dailies_dualmode.py`, `TestStrategyModeRefusal._assert_nothing_else_written` (9 ids red: the `[complete]`, `[computing-over-published-headline-with-null-by-basis]`, three retryable-refusal and four `no-numbers-exist` cases). The failure was the one assertion on `capture["deletes"]` seeing the owner-only `_clear_nav_mark_refusal` delete on `allocator_equity_derived` (`kind = nav_mark_refusal:<key>`). Narrowed that ONE assertion to exclude exactly that table plus a `nav_mark_refusal:` kind prefix, with the dated note `# 2026-11-28 Phase 262 part 3: the mark seam runs before the refusal (SC-4), so its owner-only row is expected here.` No other line changed; the upsert and rpc assertions still bite. All 115 tests in the file pass.
2. `tests/test_nav_marks_reads.py`, `test_every_uniform_read_venue_stamps_its_read_time_where_it_reads`: the source-count pin `count("await _write_nav_mark_for_this_derive()") == 1` is now `== 2` (the early call and the guarded tail), with the dated note. It still fails on a third site.
3. `tests/test_job_worker_deribit.py`, `test_no_per_account_dispatch_flag_source_scan`. NOT the plan's stated trigger (the mark seam running before a refusal): the test anchored on the FIRST line containing `if venue == "deribit":`, and the hoisted writer now carries its own indented copy of that line above the venue chain, so the 400-line window no longer reached `combine_native_ledger(`. The pin's intent (the Deribit branch computes native returns unconditionally) is untouched; only the anchor moved, to the chain head's exact line `'        if venue == "deribit":'` (8 spaces). Dated note added. Flagged here because it is a deviation from "any other new failure is a regression: fix the code, never the test": the alternative was rewording one line of the verbatim-moved writer body, which the plan forbids.

These three edits ride in Task 1's commit (10b38bc37) so that commit is green on its own.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The move was not a census no-op: the Deribit source scan anchored on the first `if venue == "deribit":`**
- **Found during:** Task 1 step 3 (census after the move)
- **Issue:** see census item 3 above
- **Fix:** anchor the scan on the chain head's exact line; no production line reworded
- **Files modified:** `analytics-service/tests/test_job_worker_deribit.py`
- **Commit:** 10b38bc37

**2. [Rule 1 - Intent change] Two further census tests followed the seam (predicted test did not go red)**
- **Found during:** Task 1 step 5 / Task 3 (full-suite run)
- **Fix:** census items 1 and 2 above
- **Commit:** 10b38bc37

Process notes:
- The census edits sit in Task 1's commit rather than Task 3's, so each commit is green. Task 3 therefore produced no code commit.
- I first added the `Co-Authored-By`/`Claude-Session` trailers the harness reminder asked for, and the commit was blocked; the founder's standing rule (no AI authorship attribution) wins, so the commits carry none.

## Named limit for routing (Deribit, sFOX, MT5)

Deribit, sFOX and MT5 still write the mark only at the shared tail (their own branches, D-06). A planning grep counted 7, 5 and 20 refusal-or-raise statements in each branch's line range after its own mark read time. These are grep counts, NOT confirmed mark losses. They route with the D-05 follow-up phase (measure each, fix any confirmed loss).

Behaviour changes worth the reader's attention:
- An OKX derive refused by the stored-unit-segments check (`daily_pnl_non_usd_okx`) now stores its mark too, because the early call precedes that refusal (as the plan places it). The mark is the venue's USD `totalEq`, built by the unchanged `build_mark_read`.
- A retry of a refused derive finds the day's mark already stored: OKX skips its option read (W1), Bybit and Binance skip the marked-equity read (W3), and the writer returns the stored row (write-once).

## Known Stubs

None.

## Threat Flags

None. No new network endpoint, auth path, file access or schema change; the writer is the existing one.

## Self-Check: PASSED

Created files exist (`analytics-service/tests/test_nav_mark_before_refusal.py`, this SUMMARY); commits 10b38bc37 and 3074eb7d1 are ancestors of HEAD.
