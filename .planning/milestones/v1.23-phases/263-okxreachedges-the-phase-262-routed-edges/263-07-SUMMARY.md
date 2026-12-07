---
phase: 263-okxreachedges-the-phase-262-routed-edges
plan: 07
subsystem: analytics-service
tags: [sfox, marks, nav-mark, refusal, early-write, same-day-retry, sc-4]
status: complete

requires:
  - phase: 263-05
    provides: "file ownership of services/job_worker.py and the venues test module, the sFOX refusal table and reassignment census of 263-04, and the Deribit/MT5 early-write shape"
provides:
  - "The sFOX early mark write: an sFOX derive whose balance-history crawl and NAV parse succeeded with at least one observed NAV point stores the closed UTC day's mark before the transactions crawl, the flow parse, the material-equity floor and the NAV reconstruction can refuse"
  - "The writer's already-stored-mark condition widened to sFOX, so a same-day retry whose new read the builder refuses records no refusal for a day already marked"
affects: []

actuals:
  tokens: 8622     # chars/4 over the realized diff of the four commits (34489 chars, analytics-service/ only)
  tasks: 3
  commits: 4       # measured: git rev-list --count plan_head_before..plan_head_after, before this SUMMARY's own commit
plan_head_before: 2b58bf5fac30c0cfc070792fa690eb25aa56429c
plan_head_after: 1b4a5608175f6c4f615855f4089d2f328c89c92b
commits: 4

tech-stack:
  added: []
  patterns:
    - "sFOX joins ccxt, Deribit and MT5 on 262 plan 03's early-write shape; the shared tail is guarded by `_nav_mark_written_early`"
    - "Each existing sFOX refusal handler moved verbatim into one local async function, called from two `try:` blocks, so no refusal text is copied"

key-files:
  created: []
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_nav_mark_before_refusal_venues.py
    - analytics-service/tests/test_nav_marks_reads.py

key-decisions:
  - "The early write sits after the NAV parse and OUTSIDE every crawl `try:`, so a database error on the write, even a builtin `TimeoutError`, bubbles like the tail's does and is never reported as a transient crawl timeout."
  - "An empty history writes no early mark: `_sfox_terminal_usd` is a 0.0 default, not a reading, so the `if len(_usd_value):` guard keeps today's tail behaviour."
  - "The same-day stored-mark condition is widened by one venue, `venue in (\"okx\", \"deribit\", \"mt5\", \"sfox\")`. CONTEXT's \"SC-4 same-day retry\" bullet names Deribit and MT5 only; sFOX was added at the coordinator's request of 2026-12-01."

requirements-completed: []
---

# Phase 263 Plan 07: SC-4 sFOX early mark and the same-day retry Summary

An sFOX derive now stores the closed UTC day's mark right after its balance-history read and NAV parse, so a transactions-crawl timeout or truncation, a flow-valuation refusal, the material-equity floor and a NAV reconstruction refusal can no longer throw that day's mark away; and a same-day sFOX retry whose new read the builder refuses keeps the mark the first attempt stored instead of recording a refusal.

## What shipped

1. `services/job_worker.py`, `run_derive_broker_dailies_job`, the sFOX branch only. The single crawl `try:` is now a balance-history `try:` and a transactions `try:`; the single parse `try:` is now a NAV-parse `try:` and a flow-parse `try:`. The three existing handler bodies moved verbatim, comments included, into three local async functions (`_sfox_crawl_timed_out`, `_sfox_crawl_truncated`, `_sfox_value_unvaluable`), each called from both of its `try:` blocks. `_sfox_terminal_usd` and the four writer inputs (`equity`, `balance_error`, `open_unrealized_usd`, `upnl_unreadable`) moved up ahead of ONE early-call block, `if len(_usd_value):` with `_stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()` and `_nav_mark_written_early = True`, which sits between the NAV parse and the transactions crawl, outside every `try:`. The material-equity floor, the combine `try:`, `funding`, `realized` and `external_flows` are unchanged.
2. `services/job_worker.py`, `_write_nav_mark_for_this_derive`, the refused-mark branch: `venue in ("okx", "deribit", "mt5")` became `venue in ("okx", "deribit", "mt5", "sfox")`, with its comment extended by two lines.
3. `tests/test_nav_mark_before_refusal_venues.py`: a private sFOX scaffold (`_derive_sfox`) and five classes, 13 tests (`TestAnSfoxRefusalKeepsItsMark` x5, `TestNoSfoxMarkWithoutAnObservedNav` x2, `TestOneWritePerDeriveOnSfox` x3 cases, `TestASameDayRetryKeepsTheStoredMarkOnSfox` x2, `TestAnSfoxEarlyWriteErrorBubbles` x1), plus a docstring paragraph and the sFOX PROOF-01 table. The Deribit and MT5 arms are untouched.
4. `tests/test_nav_marks_reads.py`: the writer-call-count pin 4 to 5 with its dated `# 2026-12-01 Phase 263 SC-4` note.

