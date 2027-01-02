---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
plan: 04
subsystem: analytics-service Bybit derive wiring
tags: [bybit, uta, anchor, btc, close-wait, strategy-mode, proof-01]

requires:
  - phase: 301-utamark plan 02
    provides: "read_marked_equity_usd(btc_close=), the comparator wallet restated at the caller's close"
  - phase: 301-utamark plan 03
    provides: "fetch_account_equity_and_upnl_usd(..., btc_close_reader=), fetch_bybit_anchor_with_btc"
provides:
  - "_BybitBtcCloseSource in services/job_worker.py (states unused / ok / missing / unreadable)"
  - "the derive's close judgement before the mark read (transient FAILED, deferral, continue)"
  - "_read_marked_equity_once_per_day(ctx, venue, *, btc_close=None)"
  - "_dry_run_one_key(exchange, venue, *, btc_close=None)"
affects: [301-05 marker and derive-level Binance arm, 301-06 records and PROD reads]

actuals:
  tokens: 6816   # chars/4 over the added lines of the realized diff (27,263 chars)
  tasks: 2
  commits: 1     # measured: rev-list --count plan_head_before..plan_head_after, before this SUMMARY's own commit
plan_head_before: 805a99fe36c9df95232a3042bfeb8fdcb0d44bcf
plan_head_after: a6665f79256fe05f21f70cb2bba25e486fe35838

tech-stack:
  added: []
  patterns:
    - "one memoised close source per derive, built by venue and never by mode, handed to the anchor as its reader and to the mark read as its value"
    - "the close wait reuses Phase 270's land-once-judge-by-re-read through _land_latest_switch_close and its _defer_switch_close"

key-files:
  created:
    - analytics-service/tests/test_bybit_btc_anchor_derive.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_nav_marks_l4_read.py

key-decisions:
  - "W3 (carried): the BTC-in-anchor change applies in key mode AND strategy mode; the source is built by venue == bybit, never by is_key_mode"
  - "Plan 03's open note (a raising reader propagates): the close source's get() never raises a store fault. read_btc_closes raises only BtcClosesReadError (its own except turns every other exception into it) and _land_latest_switch_close swallows every non-cancellation error, so the one fault is caught inside get() and becomes the unreadable state; the derive judges it before the mark read and returns the transient FAILED. A cancellation still propagates. A missing close is the missing state, never an exception."
  - "The mark read gets btc_close only for venue bybit; the Binance read is byte-identical"

requirements-completed: []  # PROOF-01 closes with the phase (plans 05 and 06)

status: complete
completed: 2026-12-21
---

# Phase 301 Plan 04: a Bybit key holding BTC is derived, anchored and marked at the stored close Summary

**The derive now builds one `_BybitBtcCloseSource` per Bybit key (key mode and strategy mode alike), hands its reader to plan 03's anchor and its value to plan 02's mark read, waits for a late close with a single writer request and a 15-minute fenced deferral that makes no mark venue read, completes and refuses `wallet_unpriced` past 06:00Z, and fails transiently only when the close store cannot be read; the dry run passes the same close and still equals the derive; eight G7 neuters each went RED on their named arm.**

## What changed

