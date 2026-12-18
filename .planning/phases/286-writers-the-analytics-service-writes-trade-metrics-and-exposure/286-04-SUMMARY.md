---
phase: 286-writers-the-analytics-service-writes-trade-metrics-and-exposure
plan: 04
subsystem: analytics-service
tags: [analytics_runner, store-nothing, data_quality_flags, pagination, pytest, mypy]

requires:
  - phase: 286
    plan: 03
    provides: "the shared-key and native-unit refusals, the fail-closed probe (raising), the FakeDb harness"
  - phase: 286
    plan: 02
    provides: "the turnover copy; the TS gate baseline (vitest Step 0)"
provides:
  - "a failed panel writer stores nothing (three columns NULL, both panel kinds deleted), names its stage by a fixed code in position_metrics_error, and the compute still completes"
  - "the unshared-key probe fails closed (KEY_SHARING_PROBE_FAILED)"
  - "_write_panel_series returns the result it stored and converts an upsert failure to SIBLING_BATCH_UPSERT_FAILED"
  - "a typed pagination truncation (any writer read) and a failed series delete stay fail-loud"
  - "a 7,000-fill, 3,000-snapshot scale arm and the phase gate readings"
affects: []

actuals:
  tokens: 10900
  tasks: 3
  commits: 2

plan_head_before: 59eb0065a0c0092cdff100f91b65490abca39868
plan_head_after: 8b0fd784b1f7097c25d4787f97b55a8c71c66377

key-files:
  created: []
  modified:
    - analytics-service/services/analytics_runner.py
    - analytics-service/tests/test_trade_panels_writer.py
    - analytics-service/tests/test_job_worker_sync_funding.py

key-decisions:
  - "One stage-tracked handler in _compute_trade_panels instead of seven try blocks: `stage` is set before each stage, one `except PaginatedSelectTruncated: raise` precedes one `except Exception`, so a truncation re-raise, the single warning and the code mapping live in one place and one neuter (R-D) bites every read."
  - "The fills notional conversion sits inside the fills stage, so a malformed `trades.cost` is reported as FILLS_FETCH_FAILED (the objective's table does not name that conversion)."
  - "The side split (_compute_position_side_volume_pcts) moved out of the pure-transform block into the positions-read stage so it carries POSITION_SIDE_VOLUME_FAILED, as the table says; it runs before the volume transforms and reads only fills and positions, so no figure changes."
  - "The non-list probe payload still raises a RuntimeError inside the probe's own try, so one handler logs it (class name RuntimeError) and maps it."

requirements-completed: [W-3, W-7, W-8]

status: complete
completed: 2026-12-15
---

# Phase 286 Plan 04: Store-nothing failure arm, scale bound and phase gate Summary

**Any panel-writer failure now stores nothing (three NULL columns, both series kinds deleted), names the failed stage with a fixed code and lets the compute finish `complete`; a pagination truncation and a failed series delete still fail the run; a 7,000-fill strategy is read in full.**

## Accomplishments

- `_trade_panels_failed(code, pair)` plus seven `_PanelStage` constants (`KEY_SHARING_PROBE_FAILED`, `FILLS_FETCH_FAILED`, `SNAPSHOTS_LOAD_FAILED`, `RECONSTRUCTION_FAILED`, `POSITION_SIDE_VOLUME_FAILED`, `TRADE_PANELS_COMPUTE_FAILED`, `SIBLING_BATCH_UPSERT_FAILED`), each stamping `position_metrics_failed` true, `position_metrics_error` = code and the stage's declared pair where one exists. One warning per failure names the strategy, the code and the exception class; the traceback goes to the operator log only and no exception text reaches a flag.
- `_compute_trade_panels` tracks the current stage and has one handler: truncation re-raises first, anything else returns the store-nothing result. The probe's read exception or non-list payload takes the same path, so it fails closed and `reconstruct_positions_atomic` never fires.
- `_write_panel_series` returns the `TradePanelsResult` it stored. A raising upsert (not a truncation) is converted to `SIBLING_BATCH_UPSERT_FAILED`, both kinds are deleted and that result is returned; the deletes are not wrapped, so a failed delete reaches the runner's catch-all (status `failed`, job retries). `run_csv_strategy_analytics` rebinds `_panels` to the returned value before the flag merge and the `_mark_complete` payload.
- Tests (`test_trade_panels_writer.py`, 20 new arms): 9 stage arms (fills read, snapshot loader, `compute_exposure_metrics`, `reconstruct_positions`, positions read, the mix transform, the quantity-grid transform, probe raises, probe non-list), the upsert arm, two delete arms (one per kind), a truncation arm parametrized over seven reads (probe, fills, snapshot loader, exposure, reconstruct, positions, panel upsert), and the scale arm. Harness additions: read hooks, rpc and delete hooks, per-table rows-served counter.
- `test_job_worker_sync_funding.py`: only the `TestSyncFundingMalformedRowDecision` docstring changed (the stale "no non-test caller" parenthetical now names the Phase 286 writer and why the premise holds: `TRADE_METRICS_ALLOWLIST` holds no funding key).