Commits: `d8f69bdeb` (restructure, tracer arm, pin), `2db385129` (widened condition and the retry arms), `fdf44bee7` (the remaining arms), `1b4a56081` (the PROOF-01 table in the module docstring).

## The sFOX verdict (also for VERIFICATION)

- The loss was confirmed by CONTEXT's CORRECTED "SC-4 sFOX" bullet: nothing in the product re-marks a missed day, and `apply_marks` lists that day in `mark_gap_days`. 263-04 measured PROD holding no sFOX mark rows, so no gap was observed, and the corrected bullet rules regardless.
- All five reachable post-read sites are now fixed, each with its driven arm: the transactions-crawl timeout (`test_a_transactions_crawl_hang_stores_the_mark`), the transactions-crawl truncation (`test_a_truncated_transactions_crawl_stores_the_mark`), the flow-parse valuation refusal (`test_an_unvaluable_flow_stores_the_mark`), the material-equity floor (`test_material_equity_over_one_nav_day_stores_the_mark`) and the NAV reconstruction refusal (`test_a_nav_reconstruction_refusal_stores_the_mark`).
- The write sits after the NAV parse and outside every crawl `try:` (PROOF-01 N5 proves the placement).
- An empty history writes no early mark and behaves as before (`test_an_empty_history_writes_no_early_mark`, N3).
- The one order change: an unparseable NAV now refuses before the transactions crawl is attempted (before, a transactions-crawl failure in that same derive returned the crawl result first). `test_an_unparseable_nav_writes_no_mark` asserts the transactions crawl mock was never awaited.
- The same-day stored-mark condition covers sFOX. No real sFOX read reaches a builder refusal today (the NAV parse rejects non-finite values and the branch passes `balance_error` False, open profit 0.0 and `upnl_unreadable` False), so its arm uses a stubbed builder token (`build_mark_read` patched to return `balance_error`). CONTEXT "SC-4 same-day retry" names Deribit and MT5 only, so sFOX was added at the coordinator's 2026-12-01 request.
- sFOX API documentation re-read 2026-12-01 (docs.sfox.com, Markdown pages): "Get All Transactions" (`GET /v1/account/transactions`, rate limit 1 request per 10 seconds, `limit` default 250 and maximum 1000, `offset` and `after` pagination) supports the plan's premise that the transactions crawl is long and can time out or truncate after the NAV was read; "Get Portfolio Valuation" (`GET /v1/account/balance/history`, `start_date`, `end_date`, `interval` 3600 or 86400, `usd_value`: "USD valuation of your portfolio as of the timestamp") is the NAV series the mark is built from. The pages state no retention window and no timestamp convention (263-04's recorded caveat), which does not change the verdict.

## Evidence

### Census and mypy

Census command (the files naming `run_derive_broker_dailies_job`, `write_nav_mark`, `nav_mark_refusal`, `_nav_mark_written_early`, `combine_mt5_deal_ledger`, `combine_native_ledger` or `combine_sfox_balance_history`):

