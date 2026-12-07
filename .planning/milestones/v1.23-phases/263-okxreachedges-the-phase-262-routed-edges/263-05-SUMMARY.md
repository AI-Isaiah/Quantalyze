---
phase: 263-okxreachedges-the-phase-262-routed-edges
plan: 05
subsystem: analytics-service
tags: [mt5, marks, nav-mark, refusal, early-write, same-day-retry, sc-4]
status: complete

requires:
  - phase: 263-04
    provides: "the Deribit early write, the measured MT5 refusal table and reassignment census, and the new test module"
provides:
  - "The MT5 early mark write: an MT5 derive stores the closed UTC day's mark right after its account read, currency classification and BTC closes read, before the deal-classification, NAV reconstruction and material-equity refusals, and below both server-clock refusals"
  - "The writer's already-stored-mark check widened from OKX alone to OKX, Deribit and MT5, so a same-day retry whose new read is untrustworthy records no refusal for a day the first attempt already marked"
affects: [263-07]

actuals:
  tokens: 5625     # chars/4 over the realized diff of the three task commits (22501 chars)
  tasks: 3
  commits: 3       # measured: git rev-list --count plan_head_before..plan_head_after, before this SUMMARY's own commit
plan_head_before: 80a832452ccdbc32b4dbaaa3062f2b767ada80ff
plan_head_after: 474e504bb
commits: 3

tech-stack:
  added: []
  patterns:
    - "MT5 joins ccxt and Deribit on 262 plan 03's early-write shape; the shared tail is guarded by `_nav_mark_written_early`"

key-files:
  created: []
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_nav_mark_before_refusal_venues.py
    - analytics-service/tests/test_nav_marks_reads.py

key-decisions:
  - "The MT5 server-clock gate is unchanged and still refuses before any write: the founder's 155.1 D-01 rule, kept by his ruling of 2026-12-01 (verbatim choice \"Keep refusing (Recommended)\", recorded in 263-CONTEXT.md \"SC-4 MT5 clock gate\"). The early write sits below both clock refusals."
  - "The retry check is widened by one venue tuple, `venue in (\"okx\", \"deribit\", \"mt5\")`; Bybit and Binance keep their W3 branch."

requirements-completed: []
---

# Phase 263 Plan 05: SC-4 MT5 early mark and the same-day retry Summary

An MT5 derive now stores the closed UTC day's mark right after its account read (below the kept server-clock gate), so an unclassifiable deal, a NAV reconstruction refusal and the material-equity-over-fewer-than-two-days refusal can no longer throw the night's mark away; and a same-day retry on Deribit or MT5 whose new read is untrustworthy keeps the mark the first attempt stored instead of recording a refusal for that day.

## What shipped

