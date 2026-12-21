---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
plan: 05
subsystem: analytics-service Bybit derive basis-change marker
tags: [bybit, uta, btc, basis-change-marker, p-7, fx-07, write-once, proof-01]

requires:
  - phase: 301-utamark plan 04
    provides: "_BybitBtcCloseSource, the close judgement, tests/test_bybit_btc_anchor_derive.py harness"
provides:
  - "BASIS_CHANGE_KIND_PREFIX, BASIS_CHANGE_RULE_BYBIT_BTC_IN_ANCHOR and _record_basis_change_once in services/job_worker.py"
  - "the call inside _write_nav_mark_for_this_derive, after a stored Bybit mark only"
  - "the marker tracer and the G8, G9, G10, P13 arms in tests/test_bybit_btc_anchor_derive.py"
affects: [301-06 records and PROD reads, Phase 296 (reads the row)]

actuals:
  tokens: 4048   # chars/4 over the added lines of the realized diff (16,193 chars)
  tasks: 3
  commits: 3     # measured: rev-list --count plan_head_before..plan_head_after, before this SUMMARY's own commit
plan_head_before: 404962f765a67e2d71dd75e27ac913ebfc235898
plan_head_after: 88e2225876528014559f8e529dac6b4b88faed18

tech-stack:
  added: []
  patterns:
    - "an additive allocator_equity_derived note written with ON CONFLICT DO NOTHING, never raising, logging the exception class only"

key-files:
  created: []
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_bybit_btc_anchor_derive.py

key-decisions:
  - "The marker is the BOOK's row, written by whichever derive mode (key or strategy) stores the key's first Bybit mark after the change, dated with that mark's day. The strategy side gets no row of its own (W3 limit, recorded)."
  - "The marker is written for any stored Bybit mark, once per allocator (the open-profit rule changed for every Bybit mark, not only BTC holders), as the plan recorded."
  - "The tracer needed no production change beyond the planned writer: the shared harness capture records on_conflict only, so the tracer reads ignore_duplicates through a small proxy around the supabase client that wraps the REAL writer."

requirements-completed: []  # PROOF-01 closes with the phase (plan 06 holds SC-2's PROD half and SC-3)

status: complete
completed: 2026-12-21
---

# Phase 301 Plan 05: the dated basis-change marker, write-once, the Phase 300 base and Binance pinned Summary

**The first Bybit mark stored after the change writes one `allocator_equity_derived` row of kind `basis_change:bybit_btc_in_anchor` (payload `{rule, from_mark_day}`, ON CONFLICT DO NOTHING so the first day stays); a refused mark, a found stored mark and a non-Bybit mark write none; no stored mark is rewritten; the first mark's base is Bybit's unweighted wallet; Binance holding BTC is unchanged at derive level; the CI mypy command is clean and the full suite shows only environment-version and load failures, named below. Six gates (G9 a to d, G8, G10) and P13 each went RED on their named node id and back to GREEN.**

## What changed

- `analytics-service/services/job_worker.py` (69 added lines, by symbol; nothing else moves)
  - **`BASIS_CHANGE_KIND_PREFIX: Final[str] = "basis_change:"`** and **`BASIS_CHANGE_RULE_BYBIT_BTC_IN_ANCHOR: Final[str] = "bybit_btc_in_anchor"`** (the rule-word constant's name is this executor's choice), beside `_record_nav_mark_refusal` / `_clear_nav_mark_refusal`.
  - **`_record_basis_change_once(supabase, *, allocator_id, rule, day)`**: one `allocator_equity_derived` upsert `{allocator_id, kind: BASIS_CHANGE_KIND_PREFIX + rule, payload: {rule, from_mark_day: day}, computed_at}` with `on_conflict="allocator_id,kind"` and `ignore_duplicates=True`. No select. Never raises; a failure logs `derive_broker_dailies: basis change marker not recorded (error=<ExceptionClass>)`, the class name only, no key id, no amount, no `token=`. The docstring names Q2, P-7, FX-07 (Phase 296 reads it), the payload, that the row is the book's, the strategy-side limit and why no migration is needed.
  - **The call**, inside `_write_nav_mark_for_this_derive`, right after the existing "nav mark stored" log line and before `_clear_nav_mark_refusal`: `if venue == "bybit": await _record_basis_change_once(ctx.supabase, allocator_id=_mark_owner_id, rule=BASIS_CHANGE_RULE_BYBIT_BTC_IN_ANCHOR, day=_stored.mark_day)`. It is reached only after `write_nav_mark` returned a stored row: the refusal branch returns above it and the W3 found-stored-mark branch returns before it.