## Deviations from Plan

None in the plan's behaviour. Recorded choices:

1. **[Design] One stage-tracked handler instead of per-stage wrappers.** The plan says "wrap each stage ... re-raise `PaginatedSelectTruncated` before any `except Exception` in every wrapper." One handler with a `stage` variable does exactly that once, so the truncation re-raise cannot be forgotten in one wrapper. R-D therefore removes the single re-raise, and the truncation arm is parametrized over seven reads (a stricter pin than the plan's one snapshot-stage arm). The upsert path has its own re-raise (R-D2).
2. **[Observation] Stage assignment of two statements the table does not name.** The fills notional conversion is in the fills stage; the side split is in the positions-read stage (the table names it there).
3. **[Observation] Delete and truncation arms were already GREEN at the plan-286-03 state** (10 failed, 3 passed at the first run: the 9 stage arms plus the upsert arm failed, the two delete arms and the truncation arm passed). They are "stay loud" arms; their bite is R-C, R-D and R-D2 below.
4. **[Rule 3 - Blocking, as in 286-02] vitest ran with `--testTimeout=60000`** (the machine was under load from parallel agents; the default 5 s per-test timeout fails heavy arms at random). No test was skipped.
5. **Baseline re-measured, not trusted.** The plan's `be509218b` numbers (23763 passed) are stale after the rebase. At plan start (`59eb0065a`, detached scratch worktree, serial, no xdist): `20 failed, 23786 passed, 108 skipped, 7 xfailed in 2305.40s`, with the same 20 failing ids as the plan's reading (17 `tests/test_metrics.py`, 1 `tests/test_qstats_gate.py`, 1 `tests/test_ccxt_implicit_contract.py`, 1 `tests/test_xdist_group_is_real.py`).

## PROOF-01 records

Method: `cp` `analytics_runner.py` to a scratch backup (`scratchpad/p286-04/runner.bak`), apply the single named edit with `python3 neuter.py apply <name>` (each edit asserts its anchor occurs exactly once), run the arm with `python3 -m pytest <ids> -q -p no:cacheprovider --tb=line` from `analytics-service/`, restore with `python3 neuter.py restore` (`cp` back, then `cmp`; every run printed `cmp restore: identical`), then rerun GREEN. Never git checkout, restore or stash.

**RED at the plan-286-03 state (before the implementation).** Command: `python3 -m pytest tests/test_trade_panels_writer.py -q -p no:cacheprovider --tb=line -k "failed or truncation"`. Result: `10 failed, 3 passed`. Stage arm lines: `E   RuntimeError: boom 987654.32` then `E   services.job_failure.CsvComputationFailed: 500: CSV analytics computation failed` (`ERROR quantalyze.analytics.runner:analytics_runner.py:3253 csv analytics failed for strat-286: boom 987654.32`); probe non-list arm: `E   RuntimeError: trade panels: the unshared-key probe for strat-286 returned a str payload, not a list`. The upsert arm: `CsvComputationFailed: 500` (reached the catch-all). GREEN after the implementation: `36 passed` (then `42 passed` once the truncation arm was parametrized; final file `43 passed`).

**R-A (store nothing).** Edit: in `_trade_panels_failed`, `series_deletes=_PANEL_SERIES_KINDS,` became `series_deletes=(),`. Command: `python3 -m pytest "tests/test_trade_panels_writer.py::test_a_failed_writer_stage_stores_nothing_names_its_stage_and_still_completes[fills-read]"`.
- RED: `E   AssertionError: upserted [] + deleted [] must name each panel kind exactly once` (`1 failed in 13.70s`).
- restore: `cmp restore: identical`. GREEN: `179 passed` (Task 1 group).

**R-B (upsert conversion).** Edit: in `_write_panel_series`, `stored = _panels_stage_failed(strategy_id, _STAGE_UPSERT, exc)` became `raise`. Command: `...::test_a_failed_panel_series_upsert_stores_nothing_and_stamps_the_sibling_pair`.
- RED: `E   RuntimeError: boom 987654.32` and `E   services.job_failure.CsvComputationFailed: 500: CSV analytics computation failed` (`1 failed in 14.46s`).
- restore: `cmp restore: identical`. GREEN as above.

**R-C (delete stays loud).** Edit: the delete loop wrapped in `try: ... except Exception: logger.warning("neutered: ...")`. Command: `...::test_a_failed_delete_of_a_panel_series_fails_the_run_so_the_job_retries`.
- RED: `E   Failed: DID NOT RAISE <class 'services.job_failure.CsvComputationFailed'>` for both `[exposure_series]` and `[turnover_series]` (`2 failed in 10.97s`).
- restore: `cmp restore: identical`. GREEN as above.

**R-D (truncation stays loud, compute handler).** Edit: the `except PaginatedSelectTruncated: raise` ahead of the compute's `except Exception` removed. Command: `...::test_a_pagination_truncation_in_any_writer_read_stays_fail_loud`.
- RED: `E   Failed: DID NOT RAISE <class 'services.db.PaginatedSelectTruncated'>` x6, failing `[probe]`, `[fills]`, `[snapshot-loader]`, `[exposure]`, `[reconstruct]`, `[positions-read]` (`6 failed, 1 passed in 11.09s`; the passing arm is `[panel-upsert]`, which has its own re-raise).
- restore: `cmp restore: identical`. GREEN as above.

**R-D2 (truncation stays loud, upsert).** Edit: the `except PaginatedSelectTruncated: raise` in `_write_panel_series` removed. Same command.
- RED: `E   Failed: DID NOT RAISE <class 'services.db.PaginatedSelectTruncated'>` on `[panel-upsert]` (`1 failed, 6 passed in 10.86s`).
- restore: `cmp restore: identical`. GREEN as above.

**R-E (probe fails closed).** Edit: the probe read wrapped in `try/except Exception: holders = []` and `if not isinstance(holders, list):` became `if False:` (an unreadable probe reads as "unshared"). Command: `...::test_a_failed_writer_stage_stores_nothing_names_its_stage_and_still_completes`.
- RED: `E   assert {'avg_duration_days': 1.0, 'avg_losing_trade': 0.0, 'avg_roi': 0.2, 'avg_winning_trade': 200.0, ...} is None` (`[probe-raises]`) and `E   KeyError: 'position_metrics_failed'` (`[probe-non-list]`) (`2 failed, 7 passed in 11.06s`).
- restore: `cmp restore: identical`. GREEN as above.

**R-F (paging).** Edit: the writer's paged `positions` read became a bare `supabase.table("positions").select(...).eq(...).execute()`. Command: `...::test_scale_7000_fills_and_3000_snapshots_are_read_in_full_through_1000_row_pages`.
- RED: `E   AssertionError: the writer's positions read served 1000 of 3500 rows` (`1 failed in 12.88s`).
- restore: `cmp restore: identical`. GREEN: `1 passed` (scale arm wall time `1.19s` and `1.99s` on two GREEN runs, against the 30 s ceiling; reconstruction wrote 3,500 positions, the stored `trade_metrics.total_fills` is 7000 and `exposure_series` has 600 points).

## Phase gate

- Targeted Task 3 pytest (`grep -l run_csv_strategy_analytics tests/*.py` plus `test_computing_started_at_stamp.py`, `test_metrics_parity.py`, `test_paginate_277_07.py`, `test_job_worker_sync_funding.py`, `test_analytics_runner.py`): `1027 passed, 8 skipped, 531 warnings in 68.81s` (threshold 915; the 8 skips are the pre-existing ones of 286-01 and 286-03, nothing here adds a skip). The 31-file census alone: `957 passed, 8 skipped` (938 at plan 286-03 plus the 19 arms of Task 1).
- Task 1 group (`test_trade_panels_writer.py`, `test_csv_analytics_runner.py`, `test_computation_error_provenance_census.py`, `test_computing_started_at_stamp.py`, `test_dark_path_deleted.py`): `179 passed, 1 warning`.
- mypy strict (the running-service surface): `Success: no issues found in 152 source files` (after each task and at the gate).
- Dark-path range check: `git diff --quiet "$(git merge-base HEAD origin/main)"..HEAD -- analytics-service/tests/test_dark_path_deleted.py analytics-service/tests/_scan_helpers.py` exits 0; `services/job_worker.py` unchanged against the merge base (exit 0).
- Serial full analytics-service suite, `cd analytics-service && python3 -m pytest -q -p no:cacheprovider`: `20 failed, 23806 passed, 108 skipped, 7 xfailed, 4414 warnings in 1517.68s (0:25:17)`. The FAILED ids are identical to the plan-start baseline (`diff` of the two sorted id lists printed no difference): 17 `tests/test_metrics.py` (live-quantstats parity against the locally installed quantstats), 1 `tests/test_qstats_gate.py`, 1 `tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin`, 1 `tests/test_xdist_group_is_real.py` (no xdist). Passed 23806 = baseline 23786 plus this plan's 20 new tests. CI's coverage run (`pytest -n auto --dist loadgroup ... --cov-fail-under=80`) still happens at ship.
- `npm ci`: exit 0 (lockfile only, no package added); `npm run typecheck`: exit 0, 0 `error TS` lines; `npx vitest run src/lib/factsheet "src/app/factsheet/[id]/v2" --testTimeout=60000`: `Test Files  1 failed | 219 passed (220)`, `Tests  2 failed | 4157 passed (4159)`. The two failures are `src/lib/factsheet/compute.conventions.test.ts` "fixture B: a series with zero-return days" and "fixture C: a series with interior calendar gaps", the same two inline-snapshot mismatches plan 286-02's Step 0 baseline recorded at its HEAD; this plan touches no TypeScript, so nothing new fails.
- Acceptance greps: `KEY_SHARING_PROBE_FAILED` in the runner 2, `TRADE_PANELS_COMPUTE_FAILED` 1, `def _trade_panels_failed` 1, `SIBLING_BATCH_UPSERT_FAILED` in the test file 2, `no non-test` in the funding test 0, `Phase 286` 1.
- No Docker and no PROD access used. pytest ran serial from `analytics-service/`. STATE.md and ROADMAP.md untouched.

## Known limits

1. `profit_factor` and `payoff_ratio` have no producer, so the Trade profit factor and Payoff ratio cells stay dashes after the backfill (CONTEXT plan-time decision; RESEARCH Open Question 2). A PROD re-measure showing them empty is not a partial failure.
2. The refresh-snapshot restore (`capture_refresh_snapshot` / `restore_refresh_snapshot`) covers four `strategy_analytics` columns and three basis kinds, not the three trade-panel columns nor the two panel kinds; a protected refresh that fails after the panel upsert leaves fresh panel series beside restored scalars (RESEARCH Finding 3, Pitfall 6; extending it needs a migration, out of scope).
3. A `_mark_complete` failure after the panel upsert leaves fresh series under an older `computed_at` until the retry (RESEARCH Pitfall 6).
4. Q2's store-nothing covers the three columns and the two panel kinds; `reconstruct_positions` rewrites the owner-only `positions` table before later stages can fail, so a failure after it leaves freshly rebuilt positions behind (this plan's objective; not a published panel figure).
5. A fully flat day has no grid date (`_load_position_time_series` skips flat rows), so the close-out day's turnover is measured at the next held day against the last held day (pre-existing loader behaviour; the quantity grid does not change it).
6. A date where a held symbol has no positive mark is left out of the turnover series (the planner's whole-date rule, 286-01; the helper flags the next date in `turnover_gap_dates`).
7. A symbol that leaves the book is priced at its last stored mark (the planner's exit rule, 286-01): its turnover counts its last stored USD size, not the actual exit fill price, which the snapshots do not carry.
8. Native-unit and unit-switched records store their P&L and dollar-volume keys as null with `trade_pnl_unit_unverified` (RESEARCH A3: the unit of `trades.cost` there is unverified).
9. The quantity grid assumes `size_usd` is USD notional for every venue the four PROD strategies use (RESEARCH A1); the post-ship re-measure checks the turnover values are fractions.
10. Multi-key composites keep NULL columns (CONTEXT Deferred Ideas).
11. The strategy grid's health score reads the stored `win_rate` for an eligible strategy instead of its neutral 50 (an effect of the writer; `src/lib/health-score.ts` `winRateScore` is unchanged and reads `trade_metrics.win_rate` as a fraction; what anon may read is 285.1's decision).
12. The `TRADE_MIX_HAS_MAKER_TAKER` value on Railway is unknown (RESEARCH A5): the stored mix has two or four buckets; the parser reads both.
13. **A native-unit or unit-switched record with NO fills stores NULL `trade_metrics` and `volume_metrics` without the `trade_pnl_unit_unverified` flag** (286-03 SUMMARY, decision 4: the stamp sits inside the fills branch). There is no unverified dollar figure to flag, so the flag is absent by design, but a reader looking for the flag on every native record will not find it there.
14. **A full exit to flat is seen only at the next day with positions** (286-01 SUMMARY, planner rule 2: a day with no held positions has no key in the loader's grid), so the turnover of a close-out day to flat is measured at the next held day.

## Post-ship

None of these ran before merge.

1. **Ship gate.** The PR is not opened for merge until a migration named like `*anon_dollar_columns_revoke*` (285.1 PR-B) is on origin/main and applied on PROD. Measured at this plan's end: `supabase/migrations/20261211120000_anon_dollar_columns_revoke.sql` is in this branch's base (main commit `79370abfc`), so the repo half holds; the PROD apply must be re-confirmed (marker query first) at ship time.
2. **Backfill and re-measure.** After the deploy, recompute the four strategies with fills through the product's own recompute path (marker query first), then re-measure PROD: rows carrying `trade_metrics`; fresh `exposure_series` / `turnover_series` rows on `{date, value}`; the six legacy rows gone; every turnover `value` a fraction (no value above a few units). Also check no strategy shows `position_metrics_failed` it did not before (the admin Position Metrics Failed count now lights on a writer failure).
3. **283-UI-SPEC copy rows.** The `283-UI-SPEC.md` copy rows for the turnover subtitle, caption and the two retired approximation sentences are updated on `main` after the ship (a ship branch changes nothing under `.planning`).
4. **CHANGELOG.** The entry names the numerator repair ("the proxy denominator was right; the numerator was not") and the store-nothing arm, and re-greps `TODOS.md` for any entry this phase closes (none named at plan time).

## Known Stubs

None.

## Threat Flags

None. New surface is the plan's own register (T-286-12 to T-286-17): fixed code strings in the existing `position_metrics_error` / `*_error` flag keys, no new endpoint or column. The `position_metrics_error` key now also takes the values `KEY_SHARING_PROBE_FAILED` and `TRADE_PANELS_COMPUTE_FAILED` (CONTEXT "Planner rulings").

## Commits

- `6aae86109` feat(286-04): a failed panel writer stores nothing, names its stage, and the compute still completes (Task 1)
- `8b0fd784b` test(286-04): a 7,000-fill strategy is read in full through 1000-row pages; the funding test names its new caller (Task 2)
- Task 3 (the phase gate) changes no file but this SUMMARY.

## Self-Check: PASSED

Files present: `analytics_runner.py`, `test_trade_panels_writer.py`, `test_job_worker_sync_funding.py`; both commits are ancestors of HEAD (`git rev-list --count plan_head_before..HEAD` = 2 before this SUMMARY's commit); STATE.md and ROADMAP.md untouched; the scratch baseline worktree was removed.