1. `services/job_worker.py`, `run_derive_broker_dailies_job`, MT5 branch: ONE block (a 5-line comment, the four writer inputs `equity = _mt5_equity`, `balance_error = False`, `open_unrealized_usd = _mt5_equity - _mt5_balance`, `upnl_unreadable = False`, then `_stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()` and `_nav_mark_written_early = True`) after the native-unit skip set-up and immediately before the `# (e) THE combine` comment and its `try:`. The four assignments are the same values the branch assigns later (those lines stay), per 263-04's reassignment census. The block sits after both server-clock refusals.
2. `services/job_worker.py`, `_write_nav_mark_for_this_derive`, the refused-mark branch: its stored-mark lookup condition changed from `venue == "okx"` to `venue in ("okx", "deribit", "mt5")`, with the comment extended. Nothing else in the writer changed.
3. `tests/test_nav_marks_reads.py`: the writer call-count pin 3 -> 4 in the same commit as the MT5 call site, with the dated `# 2026-12-01 Phase 263 SC-4` note extended (Deribit and MT5 each write early; sFOX's site lands in 263-07).
4. `tests/test_nav_mark_before_refusal_venues.py`: a private MT5 scaffold `_derive_mt5` (copied from `run_mt5`'s patch list, shared harnesses imported and never edited), plus 11 new cases: `TestAnMt5RefusalKeepsItsMark` (unclassifiable deal, NAV reconstruction, material equity over one day, and the clock-mismatch pin), `TestOneWritePerDeriveOnMt5` (USD, BTC, refused mark) and `TestASameDayRetryKeepsTheStoredMark` (Deribit and MT5, each a good and an untrustworthy read). The Deribit scaffold `_derive_deribit` gained one optional `stored_nav` keyword (default `None`, which keeps every 263-04 arm unchanged) to seed the day's stored row.

## Commits

| Commit | Message |
|--------|---------|
| a9ae2c1a7 | fix(263-05): a refused MT5 derive stores the day's mark below the kept clock gate |
| c87993bb8 | fix(263-05): a same-day retry keeps the stored mark on Deribit and MT5 |
| 474e504bb | test(263-05): every reachable MT5 refusal keeps the mark, one write per derive |

## Deviations from Plan

None - plan executed as written, with these notes:

- The plan listed the early call's insertion "after the BTC-closes block and the native-unit skip set-up, before the combine `try:`"; it was placed before the `# (e) THE combine` comment block that heads that `try:`, which is the same position.
- No census test needed the intent-change rule: the census ran green with only the planned pin change (below), so no stand-in or assertion was narrowed. 263-04 had already widened the two Deribit stand-ins; the MT5 tests (`test_mt5_derive_branch.py`, `test_nav_marks_derive_apply.py`, `test_mt5_soak.py` and the rest of the census) passed unchanged.
- N3 turned more arms RED than the plan predicted (see N3); explained below, no arm weakened.

Shared harnesses (`test_nav_mark_before_refusal.py`, `test_nav_marks_derive_apply.py`, `test_mt5_derive_branch.py`, `test_mtm_single_key.py`, `test_nav_marks_writer.py`, `conftest.py`) were imported and never edited (`git diff` against the merge base: exit 0).

## Census tests changed under the intent-change rule

None. Only the planned census edit: `tests/test_nav_marks_reads.py::test_every_uniform_read_venue_stamps_its_read_time_where_it_reads`, the writer call-count pin 3 -> 4, with the dated `# 2026-12-01 Phase 263 SC-4` note.

## Verbatim readings

### Census (the `<verification>` command, from `analytics-service/`)

Baseline before any edit (`census-head.txt`, last line):
```
3834 passed, 6 skipped, 326 warnings in 198.57s (0:03:18)
```
Final (`census-final.txt`, last line):
```
3845 passed, 6 skipped, 326 warnings in 123.17s (0:02:03)
```
3845 = 3834 + the 11 new cases. The 6 skips are the pre-existing ones.

### mypy strict (CI command, from `analytics-service/`)

Before (`mypy-head.txt`): `Success: no issues found in 150 source files`
After (`mypy-final.txt`): `Success: no issues found in 150 source files`

### Full suite (`tests/` minus `test_metrics.py` and `test_qstats_gate.py`, `-n auto --dist loadgroup`)

```
17877 passed, 104 skipped, 2 xfailed, 923 warnings in 333.81s (0:05:33)
```
No failure. The 104 skips and 2 xfails were not compared with a full-suite baseline (the census, which is the subset this plan touches, has the same 6 skips before and after); this plan added no skip or xfail.

### RED on the pre-plan code, Task 1 (`red-head-task1.txt`, unmodified services; two arms)

```
E       AssertionError: expected exactly one mark written before the refusal, saw 0
E       assert 0 == 1
E        +  where 0 = len([])
PASSED tests/test_nav_mark_before_refusal_venues.py::TestAnMt5RefusalKeepsItsMark::test_a_clock_mismatch_still_writes_nothing
FAILED tests/test_nav_mark_before_refusal_venues.py::TestAnMt5RefusalKeepsItsMark::test_an_unclassifiable_deal_stores_the_mark
1 failed, 1 passed, 10 deselected in 19.84s
```
The unclassifiable-deal arm fails by assertion on the writer spy's call count (its earlier assertions on outcome `FAILED`, kind `permanent` and the message passed); the clock-mismatch arm passes, as it pins that the early call did not move above the gate.

### RED on the pre-plan code, Task 2 (`red-head-task2.txt`; `services/job_worker.py` replaced by `git show a9ae2c1a7~1:...`, restored with `cp` from `job_worker.py.task2`, `cmp` silent, `git diff` of the file empty)

```
tests/test_nav_mark_before_refusal_venues.py:472: AssertionError: expected exactly one mark written before the refusal, saw 0   (x3)
tests/test_nav_mark_before_refusal_venues.py:609: AssertionError: Expected mock to not have been awaited. Awaited 1 times.   (x2)
FAILED ...::TestAnMt5RefusalKeepsItsMark::test_an_unclassifiable_deal_stores_the_mark
FAILED ...::TestAnMt5RefusalKeepsItsMark::test_a_nav_reconstruction_refusal_stores_the_mark
FAILED ...::TestAnMt5RefusalKeepsItsMark::test_material_equity_over_fewer_than_two_days_stores_the_mark
FAILED ...::TestASameDayRetryKeepsTheStoredMark::test_deribit[untrustworthy-read]
FAILED ...::TestASameDayRetryKeepsTheStoredMark::test_mt5[untrustworthy-read]
PASSED ...::TestAnMt5RefusalKeepsItsMark::test_a_clock_mismatch_still_writes_nothing
PASSED ...::TestOneWritePerDeriveOnMt5::test_a_clean_derive_writes_the_mark_once[usd]
PASSED ...::TestOneWritePerDeriveOnMt5::test_a_clean_derive_writes_the_mark_once[btc]
PASSED ...::TestOneWritePerDeriveOnMt5::test_a_refused_mark_is_recorded_once_and_never_fails_the_derive
PASSED ...::TestASameDayRetryKeepsTheStoredMark::test_deribit[good-read]
PASSED ...::TestASameDayRetryKeepsTheStoredMark::test_mt5[good-read]
(plus the 10 Deribit arms of 263-04, all PASSED)
5 failed, 16 passed in 23.25s
```
Exactly as predicted: the three MT5 refusal arms RED on the spy's call count, both untrustworthy-retry arms RED on a refusal recorded for an already-marked day (the `:609` line is `run.refusal_record.assert_not_awaited()`), the once-per-derive and good-retry arms GREEN. The two good-retry arms and 262's retry arm also await `_clear_nav_mark_refusal` once (the writer clears the key's refusal after a good write, the widened branch clears it when it returns the stored row), so the arms assert that count once on both paths rather than treating a clear as the signal; the refusal-record spy is what separates the paths.

## PROOF-01: N1 to N4

Each neuter was applied ALONE after a byte backup (`job_worker.py.nK`); `tests/test_nav_mark_before_refusal_venues.py` and `tests/test_nav_mark_before_refusal.py` were run; the file was restored with `cp` from the backup; `cmp` printed nothing (silent) and `git diff` of the file was empty; the modules were rerun GREEN.

### N1: the MT5 early call (delete its two statements, leave the four assignments)

```
-            _stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()
-            _nav_mark_written_early = True
3 failed, 30 passed in 17.90s
FAILED ...::TestAnMt5RefusalKeepsItsMark::test_an_unclassifiable_deal_stores_the_mark
FAILED ...::TestAnMt5RefusalKeepsItsMark::test_a_nav_reconstruction_refusal_stores_the_mark
FAILED ...::TestAnMt5RefusalKeepsItsMark::test_material_equity_over_fewer_than_two_days_stores_the_mark
```
Restore: `cp job_worker.py.n1 services/job_worker.py`; `cmp` silent. GREEN: `33 passed in 24.42s`. As predicted: the three MT5 refusal arms RED; the clock-mismatch arm, the once-per-derive arms and the retry arms stayed GREEN.

### N2: the widened check (narrow its condition back to OKX alone)

```
-            if isinstance(built, str) and venue in ("okx", "deribit", "mt5"):
+            if isinstance(built, str) and venue == "okx":
2 failed, 31 passed in 19.94s
FAILED ...::TestASameDayRetryKeepsTheStoredMark::test_deribit[untrustworthy-read]
FAILED ...::TestASameDayRetryKeepsTheStoredMark::test_mt5[untrustworthy-read]
```
Restore: `cp job_worker.py.n2 services/job_worker.py`; `cmp` silent. GREEN: `33 passed in 20.75s`. As predicted: both untrustworthy-retry arms RED; 262's OKX retry arm stayed GREEN.

### N3: the tail guard (`if not _nav_mark_written_early:` -> `if True:`)

```
-    if not _nav_mark_written_early:
+    if True:
12 failed, 21 passed in 19.71s
FAILED ...::TestOneWritePerDeriveOnDeribit::test_a_clean_derive_writes_the_mark_once
FAILED ...::TestOneWritePerDeriveOnDeribit::test_a_refused_mark_is_recorded_once_and_never_fails_the_derive
FAILED ...::TestOneWritePerDeriveOnMt5::test_a_clean_derive_writes_the_mark_once[usd]
FAILED ...::TestOneWritePerDeriveOnMt5::test_a_clean_derive_writes_the_mark_once[btc]
FAILED ...::TestOneWritePerDeriveOnMt5::test_a_refused_mark_is_recorded_once_and_never_fails_the_derive
FAILED ...::TestASameDayRetryKeepsTheStoredMark::test_deribit[untrustworthy-read]
FAILED ...::TestASameDayRetryKeepsTheStoredMark::test_deribit[good-read]
FAILED ...::TestASameDayRetryKeepsTheStoredMark::test_mt5[untrustworthy-read]
FAILED ...::TestASameDayRetryKeepsTheStoredMark::test_mt5[good-read]
FAILED tests/test_nav_mark_before_refusal.py::TestOneWritePerDerive::test_a_clean_derive_writes_the_mark_once
FAILED tests/test_nav_mark_before_refusal.py::TestOneWritePerDerive::test_a_refused_mark_is_recorded_once
FAILED tests/test_nav_mark_before_refusal.py::TestARetryAfterTheEarlyWriteKeepsTheStoredMark::test_a_good_retry_read_leaves_the_stored_row_as_the_mark
```
Restore: `cp job_worker.py.n3 services/job_worker.py`; `cmp` silent. GREEN: `33 passed in 14.87s`. Predicted RED: the MT5 once-per-derive arms, 262's `TestOneWritePerDerive` and 263-04's Deribit pair. Measured: those plus the four retry arms, which also count writer calls and `_clear_nav_mark_refusal` awaits and so see the doubled tail call (as 262's own good-retry arm did under its N4). A finding explained, not a prediction failure: every arm predicted RED went RED.

### N4: the kept clock gate (remove only the `return` of the mapped-server clock-mismatch refusal)

```
-                    return DispatchResult(
+                    _n4_unreturned = DispatchResult(
1 failed, 32 passed in 11.62s
FAILED tests/test_nav_mark_before_refusal_venues.py::TestAnMt5RefusalKeepsItsMark::test_a_clock_mismatch_still_writes_nothing
```
Restore: `cp job_worker.py.n4 services/job_worker.py`; `cmp` silent. GREEN: `33 passed in 10.43s`. As predicted: the arm pinning the founder's ruling can fail (with the gate's `return` gone, the derive carries on past it and the early call writes).

## Acceptance checks (all as planned)

- Writer call sites outside comments: 4 (HEAD was 2 in the plan's count, 3 after 263-04). The awk ordering check (clock-mismatch message line < the writer call < `returns, meta = combine_mt5_deal_ledger(`) exits 0. The pin line matches (`== 4`).
- `venue in ("okx", "deribit", "mt5")`: 1 occurrence; `isinstance(built, str) and venue == "okx"`: 0; `_nav_mark_written_early = True` outside comments: 3.
- Shared harness diff against the merge base: exit 0. sFOX diff lines in `job_worker.py` against the merge base: 0. CHANGELOG.md / VERSION / package.json in the diff against the merge base: 0. The production diff of this plan is two hunks in `run_derive_broker_dailies_job` (12 lines and 6 changed lines); no Phase 261 symbol and no sFOX or ccxt line was touched.

## SC-4 verdict for MT5 (for VERIFICATION)

- **The three post-read sites are fixed:** `Mt5DealClassificationError`, `NavReconstructionError` and the material-equity-over-fewer-than-two-days refusal each now store exactly one mark for the closed day, built from the account read's literal figures (USD nav 110600.0 and open profit 100.0; BTC native nav 0.4215 priced at the closed day's close), before the refusal returns. One driven test per site; RED on the pre-plan code and RED under N1.
- **The two server-clock sites still refuse before any write.** That is the founder's 155.1 D-01 rule, kept by the founder's ruling of 2026-12-01 (verbatim choice "Keep refusing (Recommended)", recorded in 263-CONTEXT.md "SC-4 MT5 clock gate"). A mapped-server clock mismatch (and the clock-reading insert failure) therefore still loses that night's mark as an accepted cost. The mark label uses the host clock, not the broker clock. The arm `test_a_clock_mismatch_still_writes_nothing` pins it and goes RED under N4.
- **One write per derive:** the early call and the guarded tail are mutually exclusive on MT5 in USD and BTC (N3); a refused mark is recorded once and never fails the derive.
- **Same-day retry:** the writer's stored-mark check covers OKX, Deribit and MT5 (N2).

## Self-Check: PASSED

Modified files exist; the three task commits are ancestors of HEAD; the census (3845 passed, 6 skipped), mypy strict, the full suite (17877 passed) and PROOF-01 N1 to N4 were each run and recorded above. No stubs were introduced and no new security-relevant surface was added (one writer call on an already-trusted read below the clock gate; one venue tuple widened in the stored-mark lookup, which is a read of the key's own row).