- `analytics-service/services/job_worker.py`
  - **`_BybitBtcCloseSource(now, job_id)`**, module level beside `_land_latest_switch_close`. Attributes `state` (`unused` / `ok` / `missing` / `unreadable`), `value`, `close_day`. `get()` is memoised: `read_btc_closes()`; `BtcClosesReadError` is `unreadable`; `None` (store answered, no usable close) is `missing` and the writer is NOT called (Phase 270 D-B); otherwise `price_live_balance(1.0, "BTC", closes, now)`, and when the latest completed day is absent one `_land_latest_switch_close` (never `get_benchmark_returns` directly) and one re-read decide `ok` or `missing`. The one log line carries `reason=unreadable`, never a close, amount or key id.
  - **`run_derive_broker_dailies_job`, the ccxt branch** (shared by key mode and strategy mode): the source is built when `venue == "bybit"` (no `is_key_mode` anywhere in the construction or judgement); the anchor call passes `btc_close_reader=` only when the source exists, so every other venue's call is byte-identical. Right after `_mark_read_at = _utc_now()` and before the `_NAV_MARK_MARKED_EQUITY_VENUES` block, inside the existing `try:` (so `finally` still closes the exchange): `unreadable` returns FAILED / transient with `_MT5_BTC_CLOSES_UNREADABLE_MESSAGE`; `missing` before `_switch_close_cutoff(close_day)` reads `read_stored_mark` for `mark_day_for(_utc_now())` and returns `_defer_switch_close` when no mark is stored; everything else continues. The mark read gets `btc_close=<the source's value>`.
  - **`_read_marked_equity_once_per_day(ctx, venue, *, btc_close=None)`**: forwards `btc_close` to `read_marked_equity_usd` for Bybit only; docstring amended by one paragraph.
  - One comment line at `_MT5_BTC_CLOSES_UNREADABLE_MESSAGE` notes the Bybit use (no second constant).
  - The stitch composite member's `await fetch_account_equity_and_upnl_usd(ctx.exchange, venue)` is unchanged.
- `analytics-service/tests/test_bybit_btc_anchor_derive.py` (new): ten arms through the real derive, the real anchor (`_REAL_WALLET_READ`, wrapped in a recorder) and the real gate. `test_a_btc_holding_bybit_key_marks_at_the_stored_close` (tracer), `test_a_usdt_only_bybit_key_never_reads_the_close`, `test_a_close_the_writer_lands_marks_in_the_same_run`, `test_a_missing_close_before_the_cutoff_defers_and_writes_nothing`, `test_a_missing_close_before_the_cutoff_defers_in_strategy_mode`, `test_strategy_mode_anchors_btc_at_the_same_close`, `test_a_missing_close_at_the_cutoff_completes_and_refuses_wallet_unpriced_with_the_row`, `test_an_already_marked_day_never_defers`, `test_an_unreadable_close_store_is_transient_failed_and_not_balance_error`, `test_an_empty_close_store_never_reaches_the_writer`.
- `analytics-service/tests/test_nav_marks_l4_read.py`: `_dry_run_one_key(exchange, venue, *, btc_close=None)` passes a reader answering the close to the anchor and the same close to the mark read for Bybit; the dry-run arm is re-parametrised into five rows (`bybit-markable`, `binance-markable`, `bybit-btc` markable at close 60000.0 with dry nav 7025.0 equal to the derive's stored nav 7025.0, `bybit-eth` and `binance-btc` both `wallet_basis_mismatch` on both sides); the stable-mixed arm's docstring sentence now says a Bybit BTC wallet is markable at the stored close; `test_the_derives_own_realized_read_is_called_exactly_as_before` keeps its positional assertion and adds `set(spy.await_args.kwargs) == {"btc_close_reader"}` with the docstring saying why.
- Untouched (acceptance guard `git diff --quiet <merge-base> HEAD -- services/nav_marks.py services/benchmark.py services/native_to_usd.py supabase src` exits 0): `nav_marks.py`, `benchmark.py`, `native_to_usd.py`, the MT5 branch, every non-Bybit venue path, no migration. No STATE.md or ROADMAP.md change (orchestrator's).

## Commits

- `a6665f792` feat(301-04): a Bybit key holding BTC is derived, anchored and marked at the stored close (Task 1 tracer, with every Task 2 arm; see Deviations)

## Verification

- Acceptance greps at HEAD: `class _BybitBtcCloseSource` 1; `btc_close_reader` 2 (at least 1); `await fetch_account_equity_and_upnl_usd(ctx.exchange, venue)$` 1 (the stitch composite call, unchanged); `def _dry_run_one_key(exchange: Any, venue: str, \*, btc_close` 1; `get_benchmark_returns(` 4 (unchanged from HEAD: the census holds).
- New file: **10 passed**. `tests/test_nav_marks_l4_read.py`: **67 passed**.
- Wider run (the 23 files that mention a Bybit derive or the anchor: `test_bybit_btc_anchor_derive`, `test_nav_marks_bybit_uta`, `test_nav_marks_l4_read`, `test_bybit_first_mark_freeze`, `test_nav_marks_refusal_record`, `test_upnl_venues`, `test_allocator_equity_realized_basis`, `test_derive_allocator_equity_job`, `test_derive_broker_dailies_dualmode`, `test_exchange`, `test_job_worker_flipretry`, `test_job_worker`, `test_nav_mark_before_refusal`, `test_nav_marks_compose_roundtrip`, `test_nav_marks_composite`, `test_nav_marks_derive_apply`, `test_nav_marks_writer`, `test_okx_reach_guard`, `test_okx_transfer_flows_derive`, `test_stitch_composite_job`, `test_tiny_base_derive_flags`, `test_okx_switched_late_close`, `test_benchmark_since_census`, `test_mt5_derive_branch`; `test_installed_ccxt_is_the_requirements_pin` deselected): **1592 passed, 1 skipped** (the one skip is pre-existing and not in a file this plan edits).
- mypy strict (CI command): `Success: no issues found in 153 source files`.
- `node scripts/verify-plan-anchors.mjs <plan>`: `claims: 25 checked` / `OK: 1 plan file(s), no stale claims.`
- Tracer RED, on the pre-plan `services/job_worker.py` (the committed HEAD text written over the working file from a byte backup, then restored with `cp` and `cmp` identical): `E       assert [(25000.0, False, 0.0, False)] == [(149000.0, F..., 0.0, False)]`, `FAILED tests/test_bybit_btc_anchor_derive.py::test_a_btc_holding_bybit_key_marks_at_the_stored_close`, `1 failed in 78.84s (0:01:18)`. (The pre-plan derive passes no reader, so the anchor stays stable-only and the mark would refuse `wallet_unpriced`.)

## Task 1 step 5: other arms the wiring moves

Searched `grep -ln '_REAL_WALLET_READ' analytics-service/tests/*.py` (two hits: `test_nav_marks_l4_read.py`, the new file) and `grep -ln 'fetch_account_equity_and_upnl_usd' analytics-service/tests/*.py | xargs grep -ln -i bybit` (22 files), then ran every hit and the other derive files in the wider run above with no edit beyond the plan's own. The only arm that ran the real Bybit anchor with BTC held was **`test_the_dry_run_sequence_reaches_the_verdict_the_derive_stores`** (re-pinned). All other Bybit derive arms patch the anchor with an `AsyncMock` (state `unused`, so they never ask for a close) or hold no BTC. **No further arm found.**

## PROOF-01 (SC-4): eight G7 gates, each RED on its named node id first, restored with cp, cmp identical, GREEN

Method, same for all eight: byte backup of the committed `services/job_worker.py` and `services/exchange.py` in the session scratch directory outside the repo; one neuter applied by a script that asserts exactly one occurrence is replaced; the RED command run from `analytics-service/` as `nice -n 19 <py> -m pytest <node id> -q -p no:cacheprovider`; restore with `cp`; `cmp` backup against the working file (no output, exit 0); `git status --short -- services` empty; the same node id run again for GREEN. The `diff` lines are `diff <committed> <neutered>`. One GREEN run per neuter. The E-line excerpt is the first assertion line pytest printed.

### G7 (a): delete the `missing`-before-cutoff defer branch (the condition is replaced by `False`)

```
11617c11617
<                         _btc_close_source.state == "missing"
---
>                         False
RED: pytest tests/test_bybit_btc_anchor_derive.py::test_a_missing_close_before_the_cutoff_defers_and_writes_nothing -q -p no:cacheprovider
E       AssertionError: assert <DispatchOutcome.DONE: 'done'> == <DispatchOutc...D: 'deferred'>
FAILED tests/test_bybit_btc_anchor_derive.py::test_a_missing_close_before_the_cutoff_defers_and_writes_nothing
1 failed in 80.22s (0:01:20)
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 58.94s
```

### G7 (b): defer without the stored-mark check

```
11625c11625
<                         if _already_marked is None:
---
>                         if True:
RED: pytest tests/test_bybit_btc_anchor_derive.py::test_an_already_marked_day_never_defers -q -p no:cacheprovider
E       AssertionError: assert <DispatchOutc...D: 'deferred'> == <DispatchOutcome.DONE: 'done'>
FAILED tests/test_bybit_btc_anchor_derive.py::test_an_already_marked_day_never_defers
1 failed in 57.60s
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 130.07s (0:02:10)
```

### G7 (c): move the whole judgement block below the `_read_marked_equity_once_per_day` block

The diff is a pure move: the 26-line `if venue in _NAV_MARK_MARKED_EQUITY_VENUES: ... elif venue == "okx": ...` block (reported as added at 11604 to 11629 and deleted at 11631 to 11656) now runs before the judgement block, which sits just ahead of the Phase 262 part 3 comment. Hunk headers verbatim: `11603a11604,11629` and `11631,11656d11656`.

```
RED: pytest tests/test_bybit_btc_anchor_derive.py::test_a_missing_close_before_the_cutoff_defers_and_writes_nothing -q -p no:cacheprovider
E       assert (2, 1) == (1, 0)
E         At index 0 diff: 2 != 1
FAILED tests/test_bybit_btc_anchor_derive.py::test_a_missing_close_before_the_cutoff_defers_and_writes_nothing
1 failed in 216.71s (0:03:36)
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 125.28s (0:02:05)
```

(The (fetch_balance, account-info) counts moved from the pinned (1, 0) to (2, 1): the deferral then happens after a venue mark read.)

### G7 (d): FAILED for `missing` at or after the cutoff

```
11610c11610,11613
<                     if _btc_close_source.state == "unreadable":
---
>                     if _btc_close_source.state == "unreadable" or (
>                         _btc_close_source.state == "missing"
>                         and _utc_now() >= _switch_close_cutoff(_btc_close_source.close_day)
>                     ):
RED: pytest tests/test_bybit_btc_anchor_derive.py::test_a_missing_close_at_the_cutoff_completes_and_refuses_wallet_unpriced_with_the_row -q -p no:cacheprovider
E       AssertionError: assert <DispatchOutc...LED: 'failed'> == <DispatchOutcome.DONE: 'done'>
FAILED tests/test_bybit_btc_anchor_derive.py::test_a_missing_close_at_the_cutoff_completes_and_refuses_wallet_unpriced_with_the_row
1 failed in 79.65s (0:01:19)
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 84.27s (0:01:24)
```

### G7 (e): treat `unreadable` as `missing` (continue)

```
11610c11610
<                     if _btc_close_source.state == "unreadable":
---
>                     if False:
RED: pytest tests/test_bybit_btc_anchor_derive.py::test_an_unreadable_close_store_is_transient_failed_and_not_balance_error -q -p no:cacheprovider
E       AssertionError: assert <DispatchOutcome.DONE: 'done'> == <DispatchOutc...LED: 'failed'>
FAILED tests/test_bybit_btc_anchor_derive.py::test_an_unreadable_close_store_is_transient_failed_and_not_balance_error
1 failed in 91.27s (0:01:31)
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 83.69s (0:01:23)
```

### G7 (f): `services/exchange.py` `fetch_bybit_anchor_with_btc` returns `(None, True)` when BTC is held and the reader answers None

```
4454a4455,4456
>         if close is None:
>             return None, True
RED: pytest tests/test_bybit_btc_anchor_derive.py::test_a_missing_close_at_the_cutoff_completes_and_refuses_wallet_unpriced_with_the_row -q -p no:cacheprovider
E       AssertionError: assert 'balance_error' == 'wallet_unpriced'
FAILED tests/test_bybit_btc_anchor_derive.py::test_a_missing_close_at_the_cutoff_completes_and_refuses_wallet_unpriced_with_the_row
1 failed in 80.68s (0:01:20)
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 65.36s (0:01:05)
```

The first RED assertion is the refusal token rather than the `balance_error is False` line: a derive whose anchor reports `balance_error` True feeds that into the mark read, which then refuses `balance_error` before the later assertion is reached. The named node id is the first FAILED line, as required.

### G7 (g): call the writer when the store answered None

```
5833a5834
>                 await _land_latest_switch_close(self.close_day, job_id=self._job_id)
RED: pytest tests/test_bybit_btc_anchor_derive.py::test_an_empty_close_store_never_reaches_the_writer -q -p no:cacheprovider
E           AssertionError: Expected mock to not have been awaited. Awaited 1 times.
FAILED tests/test_bybit_btc_anchor_derive.py::test_an_empty_close_store_never_reaches_the_writer
1 failed in 84.48s (0:01:24)
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 88.50s (0:01:28)
```

(The first (g) run cut its output at eight lines before the FAILED line; the block above is the second, identical run, kept for its complete output. Both runs were restored with `cmp` identical.)

### G7 (h) (W3): build the close source only when `is_key_mode` is true

```
11590c11590
<                 _BybitBtcCloseSource(_utc_now(), job.get("id")) if venue == "bybit" else None
---
>                 _BybitBtcCloseSource(_utc_now(), job.get("id")) if venue == "bybit" and is_key_mode else None
RED: pytest tests/test_bybit_btc_anchor_derive.py::test_strategy_mode_anchors_btc_at_the_same_close -q -p no:cacheprovider
E       assert [(25000.0, False, 0.0, False)] == [(149000.0, F..., 0.0, False)]
FAILED tests/test_bybit_btc_anchor_derive.py::test_strategy_mode_anchors_btc_at_the_same_close
1 failed, 3 warnings in 70.97s (0:01:10)
cmp: identical (exit 0)
git status --short (service files): []
GREEN:
1 passed in 79.09s (0:01:19)
```

## Deviations from Plan

1. **[Process] Task 2 made no separate commit.** The ten arms share one harness (`_run`, the anchor recorder, the figures) and were written together with the tracer, so they landed in Task 1's commit. Task 2 is the PROOF-01 run, which changes no tracked file (every neuter was restored byte-identically). The close source and judgement needed no fix after the arms ran.
2. **[Process] `plan_head_before` is the HEAD at executor start (`805a99fe3`, plan 03's SUMMARY commit).** The plan's per-plan ledger file was not written before the first commit; the base was read from `git log` taken at the start of the run, before any edit, so the `commits: 1` count is measured against it.
3. **[Plan addition, test-only]** `test_the_dry_run_sequence_reaches_the_verdict_the_derive_stores` is parametrised on five explicit rows instead of the old venue x row product, so the Bybit-only BTC row (markable at the close) and a Bybit ETH row sit beside the Binance rows; the Binance rows are unchanged in verdict.
4. **[Design choice recorded]** `btc_close` is passed to `read_marked_equity_usd` only for `venue == "bybit"` (a conditional keyword), so the Binance read has no new argument at all.

Otherwise: plan executed as written.

## Notes for the reviewer

- **Phase 300 overlap (#1550):** Phase 300's pre-mark era handling (`_FrozenRealizedEra`, the `first_mark_day` freeze near `_read_marked_equity_once_per_day`'s preceding helper and the later `bybit realized era not frozen` branch) is adjacent to, but not inside, the code this plan edits (the anchor/mark reads in the ccxt branch and `_read_marked_equity_once_per_day`'s signature and Bybit read). No Phase 300 line was changed. `tests/test_bybit_first_mark_freeze.py` is green in the wider run.
- **Plan 03's note (reader may raise):** resolved in `get()` as described under key-decisions; the anchor needs no guard because `get()` cannot raise a store fault. A `CancelledError` still propagates by design.
- **Known limit (carried from the plan):** a Bybit key holding a dust-sized BTC balance that used to mark (BTC inside D-04's tolerance) now waits for the close and, on a no-close night past 06:00Z, refuses `wallet_unpriced` that night. A never-marked key holding BTC re-rolls its derived history once at the deploy. No such key is derivable on PROD today per the probe.
- **A missing-close deferral reads the stored mark twice** (once in the judgement, once in `_read_marked_equity_once_per_day`), only on the missing-before-cutoff path; both are database reads, no venue call.
- The strategy-mode deferral is pinned at `run_derive_broker_dailies_job`'s return (`DEFERRED` plus the `defer_compute_job` payload), not through the dispatcher; the dispatcher's `DEFERRED` handling is Phase 270's and unchanged.
- The close source is built before the `try:` (it only records `now` and the close day, no I/O), so a construction fault cannot leave the exchange open.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path, file access or schema surface. The only new log line is `bybit btc close store unreadable (reason=unreadable)`: no amount, coin, close or key id, and no `token=` key. T-301-16, T-301-17 and T-301-26 are mitigated and each has its neuter above; T-301-21 holds because the writer is reached only through `_land_latest_switch_close` (census `get_benchmark_returns(` = 4, unchanged).

## Self-Check: PASSED

- `tests/test_bybit_btc_anchor_derive.py`: FOUND; `a6665f792` is an ancestor of HEAD: FOUND
- `services/job_worker.py` and `services/exchange.py` byte-identical to the committed text after every neuter (cmp exit 0 each time, `git status --short` empty at the end)
- `services/nav_marks.py`, `services/benchmark.py`, `services/native_to_usd.py`, `supabase`, `src` unchanged against the merge-base: confirmed (guard exits 0)