- `analytics-service/tests/test_bybit_btc_anchor_derive.py` (271 added lines): `_run` gained two optional keywords (`spy`, `more_patches`); `_binance` is imported from `tests/test_nav_marks_l4_read.py`. New: `_UpsertOptions` (a proxy that keeps upsert keywords), `_marker_upserts`, `_HonouringTable` (the small `allocator_equity_derived` fake that honours `ignore_duplicates` as ON CONFLICT DO NOTHING), and the arms `test_the_tracer_night_writes_the_marker_with_its_mark_day`, `test_the_basis_change_row_is_written_once_and_keeps_its_first_day`, `test_a_failing_basis_change_write_logs_the_class_only_and_never_raises` (added, see Deviations), `test_a_refused_mark_writes_no_marker`, `test_a_found_stored_mark_writes_no_marker`, `test_a_binance_mark_writes_no_marker`, `test_a_stored_row_that_wins_the_race_is_never_rewritten`, `test_the_first_mark_holding_btc_freezes_its_base_at_the_unweighted_wallet`, `test_binance_with_btc_is_unchanged_at_derive_level`.
- Untouched: `services/nav_marks.py`, `services/benchmark.py`, `services/native_to_usd.py`, `services/exchange.py`, `services/equity_reconstruction.py`, the MT5 branch, every non-Bybit venue path; no migration. `git diff --quiet "$(git merge-base HEAD origin/main)" HEAD -- services/nav_marks.py services/benchmark.py services/native_to_usd.py ../supabase ../src` exits 0 (printed `guard exit 0`). No STATE.md or ROADMAP.md change.

## Commits

- `8920897b1` feat(301-05): the first stored Bybit mark after the change writes one dated basis-change row (Task 1: writer, call, tracer)
- `ff22373e0` test(301-05): the marker keeps its first day and fires only on a newly stored Bybit mark (Task 2: G9, G8, G10 arms)
- `88e222587` test(301-05): Binance holding BTC is unchanged at derive level (Task 3: P13 arm)

## Verification