- Baseline (HEAD `2b58bf5fa`, before any edit): `3845 passed, 6 skipped, 326 warnings in 171.43s (0:02:51)`
- Final: `3858 passed, 6 skipped, 326 warnings in 115.56s (0:01:55)` (3845 plus the 13 new arms, no other change)
- mypy, baseline: `Success: no issues found in 150 source files`
- mypy, final (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 150 source files`
- Full suite (`tests/` without `test_metrics.py` and `test_qstats_gate.py`, `-n auto --dist loadgroup`): `17890 passed, 104 skipped, 2 xfailed, 923 warnings in 187.19s (0:03:07)`

### RED on the pre-plan code, Task 1 tracer (`red-head-task1.txt`, verbatim)

```
>       _assert_one_sfox_mark(run)
>       assert len(run.writes) == 1, (
E       AssertionError: expected exactly one mark written before the refusal, saw 0
E       assert 0 == 1
E        +  where 0 = len([])
tests/test_nav_mark_before_refusal_venues.py:781: AssertionError
FAILED tests/test_nav_mark_before_refusal_venues.py::TestAnSfoxRefusalKeepsItsMark::test_a_truncated_transactions_crawl_stores_the_mark
1 failed in 18.31s
```

It fails by assertion on the spy's call count (0 writes), not on a harness error. (The `Run(...)` repr line of the original output is trimmed here.)

### RED on the pre-plan code, Task 2, all 13 arms (`red-head-task2.txt`, verbatim, memory addresses trimmed)

The working file was overwritten with `git show d8f69bdeb~1:analytics-service/services/job_worker.py`, the five classes run, then the file restored with `cp` from `backup/job_worker.py.task2` and `cmp` was silent.

```
E       AssertionError: expected exactly one mark written before the refusal, saw 0     (x5)
E       AssertionError: Expected mock to not have been awaited. Awaited 1 times.         (x2 tests: unparseable NAV, untrustworthy retry)
PASSED ...TestNoSfoxMarkWithoutAnObservedNav::test_an_empty_history_writes_no_early_mark
PASSED ...TestOneWritePerDeriveOnSfox::test_a_clean_derive_writes_once[key-mode]
PASSED ...TestOneWritePerDeriveOnSfox::test_a_clean_derive_writes_once[strategy-mode]
PASSED ...TestOneWritePerDeriveOnSfox::test_a_refused_read_records_one_refusal
PASSED ...TestASameDayRetryKeepsTheStoredMarkOnSfox::test_a_good_retry_keeps_the_stored_row
PASSED ...TestAnSfoxEarlyWriteErrorBubbles::test_a_timeout_on_the_mark_write_is_not_a_crawl_timeout
FAILED ...TestAnSfoxRefusalKeepsItsMark::test_a_truncated_transactions_crawl_stores_the_mark
FAILED ...TestAnSfoxRefusalKeepsItsMark::test_a_transactions_crawl_hang_stores_the_mark
FAILED ...TestAnSfoxRefusalKeepsItsMark::test_an_unvaluable_flow_stores_the_mark
FAILED ...TestAnSfoxRefusalKeepsItsMark::test_material_equity_over_one_nav_day_stores_the_mark
FAILED ...TestAnSfoxRefusalKeepsItsMark::test_a_nav_reconstruction_refusal_stores_the_mark
FAILED ...TestNoSfoxMarkWithoutAnObservedNav::test_an_unparseable_nav_writes_no_mark
FAILED ...TestASameDayRetryKeepsTheStoredMarkOnSfox::test_an_untrustworthy_retry_records_no_refusal
```

**Finding: 7 RED / 6 GREEN, not the planned 6 / 7.** The plan predicted `test_an_unparseable_nav_writes_no_mark` GREEN on the pre-plan code. It is RED, correctly: on the old order the transactions crawl runs BEFORE the NAV parse, so the crawl mock was awaited once, and that arm asserts it is not awaited (the plan's own behaviour line says the assertion "pins the new order"). The arm still fails only where the order changed; its no-write assertion is GREEN on the old code too. No arm was weakened. The other six predictions held exactly.

### PROOF-01 neuters (each ALONE from a byte backup; `N1.txt` .. `N5.txt`, verbatim)

Each run: backup to `${SCRATCH}/263-07/backup/job_worker.py.nK`, one edit, the five sFOX classes plus `tests/test_nav_mark_before_refusal.py` (25 tests), `cp` restore, `cmp` silent, rerun GREEN.

**N1, the early call** (guard condition `False`):
```
9167c9167
<             if len(_usd_value):
---
>             if False:
RED: FAILED ...TestAnSfoxRefusalKeepsItsMark x5 (truncated crawl, crawl hang, unvaluable flow, material equity, NAV reconstruction)
5 failed, 20 passed in 19.07s
cp restore; cmp silent (exit 0)
GREEN: 25 passed in 19.08s
```

**N2, the widened condition** (remove `"sfox"`):
```
7811c7811
<             if isinstance(built, str) and venue in ("okx", "deribit", "mt5", "sfox"):
---
>             if isinstance(built, str) and venue in ("okx", "deribit", "mt5"):
RED: FAILED ...TestASameDayRetryKeepsTheStoredMarkOnSfox::test_an_untrustworthy_retry_records_no_refusal
1 failed, 24 passed in 19.99s
cp restore; cmp silent (exit 0)
GREEN: 25 passed in 18.56s
```

**N3, the observed-NAV guard** (condition `True`):
```
9167c9167
<             if len(_usd_value):
---
>             if True:
RED: FAILED ...TestNoSfoxMarkWithoutAnObservedNav::test_an_empty_history_writes_no_early_mark
1 failed, 24 passed in 11.48s
cp restore; cmp silent (exit 0)
GREEN: 25 passed in 9.79s
```

**N4, the tail guard** (condition `True`):
```
10933c10933
<     if not _nav_mark_written_early:
---
>     if True:
RED: FAILED ...TestOneWritePerDeriveOnSfox::test_a_clean_derive_writes_once[key-mode]
     FAILED ...TestOneWritePerDeriveOnSfox::test_a_clean_derive_writes_once[strategy-mode]
     FAILED ...TestOneWritePerDeriveOnSfox::test_a_refused_read_records_one_refusal
     FAILED ...TestASameDayRetryKeepsTheStoredMarkOnSfox::test_an_untrustworthy_retry_records_no_refusal
     FAILED ...TestASameDayRetryKeepsTheStoredMarkOnSfox::test_a_good_retry_keeps_the_stored_row
     FAILED tests/test_nav_mark_before_refusal.py::TestOneWritePerDerive::test_a_clean_derive_writes_the_mark_once
     FAILED tests/test_nav_mark_before_refusal.py::TestOneWritePerDerive::test_a_refused_mark_is_recorded_once
     FAILED tests/test_nav_mark_before_refusal.py::TestARetryAfterTheEarlyWriteKeepsTheStoredMark::test_a_good_retry_read_leaves_the_stored_row_as_the_mark
8 failed, 17 passed in 8.47s
cp restore; cmp silent (exit 0)
GREEN: 25 passed in 8.10s
```
The plan predicted both clean-derive cases, the refused-read arm and 262's `TestOneWritePerDerive`; the two sFOX retry arms also go RED, which is correct: with the tail guard gone a retry writes (good retry) or clears (both) a second time, and the arms count those calls.

**N5, the placement** (the whole early block, guard included, moved into the transactions `try:` just before its comment and `asyncio.wait_for`):
```
9167,9169d9166
<             if len(_usd_value):
<                 _stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()
<                 _nav_mark_written_early = True
9171a9169,9171
>                 if len(_usd_value):
>                     _stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()
>                     _nav_mark_written_early = True
RED: FAILED ...TestAnSfoxEarlyWriteErrorBubbles::test_a_timeout_on_the_mark_write_is_not_a_crawl_timeout
1 failed, 24 passed in 8.44s
cp restore; cmp silent (exit 0)
GREEN: 25 passed in 8.15s
```

All five restores were `cp` from the byte backup with a silent `cmp`; no `git checkout`, `restore` or `stash` was used.

### Garbage-NAV fixture variant (`garbage-nav-variant-red.txt`, verbatim)

No code neuter reaches `test_an_unparseable_nav_writes_no_mark` (the NAV-parse refusal returns before the early call), so its assertions were proven by a scratch copy of the arm with FINITE rows (the parse accepts them, the derive completes and writes). The scratch test file was created and deleted inside the worktree; its body is kept at `${SCRATCH}/263-07/garbage-nav-variant-arm.py`.

```
E       AssertionError: assert <DispatchOutcome.DONE: 'done'> == <DispatchOutc...LED: 'failed'>
FAILED tests/test_zz_scratch_garbage_nav_variant.py::test_variant_an_unparseable_nav_writes_no_mark
1 failed, 3 warnings in 8.36s
## variant 2 (only the write assertion and only the crawl assertion)
E       AssertionError: assert [{'read': Mar...': 'alloc-1'}] == []
E           AssertionError: Expected mock to not have been awaited. Awaited 1 times.
FAILED tests/test_zz_scratch_garbage_nav_variant.py::test_variant_write_assertion
FAILED tests/test_zz_scratch_garbage_nav_variant.py::test_variant_crawl_assertion
2 failed, 6 warnings in 9.28s
```

The write assertion and the crawl assertion each fail on their own.

## Census tests changed (intent-change rule)

None. No census test newly failed: the 3845 baseline tests all pass beside the 13 new arms, so no test was asserting the defect and no dated `2026-12-01 Phase 263 SC-4` narrowing note was needed. The only existing test edited is the writer-call-count pin in `tests/test_nav_marks_reads.py` (4 to 5), which the plan scopes explicitly and which carries its dated note.

## Scope gates

- Hunks of `services/job_worker.py` outside the sFOX branch and the writer's first 120 lines: 0.
- Phase 261 symbols (`_read_stored_unit_segments`, `_key_binding`, `_unit_segments_payload`, `_book_switched_series`, `_switched_key_usd`) in the diff: 0.
- `tests/test_sfox_reconstruct.py` helpers (`_ms`, `_bh_row`, `_sfox_ctx`, `_sfox_branch_patches`, `_apply`) byte-equal to the base: yes. The whole file and the shared harnesses (`test_nav_mark_before_refusal.py`, `test_nav_marks_derive_apply.py`, `test_nav_marks_writer.py`, `conftest.py`) have no diff against the base.
- `CHANGELOG.md`, `VERSION`, `package.json` in the diff against the merge base: 0.
- Anchor check (`scripts/verify-plan-anchors.mjs`): OK, 11 claims.
- Acceptance greps: writer call count 5; call between the NAV parse and the transactions crawl (awk exit 0); `if len(_usd_value):` 1; the three handler literals 2 / 1 / 1; `_nav_mark_written_early = True` 4 (comment-stripped); `venue in ("okx", "deribit", "mt5", "sfox")` 1 and the old tuple 0.

## Deviations from Plan

**1. [Finding, not a code deviation] Pre-plan RED split 7 / 6 instead of 6 / 7.** Explained under the Task 2 RED evidence: the unparseable-NAV arm pins the new order, so it is RED on the old order. No arm weakened.

**2. [Rule 3 - Blocking] Key-mode arms bypass `route_csv`.** `tests/test_nav_marks_derive_apply.py::route_csv` asserts a strategy-keyed `on_conflict`, and key mode upserts `api_key_id`-keyed series rows. The scaffold applies `route_csv` in strategy mode only, so the series-table checks (`_assert_no_series_written`) are strategy-mode checks; key mode keeps `_sfox_ctx`'s own upsert capture. The retry arms run in key mode and assert the key-inputs `nav_mark` carries the stored row instead. Nothing shared was edited.

**3. [Comment text] The moved sFOX variable comment was split.** The plan says the four writer-input assignments move up "with their comment and unchanged". The comment's last sentence (sFOX returns are NATIVE, no flat realized/funding list) belongs to `funding = []` and `realized = []`, which stay at the branch end, so the comment is split between the two places; the assignments themselves are unchanged, and one sentence was added saying they are assigned before the early write because it reads them by closure.

No auth gates, no architectural changes, no deferred items.

## Threat Flags

None. No new network endpoint, auth path or schema change; the early write reuses the existing `write_nav_mark` and `_record_nav_mark_refusal` paths.

## Known Stubs

None.

## Self-Check: PASSED

- `analytics-service/services/job_worker.py`, `analytics-service/tests/test_nav_mark_before_refusal_venues.py`, `analytics-service/tests/test_nav_marks_reads.py`: all present and committed.
- Commits `d8f69bdeb`, `2db385129`, `fdf44bee7`, `1b4a56081` are ancestors of HEAD.
- 13 new arms pass, census 3858 passed, full suite 17890 passed, mypy clean.