- Acceptance greps at HEAD after Task 1: `grep -c 'def _record_basis_change_once'` prints 1; `grep -c 'ignore_duplicates=True' services/job_worker.py` prints 5 (at least 4); `git diff --name-only <merge-base> HEAD -- supabase/migrations` is empty (`no-migration`).
- Task 1 automated pair (tracer + plan 04's tracer): `2 passed in 36.79s`.
- Task 2 automated command (`test_bybit_btc_anchor_derive`, `test_nav_marks_writer`, `test_nav_marks_refusal_record`, `test_bybit_first_mark_freeze`, `test_unbounded_select_census`), under `nice -n 19`: `195 passed in 66.56s (0:01:06)`.
- Task 3 wider run (the 22 files of the plan's command, `test_installed_ccxt_is_the_requirements_pin` deselected), under `nice -n 19`: `1369 passed, 1 skipped, 1 deselected, 478 warnings in 259.94s (0:04:19)`. The one skip is the only `pytest.skip` call site in those files, `tests/test_job_worker.py:1400` (`WORKER_FENCE_V2=false in this env`), pre-existing and not in code this plan touches.
- mypy strict (CI command, under `nice -n 19`): `Success: no issues found in 153 source files`.
- Full analytics suite (`nice -n 19 <py> -m pytest -n auto --dist loadgroup -q -p no:cacheprovider --deselect tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin`, from `analytics-service/`), summary line verbatim:

  `22 failed, 24041 passed, 108 skipped, 7 xfailed, 1317 warnings in 1314.59s (0:21:54)`

  Every one of the 22 failures is outside this plan's code. None is a test this plan added or any test that touches `job_worker.py`'s marker. Judged as follows. I did NOT re-run them at the merge base in a scratch worktree: the repo-specifics for this run forbid extra worktrees, so the judgement rests on the cause being measured here instead. The phase agent's pre-push gate and CI carry the merge-base comparison.
  - **18 failures, local venv version drift (pre-existing, environmental):** 17 in `tests/test_metrics.py` and 1 in `tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false`. The venv at `analytics-service/.venv` has `quantstats 0.0.81`; `requirements.txt` and `requirements-dev.txt` pin `0.0.86`. `tests/test_metrics.py::test_rank05_quantstats_pin_is_still_0_0_86` fails with `assert '0.0.81' == '0.0.86'` and the other metrics mirrors are the same family (same venv, same cause). This is the same class as the `ccxt` pin deselect.
  - **1 failure, local venv version drift (pre-existing, environmental):** `tests/test_xdist_group_is_real.py::test_shared_db_group_runs_on_one_worker_in_serial_order` also fails when re-run alone, in a child session on `tests/test_compute_jobs_fencing.py` that has no database and no `job_worker` import. The venv has `pytest-xdist 3.8.0`; the test's docstring and `requirements-dev.txt` describe xdist 3.9.0 behaviour. Not this plan's code.
  - **3 failures, load-only (flaky under a loaded host):** `tests/test_csv_never_raises_170_1.py::test_a_10mb_file_of_very_long_date_cells_is_rejected_in_bounded_time[5000-rows-x-2KB]`, `tests/test_mt5_derive_branch.py::test_the_fresh_derive_bound_budgets_one_trailing_read` and `tests/test_mt5_xlease.py::test_cr2_01_the_renew_deadline_is_seeded_by_the_granting_calls_own_send_time`. Re-run in one serial invocation (`test_mt5_derive_branch` and `test_mt5_xlease` node ids, `test_csv_never_raises_170_1.py` whole file, with the xdist test above): `1 failed, 1001 passed in 195.45s`, the one failure being the xdist test; the csv and both mt5 nodes passed. They are wall-clock bounded tests (a bounded-time parse, a trailing-read budget, a lease deadline), and the host ran at about 8% CPU per worker earlier in this phase.
  - Pre-existing skips and xfails: 108 skipped and 7 xfailed across the full suite, none from this plan's files except the one `test_job_worker.py:1400` skip named above. I did not list the other 107 by name.
- Locally deselected: `tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin` (as instructed).
- Tracer RED, recorded before the call existed (the writer function was in place, the call in `_write_nav_mark_for_this_derive` was not, so the derive ran and wrote nothing), command `nice -n 19 <py> -m pytest tests/test_bybit_btc_anchor_derive.py::test_the_tracer_night_writes_the_marker_with_its_mark_day -q -p no:cacheprovider`:

  ```
  E       assert 0 == 1
  E        +  where 0 = len([])
  FAILED tests/test_bybit_btc_anchor_derive.py::test_the_tracer_night_writes_the_marker_with_its_mark_day
  1 failed in 33.68s
  ```

  GREEN after the call was added, with plan 04's tracer beside it: `2 passed in 36.79s`.

## PROOF-01 (SC-4): seven gates, each RED on its named node id first, restored with cp, cmp identical, GREEN

Method, same for all seven: byte backups of the committed `services/job_worker.py`, `services/nav_marks.py` and `services/equity_reconstruction.py` in a session scratch directory outside the repo; one neuter applied by a script that asserts exactly one occurrence is replaced (P13 applies two); the RED command run from `analytics-service/` as `nice -n 19 <py> -m pytest <node id> -q -p no:cacheprovider`; restore with `cp`; `cmp` backup against the working file (no output on identical, exit 0); `git status --short -- services` empty; the same node id run again for GREEN. The `diff` lines are `diff <committed> <neutered>`. The `E` lines are the first assertion lines pytest printed (a line starting `E         ` is pytest's own continuation of the message above it).

Process note: the first run of G9 (c) and G9 (d) was moved to the background by the harness and a second copy was started while it was still running. Their output was therefore discarded, the working files were confirmed byte-identical to the backups, and G9 (b), (c), (d), G8 and G10 were re-run once, sequentially, from clean. The blocks below are those clean runs. G9 (a) was run first and alone.

### G9 (a): `ignore_duplicates=True` becomes `False` in `_record_basis_change_once`

```
phase-301-utamark
--- diff (backup vs neutered) ---
5640c5640
<             ignore_duplicates=True,
---
>             ignore_duplicates=False,
--- RED: pytest tests/test_bybit_btc_anchor_derive.py::test_the_basis_change_row_is_written_once_and_keeps_its_first_day ---
E       AssertionError: assert [(('alloc-1',...2026-03-05'})] == [(('alloc-1',...2026-03-01'})]
E         
E         At index 0 diff: (('alloc-1', 'basis_change:bybit_btc_in_anchor'), {'rule': 'bybit_btc_in_anchor', 'from_mark_day': '2026-03-05'}) != (('alloc-1', 'basis_change:bybit_btc_in_anchor'), {'rule': 'bybit_btc_in_anchor', 'from_mark_day': '2026-03-01'})
E         Use -v to get more diff
FAILED tests/test_bybit_btc_anchor_derive.py::test_the_basis_change_row_is_written_once_and_keeps_its_first_day
1 failed in 38.17s
cmp: identical (exit 0)
git status --short (service files):
--- GREEN ---
1 passed in 36.18s
```

### G9 (b): the marker is also called on the refusal return of `_write_nav_mark_for_this_derive` (with the mark day)

```
phase-301-utamark
--- diff (backup vs neutered) ---
8975a8976
>                 await _record_basis_change_once(ctx.supabase, allocator_id=ctx.key_row["user_id"], rule=BASIS_CHANGE_RULE_BYBIT_BTC_IN_ANCHOR, day=mark_day_for(_mark_read_at).isoformat())
--- RED: pytest tests/test_bybit_btc_anchor_derive.py::test_a_refused_mark_writes_no_marker ---
E       AssertionError: assert [('allocator_...tor_id,kind')] == []
E         
E         Left contains one more item: ('allocator_equity_derived', {'allocator_id': 'alloc-1', 'kind': 'basis_change:bybit_btc_in_anchor', 'payload': {'rule...tc_in_anchor', 'from_mark_day': '2026-03-01'}, 'computed_at': '2026-12-21T03:41:32.944044+00:00'}, 'allocator_id,kind')
E         Use -v to get more diff
FAILED tests/test_bybit_btc_anchor_derive.py::test_a_refused_mark_writes_no_marker
1 failed in 34.21s
cmp: identical (exit 0)
git status --short (service files):
--- GREEN ---
1 passed in 37.09s
```

### G9 (c): the marker is also called on the W3 found-stored-mark branch (with the stored mark's day)

```
phase-301-utamark
--- diff (backup vs neutered) ---
8886a8887
>                 await _record_basis_change_once(ctx.supabase, allocator_id=ctx.key_row["user_id"], rule=BASIS_CHANGE_RULE_BYBIT_BTC_IN_ANCHOR, day=_stored_nav_mark.mark_day)
--- RED: pytest tests/test_bybit_btc_anchor_derive.py::test_a_found_stored_mark_writes_no_marker ---
E       AssertionError: assert [('allocator_...tor_id,kind')] == []
E         
E         Left contains one more item: ('allocator_equity_derived', {'allocator_id': 'alloc-1', 'kind': 'basis_change:bybit_btc_in_anchor', 'payload': {'rule...tc_in_anchor', 'from_mark_day': '2026-03-01'}, 'computed_at': '2026-12-21T03:42:52.906014+00:00'}, 'allocator_id,kind')
E         Use -v to get more diff
FAILED tests/test_bybit_btc_anchor_derive.py::test_a_found_stored_mark_writes_no_marker
1 failed in 39.43s
cmp: identical (exit 0)
git status --short (service files):
--- GREEN ---
1 passed in 34.00s
```

### G9 (d): the `venue == "bybit"` condition on the marker call is dropped

```
phase-301-utamark
--- diff (backup vs neutered) ---
8991c8991
<             if venue == "bybit":
---
>             if True:
--- RED: pytest tests/test_bybit_btc_anchor_derive.py::test_a_binance_mark_writes_no_marker ---
E       AssertionError: assert [('allocator_...tor_id,kind')] == []
E         
E         Left contains one more item: ('allocator_equity_derived', {'allocator_id': 'alloc-1', 'kind': 'basis_change:bybit_btc_in_anchor', 'payload': {'rule...tc_in_anchor', 'from_mark_day': '2026-03-01'}, 'computed_at': '2026-12-21T03:44:11.882196+00:00'}, 'allocator_id,kind')
E         Use -v to get more diff
FAILED tests/test_bybit_btc_anchor_derive.py::test_a_binance_mark_writes_no_marker
1 failed in 22.45s
cmp: identical (exit 0)
git status --short (service files):
--- GREEN ---
1 passed in 29.36s
```

### G8: `ignore_duplicates=True` becomes `False` in `services/nav_marks.py` `write_nav_mark`

```
phase-301-utamark
--- diff (backup vs neutered) ---
456c456
<         ignore_duplicates=True,
---
>         ignore_duplicates=False,
--- RED: pytest tests/test_bybit_btc_anchor_derive.py::test_a_stored_row_that_wins_the_race_is_never_rewritten ---
E       AssertionError: assert {'api_key_id'...0+00:00', ...} == {'api_key_id'...0+00:00', ...}
E         
E         Omitting 10 identical items, use -vv to show
E         Differing items:
E         {'open_pnl_usd': 9000.0} != {'open_pnl_usd': 11000.0}
E         {'nav_usd': 159000.0} != {'nav_usd': 158000.0}
E         Use -v to get more diff
FAILED tests/test_bybit_btc_anchor_derive.py::test_a_stored_row_that_wins_the_race_is_never_rewritten
1 failed in 24.13s
cmp: identical (exit 0)
git status --short (service files):
--- GREEN ---
1 passed in 25.56s
```

### G10: `_read_bybit_uta_mark` returns `total_equity - total_wallet` as the open profit

```
phase-301-utamark
--- diff (backup vs neutered) ---
1055c1055
<     return total_equity, total_equity - coin_level.wallet_usd, wallet_cmp
---
>     return total_equity, total_equity - total_wallet, wallet_cmp
--- RED: pytest tests/test_bybit_btc_anchor_derive.py::test_the_first_mark_holding_btc_freezes_its_base_at_the_unweighted_wallet ---
E       assert (159000.0 - 11500.0) == 150000.0
FAILED tests/test_bybit_btc_anchor_derive.py::test_the_first_mark_holding_btc_freezes_its_base_at_the_unweighted_wallet
1 failed in 35.63s
cmp: identical (exit 0)
git status --short (service files):
--- GREEN ---
1 passed in 38.89s
```

### P13: the close source is built for every venue and its `get()` awaited once at the top of the judgement block (two edits)

```
--- diff (backup vs neutered) ---
11659c11659
<                 _BybitBtcCloseSource(_utc_now(), job.get("id")) if venue == "bybit" else None
---
>                 _BybitBtcCloseSource(_utc_now(), job.get("id"))
11673a11674
>                     await _btc_close_source.get()
--- RED ---
E           AssertionError: Expected mock to not have been awaited. Awaited 1 times.
E       AssertionError: Expected mock to not have been awaited. Awaited 1 times.
FAILED tests/test_bybit_btc_anchor_derive.py::test_binance_with_btc_is_unchanged_at_derive_level
1 failed in 34.59s
cmp: identical (exit 0)
git status --short (service files):
--- GREEN ---
1 passed in 16.70s
```

## Deviations from Plan

1. **[Process] Tracer RED taken with the writer present and the call absent.** The tracer's helper wraps the real `_record_basis_change_once`, so with no function at all it would fail with an `AttributeError` instead of an assertion. I added the function first, ran the tracer RED on the missing call (`assert 0 == 1`), then added the call. The first commit holds both.
2. **[Plan addition, test-only]** `test_a_failing_basis_change_write_logs_the_class_only_and_never_raises` pins the never-raises and class-name-only log promise of T-301-19 (the plan's G9 behaviour names it inside the first-day arm). A separate arm keeps the first-day arm's RED single-cause. It has no neuter block of its own; it is not one of the plan's seven gates.
3. **[Plan addition, test-only]** The shared harness capture (`_build_ctx` in `tests/test_derive_broker_dailies_dualmode.py`, outside this plan's write scope) records `on_conflict` but not `ignore_duplicates`. The tracer therefore proves `ignore_duplicates=True` through a proxy (`_UpsertOptions`) that wraps the supabase client handed to the REAL writer; the first-day-kept proof is the honouring fake in the G9 (a) arm.
4. **[Process] The per-plan commit ledger file was written just before the first commit**, not before the first edit. `plan_head_before` is plan 04's SUMMARY commit (`404962f76`), which was HEAD at executor start and still HEAD at the first commit, so the measured count of 3 is exact.
5. **[Process] G9 (c) and G9 (d) were run twice** (see the process note above). No file was ever left neutered: `cmp` against the backup was identical after every run, and `git status --short -- services` was empty at the end.
6. **[Env] The full suite was not re-run at the merge base** (see Verification): no extra worktrees were allowed here.

Otherwise: plan executed as written. No fix was needed in the marker writer or its call after the Task 2 and Task 3 arms ran.

## Ship notes for plans 02 to 05 (one PR; the CHANGELOG entry is the phase agent's)

`### Root cause`: Bybit's `totalWalletBalance` is collateral-weighted (a 2% BTC haircut measured by the plan 01 probe), so the D-04 wallet check compared a weighted figure with our unweighted wallet and refused a BTC-holding key `uta_wallet_mismatch` every night, and the stored open profit `totalEquity - totalWalletBalance` carried the haircut as open profit.

`### Fixed`: the comparator (plan 02: Bybit's own unweighted coin-level wallet from the same reply, with the BTC leg restated at the caller's stored close); the open profit (`totalEquity` minus that coin-level wallet).

`### Changed`: BTC held on a Bybit account counts in the key's anchor at the stored daily BTC close from the change day (plan 03's anchor), in key mode and strategy mode alike (plan 04); the derive waits for a late close (one writer request, a 15-minute claim-fenced deferral before 06:00Z with no mark venue read, `wallet_unpriced` refusal past it, a transient FAILED only when the close store cannot be read); the dry run passes the same close; the marker row `basis_change:bybit_btc_in_anchor` (this plan); the strategy side's change day is named in the entry as "the first mark stored after the deploy".

`### Removed`: the plan 01 probe script (`analytics-service/scripts/utamark_probe.py`) and its test (deleted in plan 02's commit).

`### Tests`: the plan 02 gates, plan 03's seven, plan 04's eight, this plan's seven; the shared Bybit UTA row fixtures; mypy strict clean.

Known limits, for the entry:
1. (plan 04) A Bybit key holding a dust-sized BTC balance that used to mark now waits for the close and, on a no-close night past 06:00Z, refuses `wallet_unpriced` that night.
2. (plan 04) A never-marked key holding BTC re-rolls its derived history once at the deploy; no such key is derivable on PROD today per the probe.
3. (this plan, W3) The strategy side gets no marker row of its own. The book's row is written by whichever derive mode stores the key's first Bybit mark after the change, dated with that mark's day; the strategy's return series moves to the BTC-in-anchor basis from the same change day with no dated row. The ship entry names the rule; plan 06's records entry names the date once measured.
4. (plan 02, carried) `totalWalletBalance` is read for finiteness only and is not compared.

Do not merge between 00:00Z and 01:45Z (the nightly chain window). Pre-push gate for the phase agent: the full suite on the ship branch (this plan's local run shows the 22 environment and load failures named above, which the CI venv, with `quantstats 0.0.86` and `pytest-xdist` per `requirements-dev.txt`, does not have), the CI mypy command (clean here), `node scripts/verify-plan-anchors.mjs --pending` and the `.planning`-reading vitest files before any records push.

## Notes for the reviewer

- **The marker is the book's row and ON CONFLICT DO NOTHING.** A derive that loses the write race still gets a stored row back from `write_nav_mark` (the winner's), so it also calls the writer, with the winner's day; the `ON CONFLICT` keeps the first writer's day for the same allocator. That means a SECOND Bybit key of the same owner, marked on a later day, cannot move the date. This is the intended per-allocator "first day" and Phase 296's text should say "the first Bybit mark stored after the deploy", not "each key's".
- **The marker is written for any stored Bybit mark**, including a USDT-only key with no BTC (the open-profit rule changed for every Bybit mark), as the plan recorded.
- **A mark stored on the deploy night by an old worker is not dated.** Only a mark stored by the new code writes the row, so the first day is the first night the new worker stores a Bybit mark.
- `db_execute` is the job worker's own thread-pool wrapper; the writer is one blocking upsert inside it, same as `_record_nav_mark_refusal`.
- The `_UpsertOptions` proxy in the tracer wraps `ctx.supabase` for the writer call only; it reads, never alters, the write.

## Known Stubs

None.

## Threat Flags

None. The only new write is the marker row in an existing table, under that table's existing owner-SELECT, service-role-write policy; the payload is the rule word and an ISO day. The only new log line is `basis change marker not recorded (error=<class>)`: no key id, amount, coin or `token=`. T-301-18 (a stored mark rewritten) is mitigated and its neuter is G8; T-301-19 holds by the payload shape, the log shape and `test_a_failing_basis_change_write_logs_the_class_only_and_never_raises`; T-301-20 (the first day overwritten, or written by a refusal, a found stored mark or another venue) is mitigated and its neuters are G9 (a) to (d).

## Self-Check: PASSED

- `analytics-service/services/job_worker.py` and `analytics-service/tests/test_bybit_btc_anchor_derive.py`: FOUND; `8920897b1`, `ff22373e0` and `88e222587` are ancestors of HEAD: FOUND (checked below before the final commit).
- `services/job_worker.py`, `services/nav_marks.py` and `services/equity_reconstruction.py` byte-identical to the committed text after every neuter (`cmp` exit 0 each time; `git status --short -- services` empty).
- `services/nav_marks.py`, `services/benchmark.py`, `services/native_to_usd.py`, `supabase`, `src` unchanged against the merge base: confirmed (the guard exits 0). No file under `supabase/migrations` on the branch.
