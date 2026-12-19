---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 14
subsystem: testing
tags: [debt-04, postgrest-max-rows, census, ledger, pytest, proof-01, phase-close]
requires:
  - phase: 277-02
    provides: analytics-service Python census scanner, judge and ledger-py.txt
  - phase: 277-13
    provides: strict TS census gate and its PROOF-01 record
provides:
  - "strict Python census gate: judge(findings, ledger), parse_rows(text, source=...); ledger-py.txt is the only row source"
  - "A3b needles: a finding verdict in the class column is UNKNOWN CLASS"
  - "PROOF-01 record: S1-py GREEN-then-RED and 15 Python arms against the final judge (14 RED on the live tree, A4c RED at its needle only)"
  - "phase closing evidence: no pending directory, zero defects on both layers, none of the 38 former transitional keys ledgered, full suites as run locally"
affects: [DEBT-04]
key-files:
  modified:
    - analytics-service/tests/test_unbounded_select_census.py
    - scripts/unbounded-select-census/ledger-py.txt
key-decisions:
  - "Task 2 changes no tracked file: the closing evidence lives in this SUMMARY only"
  - "The A4c arm bites at the needle, not on the live tree: analytics-service holds zero chains accepted only by a primary-key eq (measured)"
status: complete
estimate:
  tokens: 65000
  tasks: 2
actuals:
  tokens: 6500   # chars/4 over the two changed files (about 26000 chars of diff and new text)
  tasks: 2
  commits: 1
plan_head_before: a0576db02f3caf6d354ae71180425088ee97687d
plan_head_after: e47dee3cf8a94c3651b429ce5afd73a00b59bb62
requirements-completed: [DEBT-04]
completed: 2026-12-09
---

# Phase 277 Plan 14: Strict Python census gate and phase closing evidence Summary

**The Python census gate now accepts a select chain in `analytics-service/` only through a `ledger-py.txt` row with one of the nine classes or a syntactic bound; a re-planted transitional file that excused a pre-fix site before the change excuses nothing after it, 14 of 15 gate arms were each seen RED on the real tree then GREEN after a byte-identical restore (the 15th, A4c, bites at its fixture only), and the phase closes with no pending directory, zero defects on both layers and none of the 38 former transitional keys ledgered.**

BASE_SHA `a0576db02f3caf6d354ae71180425088ee97687d`. PHASE_BASE `4001a44b2f4750518505a1bdfecaa7c3a7bc6a25` (parent of `87935dd82`, the commit that added `scan.ts`; re-derived with the plan's command and equal to the PHASE_BASE in 277-13's SUMMARY). The original py rows were recovered from `18935e01f` (277-02's commit); the ts rows from `7cca32f1b` (277-04's commit).

## What changed (commit `e47dee3cf`)

- `analytics-service/tests/test_unbounded_select_census.py`: `judge(findings, ledger)` and `parse_rows(text, *, source)`. The reader of the transitional files, `PENDING_VERDICTS`, `PENDING_DIR`, the `kind` parameter, the pending branches of the judge, the stale-pending message, the A10 needle, the pending-row needles in A1 and A6, and every docstring sentence about the mechanism are gone. A verdict token in the class column fails the closed-set check and is reported `UNKNOWN CLASS` (A3b, parametrised over `UNBOUNDED` and `LIMIT_OVER_CAP`, plus a look-alike with class `IN` that is accepted). The census print now shows `findings=N (UNBOUNDED a, LIMIT_OVER_CAP b)`.
- `scripts/unbounded-select-census/ledger-py.txt`: header only. It says the gate is strict, that this file is the only row source, and that a finding verdict in the class column is an `UNKNOWN CLASS`. `git diff` shows only comment lines; the 49 rows and `ENTRY_COUNT: 49` are byte-identical.

## Pre-edit records

- `test ! -e scripts/unbounded-select-census/pending` succeeded; `git ls-files scripts/unbounded-select-census/pending` printed nothing.
- The live Python test did not fail on the absent directory (277-02's reader already treated it as zero rows), so there was no gap message to record. Before the edit: `55 passed in 7.94s`.
- Comment-filtered grep before the edit: `grep -av '^[[:space:]]*#' analytics-service/tests/test_unbounded_select_census.py | grep -ac 'STALE pending row'` printed **3** (the judge message, and two needle assertions). After the edit it prints **0**; the message was a literal, not built from parts.
- The final run is `53 passed` (55 minus the five pending/A10 needles, plus three A3b needles). It includes tests named `test_A3b_...` (three) and none named `A10`.

## S1-py: a re-planted transitional file excuses a pre-fix site

Setup, both times: `analytics-service/services/okx_archive_fills_chain.py` written with its PHASE_BASE content (byte backup of the current file taken first, in a private scratch directory), and `scripts/unbounded-select-census/pending/277-07.txt` holding the original header line and only the original `compute_jobs` / `_read_recent_jobs` row (`py  analytics-service/services/okx_archive_fills_chain.py  compute_jobs  _read_recent_jobs  1  UNBOUNDED  # time-written window; only any(...) is used`). Command: `cd analytics-service && python -m pytest tests/test_unbounded_select_census.py -q -p no:cacheprovider`.

- **Before the removal (HEAD = BASE):** `55 passed in 8.47s`. The reader excused the pre-fix site. As a control, with the planted file moved aside and everything else identical, the live test went RED naming the same site (so the pre-fix file really holds a finding). Restore: `cp` the file back, `cmp` printed nothing (exit 0), planted file and directory removed, `test ! -e` on the directory succeeded.
- **After the removal (same setup):** `1 failed, 52 passed in 7.24s` with
  `UNACCOUNTED analytics-service/services/okx_archive_fills_chain.py:222 table=compute_jobs function=_read_recent_jobs#1 verdict=UNBOUNDED. Remedies: (1) read every row through services.db.paginated_select(builder, order_by=...); (2) bound the read: .limit(N) with a comment saying why, .range(), .single()/.maybe_single(), or select(..., count="exact", head=True) when only the count is used; (3) ONLY if the row set is bounded by construction, add a row with a reason class to scripts/unbounded-select-census/ledger-py.txt (never for a growth-table read).`
  The census line printed with it: `files scanned=151 candidates=177 findings=50 (UNBOUNDED 50, LIMIT_OVER_CAP 0) accepted=127 ledger rows=49`. Restore: `cp` back, `cmp` exit 0, planted file and directory removed, then `53 passed in 6.20s`.

## PROOF-01 on the real tree (final judge)

Command each time, from `analytics-service/`: `python -m pytest tests/test_unbounded_select_census.py -q -p no:cacheprovider` (the venv python, pinned for this phase). A driver script did exactly these steps for every arm and printed what it saw; its log is the source of every line below (the driver cut each printed problem line at 230 characters, so the tail of a long quoted line, such as the Remedies sentence, is the judge's message template from the module and not a captured string): byte backup of the test module, the ledger and `services/job_worker.py` into a private scratch directory by `cp`, the edit, the run, `cp` back, `cmp <backup> <file>` for all three files (every exit code 0, empty output, every time), the run again. No git checkout, restore or stash. Live census before any arm: `files scanned=151 candidates=177 findings=49 (UNBOUNDED 49, LIMIT_OVER_CAP 0) accepted=128 ledger rows=49 residuals={'limit-at-cap': 6, 'limit-unresolved': 8} var-followed=92`; by acceptance route: syntax 108, paginated_select 19, head 1, pk 0. GREEN below is `53 passed` in each case (6.2 to 6.9 s).

1. **A1, delete the `routers/simulator.py` `portfolio_strategies` ledger row** (`ENTRY_COUNT` 49 to 48 in the same edit to isolate the arm).
   RED `1 failed, 52 passed in 6.81s`: `UNACCOUNTED analytics-service/routers/simulator.py:247 table=portfolio_strategies function=portfolio_simulator#1 verdict=UNBOUNDED. Remedies: (1) read every row through services.db.paginated_select(...` . `cmp` exit 0. GREEN `53 passed in 6.19s`.
2. **A2, append a row for `routers/cron.py` `api_keys` `no_such_function`** (`ENTRY_COUNT` 49 to 50).
   RED `1 failed, 52 passed in 7.66s`: `STALE ledger row scripts/unbounded-select-census/ledger-py.txt:109 analytics-service/routers/cron.py table=api_keys function=no_such_function#1 class=PS: no unbounded chain has this key any more. Delete the row.` `cmp` exit 0. GREEN `53 passed in 6.73s`.
3. **A3, class `PS` changed to `ZZ`** on the `simulator.py` `portfolio_strategies` row.
   RED `1 failed, 52 passed in 6.78s`: `UNKNOWN CLASS 'ZZ' at line 78 of scripts/unbounded-select-census/ledger-py.txt: ledger tags are UK, IN, REF, MUT, PS, UIS, WC, RET, OP` and `UNACCOUNTED ... simulator.py:247 ... portfolio_simulator#1` (an unknown class excuses nothing). `cmp` exit 0. GREEN `53 passed in 6.57s`.
4. **A3b, the same row's class changed to `UNBOUNDED`.**
   RED `1 failed, 52 passed in 6.81s`: `UNKNOWN CLASS 'UNBOUNDED' at line 78 of scripts/unbounded-select-census/ledger-py.txt: ledger tags are UK, IN, REF, MUT, PS, UIS, WC, RET, OP` and the same `UNACCOUNTED` line. `cmp` exit 0. GREEN `53 passed in 6.89s`.
5. **A4a, `"range"` removed from `BOUND_METHODS`.**
   RED `3 failed, 50 passed in 6.46s`; `UNACCOUNTED` names the range-bounded chains `routers/match.py:2386 match_batches _retention_sweep#1`, `:2410 match_batches _retention_sweep#2`, `services/job_worker.py:7209 allocator_holdings _read_holdings#1`, `services/okx_archive_fills.py:784 trades _page#1`, `services/position_reconstruction.py:845 funding_fees _fetch_funding#1`; the needles `test_A4_each_syntax_bound_is_accepted[.range(0, 9)]` and `test_A6_range_resolves_to_its_width` fail too. `cmp` exit 0. GREEN `53 passed in 6.31s`.
6. **A4b, the `head=True` acceptance disabled** (`False and ...`).
   RED `2 failed, 51 passed in 6.65s`: `UNACCOUNTED analytics-service/services/job_worker.py:18915 table=portfolio_alerts function=_count_alerts#1 verdict=UNBOUNDED`, which is the `_count_alerts` COUNT that 277-06 introduced and the only head-count read in the tree; plus `test_A4_head_true_is_accepted_and_head_false_is_flagged`. `cmp` exit 0. GREEN `53 passed in 6.57s`.
7. **A4c, the `.eq("id", ...)` acceptance disabled** (`False and ...`).
   RED `1 failed, 52 passed in 6.22s`, and the failure is the needle only: `test_A4_each_syntax_bound_is_accepted[.eq('id', x)]`. **The live-tree test stayed GREEN**, because no chain in `analytics-service/` is accepted only by a primary-key `eq` (measured above: `pk` 0). The plan expected the live RED to name pk-bounded reads; none exist, so the arm is proven able to fail at the fixture layer only. See Deviations. `cmp` exit 0. GREEN `53 passed in 6.17s`.
8. **A6, `services/job_worker.py` written with its PHASE_BASE content.**
   RED `1 failed, 52 passed in 6.15s`: `UNACCOUNTED analytics-service/services/job_worker.py:18407 table=trades function=_load_db_fills#1 verdict=LIMIT_OVER_CAP rows=50000: the read asks for 50000 rows but PostgREST returns at most 1000, so the code believes it got more than it did. ...`, and the file's other pre-fix sites as `UNACCOUNTED ... verdict=UNBOUNDED`: `:18555 portfolio_strategies _load_portfolio_ids#1`, `:18586 portfolio_alerts _load_existing_alerts#1`, `:18891 portfolio_alerts _count_alerts#1`. `cmp` exit 0. GREEN `53 passed in 6.21s`.
9. **A11, A6's file in place plus a ledger row at the `_load_db_fills` site** (`trades  _load_db_fills  1  PS`, `ENTRY_COUNT` 49 to 50).
   RED `1 failed, 52 passed in 6.20s`: `NOT LEDGERABLE analytics-service/services/job_worker.py:18407 table=trades function=_load_db_fills#1: a .limit/.range resolving to 50000 rows is truncated at 1000 by PostgREST; a ledger row cannot excuse it. Paginate it or lower N to the cap and detect reaching it.` and the `UNACCOUNTED ... verdict=LIMIT_OVER_CAP rows=50000` line (the finding stays unaccounted). `cmp` exit 0 on all three files. GREEN `53 passed in 6.16s`.
10. **P1, `PAGINATORS = frozenset()`.**
    RED `4 failed, 49 passed in 6.38s`; `UNACCOUNTED` names the chains handed to `paginated_select`, among them Phase 277's Python fixes: `routers/cron.py:2314 api_keys cron_sync#1`, `:2660 portfolio_strategies cron_sync#1` (277-07), `routers/match.py:419 strategies _load_candidate_universe#1` (277-05), `routers/portfolio.py:1623 weight_snapshots _generate_rebalance_drift_alert#1` (277-07), `services/analytics_runner.py:545 position_snapshots _load_position_time_series#1`, `services/equity_reconstruction.py:299 token_price_history _sel#1` (277-06), `services/exchange.py:2972 trades _get_symbols#1`, `:2980 position_snapshots _get_symbols#1`, `services/job_worker.py:7170`, `:18412 trades _load_db_fills#1`, `:18568 _load_portfolio_ids#1`, `:18608 _load_existing_alerts#1` (277-06), `services/match_eval.py:72 match_decisions compute_hit_rate_metrics#1` (277-05). `cmp` exit 0. GREEN `53 passed in 6.19s`.
11. **P2, the `.not_` step-over disabled.**
    RED `3 failed, 50 passed in 6.23s`: `UNACCOUNTED analytics-service/routers/portfolio.py:1969 table=strategies function=portfolio_optimizer#1` and `:2304 table=strategies function=portfolio_bridge#1`, plus `test_P2_not_step_over_accepted` and `test_P2_not_step_over_does_not_hide_a_trailing_bound`. `cmp` exit 0. GREEN `53 passed in 6.28s`.
12. **Variable following disabled** (`if name is None or name in seen:` becomes `if True:`).
    RED `3 failed, 50 passed in 6.15s`: 12 shown `UNACCOUNTED` lines for builder-variable sites, among them `routers/match.py:419 strategies _load_candidate_universe#1`, `:3292 profiles cron_recompute#1`, `services/analytics_runner.py:1376 csv_daily_returns _load_strategy_daily_returns#1`, `services/benchmark.py:362 benchmark_prices _read_page#1` and `:562 _page#1`, `services/job_worker.py:7170 csv_daily_returns _read#1`, `:18412 trades _load_db_fills#1`, `:19262 csv_daily_returns _load_allocator_daily_returns#1`, `services/match_eval.py:72` and `:172`, `services/nav_marks.py:481 <MARKS_TABLE> read_key_marks#1`, `services/okx_archive_job.py:1890 csv_daily_returns _page#1`; plus `test_A4_a_builder_variable_followed_to_its_limit_is_accepted`. `cmp` exit 0. GREEN `53 passed in 6.18s`.
13. **A7, `ANALYTICS_ROOT` pointed at an empty directory.**
    RED `2 failed, 51 passed in 4.95s`: `VACUOUS scanned 0 files, floor 135` and `VACUOUS found 0 select candidates, floor 159` (then the 49 ledger rows reported STALE because nothing was scanned). `cmp` exit 0. GREEN `53 passed in 6.38s`.
14. **A8, one TAB removed from the `simulator.py` `strategy_analytics` row** (`1<TAB>IN` became `1IN`).
    RED `1 failed, 52 passed in 6.13s`: `MALFORMED line 79 of scripts/unbounded-select-census/ledger-py.txt: need 7 TAB-separated fields layer=py, file, table, function, ordinal>=1, class, '# note' (got 6 fields)` and `UNACCOUNTED ... simulator.py:313 table=strategy_analytics function=portfolio_simulator#1` (a malformed row excuses nothing). `cmp` exit 0. GREEN `53 passed in 6.23s`.
15. **A8b, `ENTRY_COUNT` raised from 49 to 50.**
    RED `1 failed, 52 passed in 6.29s`: `ENTRY_COUNT 50 != 49 rows in scripts/unbounded-select-census/ledger-py.txt`. `cmp` exit 0. GREEN `53 passed in 6.31s`.

After the last arm `git status --porcelain` printed nothing: no neuter residue.

## Closing census evidence

- `test ! -e scripts/unbounded-select-census/pending` succeeds; `git ls-files scripts/unbounded-select-census/pending` prints nothing.
- Python live gate: `unbounded-select census (py): files scanned=151 candidates=177 findings=49 (UNBOUNDED 49, LIMIT_OVER_CAP 0) accepted=128 ledger rows=49 residuals={'limit-at-cap': 6, 'limit-unresolved': 8} var-followed=92`, no problem. Beside 277-02's HEAD `4001a44b2` reading (61 UNBOUNDED plus 1 LIMIT_OVER_CAP, 49 ledger rows, 13 pending rows): 61 - 12 = 49 UNBOUNDED, all ledgered; the 12 UNBOUNDED pending rows and the one LIMIT_OVER_CAP row are fixed, leaving 0 LIMIT_OVER_CAP.
- TS live gate (`npx vitest run src/__tests__/unbounded-select-census.test.ts scripts/unbounded-select-census`: `Test Files  2 passed (2)`, `Tests  73 passed (73)`): `unbounded-select-census: files=770 candidates=389 findings=84 (UNBOUNDED 84, LIMIT_OVER_CAP 0) ledgerRows=84` and `residual (accepted, not gated): limit-at-cap=6 limit-unresolved=6 paginator=26`. These match 277-13's final reading exactly. LIMIT_OVER_CAP is 0 on both layers and neither judge reports a problem.
- `git log --format='%h %s' -- scripts/unbounded-select-census/ledger-ts.txt scripts/unbounded-select-census/ledger-py.txt` lists only plan 277-02, 277-04, 277-13 and 277-14 commits:
  `e47dee3cf feat(277-14)`, `597d2c3ee feat(277-13)`, `7cca32f1b feat(277-04)`, `18935e01f test(277-02)`.
- The 38 former transitional keys (25 ts from the six files of `7cca32f1b`, 13 py from the three files of `18935e01f`). For each, `grep -aF -- '<layer>TAB<file>TAB<table>TAB<function>TAB<ordinal>TAB' <matching ledger>` printed nothing (exit 1) in every case. Control: the same grep with a real ledger row's key (`simulator.py` `portfolio_strategies`) matched exactly 1 line, so the grep can match. **Ledger-row hits: 0 of 38.**

| # | Plan | Layer | Former key (file / table / function / ordinal) | grep -aF in ledger |
|---|---|---|---|---|
| 1 | 277-08 | ts | src/app/api/cron/sync-funding/route.ts / strategies / handle / 1 | empty |
| 2 | 277-08 | ts | src/app/api/cron/reconcile-strategies/route.ts / strategies / handle / 1 | empty |
| 3 | 277-08 | ts | src/app/api/cron/cleanup-ack-tokens/route.ts / used_ack_tokens / handle / 1 | empty |
| 4 | 277-08 | ts | src/app/(marketing)/page.tsx / strategies / getSocialProofStats / 2 | empty |
| 5 | 277-09 | ts | src/lib/queries.ts / strategies / getPercentiles / 1 | empty |
| 6 | 277-09 | ts | src/lib/queries.ts / strategies / getPercentiles / 2 | empty |
| 7 | 277-09 | ts | src/lib/queries.ts / strategies / getOwnRowPercentiles / 1 | empty |
| 8 | 277-10 | ts | src/app/api/me/audit-log/export/route.ts / audit_log / GET / 1 | empty |
| 9 | 277-10 | ts | src/lib/gdpr-export.ts / `<dynamic:spec.table>` / fetchRowsForSpec / 1 | empty |
| 10 | 277-10 | ts | src/lib/gdpr-export.ts / `<dynamic:spec.table>` / fetchRowsForSpec / 2 | empty |
| 11 | 277-10 | ts | src/lib/gdpr-export.ts / `<dynamic:spec.source_table>` / fetchRowsForSpec / 1 | empty |
| 12 | 277-10 | ts | src/lib/gdpr-export.ts / `<dynamic:spec.parent_table>` / fetchRowsForSpec / 1 | empty |
| 13 | 277-11 | ts | src/app/api/admin/match/allocators/route.ts / profiles / GET / 1 | empty |
| 14 | 277-11 | ts | src/app/api/admin/match/allocators/route.ts / match_batches / GET / 1 | empty |
| 15 | 277-11 | ts | src/app/api/admin/match/allocators/route.ts / allocator_preferences / GET / 1 | empty |
| 16 | 277-11 | ts | src/app/api/admin/match/allocators/route.ts / match_decisions / GET / 1 | empty |
| 17 | 277-11 | ts | src/app/(dashboard)/admin/page.tsx / strategies / AdminPage / 1 | empty |
| 18 | 277-11 | ts | src/app/(dashboard)/admin/page.tsx / profiles / AdminPage / 1 | empty |
| 19 | 277-11 | ts | src/app/(dashboard)/admin/page.tsx / profiles / AdminPage / 2 | empty |
| 20 | 277-11 | ts | src/app/api/admin/partner-import/route.ts / strategies / POST / 1 | empty |
| 21 | 277-12 | ts | src/app/(dashboard)/strategies/page.tsx / contact_requests / StrategiesPage / 1 | empty |
| 22 | 277-12 | ts | src/lib/discovery/shared-account-partners.ts / strategy_keys / getSharedAccountPartners / 1 | empty |
| 23 | 277-15 | ts | src/lib/queries.ts / strategies / getStrategiesByCategory / 1 | empty |
| 24 | 277-15 | ts | src/lib/queries.ts / strategies / getPopulatedCategorySlugs / 1 | empty |
| 25 | 277-15 | ts | src/lib/queries.ts / allocation_events / getAllocationEvents / 1 | empty |
| 26 | 277-05 | py | analytics-service/routers/match.py / strategies / _load_candidate_universe / 1 | empty |
| 27 | 277-05 | py | analytics-service/services/match_eval.py / match_decisions / compute_hit_rate_metrics / 1 | empty |
| 28 | 277-06 | py | analytics-service/services/job_worker.py / portfolio_strategies / _load_portfolio_ids / 1 | empty |
| 29 | 277-06 | py | analytics-service/services/job_worker.py / portfolio_alerts / _load_existing_alerts / 1 | empty |
| 30 | 277-06 | py | analytics-service/services/job_worker.py / portfolio_alerts / _count_alerts / 1 | empty |
| 31 | 277-06 | py | analytics-service/services/job_worker.py / trades / _load_db_fills / 1 | empty |
| 32 | 277-06 | py | analytics-service/services/equity_reconstruction.py / token_price_history / _sel / 1 | empty |
| 33 | 277-07 | py | analytics-service/routers/cron.py / api_keys / cron_sync / 1 | empty |
| 34 | 277-07 | py | analytics-service/routers/cron.py / portfolio_strategies / cron_sync / 1 | empty |
| 35 | 277-07 | py | analytics-service/services/position_reconstruction.py / trades / _fetch_fills / 1 | empty |
| 36 | 277-07 | py | analytics-service/services/position_reconstruction.py / position_snapshots / _fetch_snapshots / 1 | empty |
| 37 | 277-07 | py | analytics-service/routers/portfolio.py / weight_snapshots / _generate_rebalance_drift_alert / 1 | empty |
| 38 | 277-07 | py | analytics-service/services/okx_archive_fills_chain.py / compute_jobs / _read_recent_jobs / 1 | empty |

## Every suite

Local environment: macOS, heavily loaded, `node_modules` symlinked from a sibling worktree (no install), pinned Python venv for this phase, `--maxWorkers=4` on vitest as instructed. The local-stack lane was NOT booted (see below), so no lane result is claimed.

- **(a) Full vitest with coverage**, `env -u NEXT_PUBLIC_SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY npx vitest run --coverage --test-timeout=20000 --maxWorkers=4`.
  - Run 1: `Test Files  2 failed | 1318 passed | 20 skipped (1340)`, `Tests  3 failed | 28946 passed | 313 skipped (29262)`, `Duration 850.75s`. Vitest does not print a coverage report when a test fails, so no coverage reading came from run 1.
  - Run 2, the same command plus `--coverage.reportOnFailure=true` so the report and the threshold check run despite the failures: `Test Files  1 failed | 1319 passed | 20 skipped (1340)`, `Tests  2 failed | 28947 passed | 313 skipped (29262)`, `Duration 1395.89s`. No line contains `does not meet`. Coverage against `vitest.config.ts` thresholds: **lines 94.06% (82), statements 92.55% (80), functions 91.32% (74), branches 88.92% (72)**. Line coverage of `src/lib/read-all-pages.ts` 100% (statements 100, functions 100, branches 100) and `src/test/helpers/postgrest-pages.ts` 100% (branches 96.87).
  - Skipped tests: 313 in 20 files, in both runs. A dotenv file un-skipping live-DB tests would show as a changed skip count; it did not move between runs, and the two variables were unset on the command line.
  - Failure classification (every local failure):
    - `src/lib/factsheet/compute.conventions.test.ts`, 2 snapshot mismatches (`fixture B: a series with zero-return days`, `fixture C: a series with interior calendar gaps`): failed in run 1, run 2 and alone. **Pre-existing, not Phase 277.** `git diff --name-only 4001a44b2..HEAD -- src/lib/factsheet src/lib/figure-conventions.ts src/lib/return-stats.ts` lists nothing: neither the test, `compute.ts` (imports `figure-conventions` and `return-stats` only) nor their imports changed in this phase. It is the known local-only failure the orchestrator named.
    - `src/__tests__/contracts/ci-apt-bounded.contract.test.ts` `R4: scripts/ci-apt.sh --self-test exits 0`: failed in run 1 (6.3 s), PASSED in run 2 and when re-run together with the file above. **Load or environment (macOS), not real.** It imports nothing this phase changed (`git diff` over `scripts/ci-apt.sh`, the test and `.github/workflows` is empty).
    - No failure touches Phase 277 code.
- **(b)** `npx tsc --noEmit`: exit 0, no output. `npm run lint`: exit 0 (including `check-planning-hygiene` rules 1, 6 and 7 OK; re-run after this SUMMARY was committed, see Self-Check).
- **(c)** Strict mypy, verbatim from `analytics-service/`: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` gives `Success: no issues found in 151 source files` (run through the pinned venv: `python -m mypy ...`).
- **(d)** pytest from `analytics-service/` only, the `python` job's arguments through the pinned venv (`python -m pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80`, plus `-p no:cacheprovider`, not run with `CI=true`): `18682 passed, 104 skipped, 2 xfailed, 959 warnings in 331.03s`, `TOTAL 36516 1710 95%`, `Required test coverage of 80% reached. Total coverage: 95.32%`. A second run with `-rs` and no coverage gave the same totals (`18682 passed, 104 skipped, 2 xfailed`) and the skip list.
  - **Lane state: NOT up.** Docker's daemon answered, but no Supabase container or image existed on the machine, the installed Supabase CLI is 2.84.2 against the CI pin 2.98.2, and the disk had 13 GiB free (94% used). Booting the lane would have pulled the whole stack image set onto a tight disk with a skewed CLI, so it was skipped, and `npm run test:local-stack` was therefore not run either. Docker was not used, so nothing was started and nothing needs stopping (`docker ps` printed no container before the run and none at the end). CI's `python` and `frontend-local-stack` jobs carry the lane result.
  - The 104 skipped tests by module (all lane or shared-TEST dependent except where noted): `test_compute_jobs_fencing.py` 28 (25 "test Supabase project not configured", 3 flaky-timeout TODO skips), `test_sync_trades_enqueue_failure_bridge_live.py` 10, `test_compute_similarity_sql.py` 10, `test_csv_daily_returns_dualaxis_live.py` 7, `test_persist_csv_daily_returns_live.py` 6, `test_drain_semantics.py` 6, `test_transition_rpc.py` 5, `test_trigger_rls_audit.py` 4, `test_mt5_xlease_live.py` 4, `test_compute_job_metadata_merge_live.py` 4, `test_flow_price_store_live.py` 3, `test_csv_daily_returns_perkey_rls_live.py` 3, `test_sync_trades_preserves_fills.py` 2, `test_sfox_client_live.py` 2, `test_resend_correlation_rls.py` 2, `test_nav_marks_writer_live.py` 2, and one each in `test_upsert_strategy_analytics_series_batch_privilege.py`, `test_sfox_ground_truth_live.py` (founder-gated key), `test_mt5_validate.py` (empty parameter set), `test_migration_108_idempotent.py`, `test_job_worker.py`, `test_computed_at_now_literal_live.py`.
- **(e) Censuses.**
  - `npx vitest list --config vitest.local-stack.config.ts` lists `src/__tests__/cleanup-ack-tokens-delete-count.test.ts` (three tests, the lane spec 277-08 added). It was listed, not run, since the lane was not up.
  - Named within (a) and also run alone: `tests/lib/scripts/no-server-only-leak.test.ts` 5 passed; `src/__tests__/critical-regressions.test.ts` 192 passed; `src/__tests__/local-stack-lane-wiring.test.ts` 74 passed; `src/lib/sec-005-api-keys-projection.test.ts` 7; `src/lib/anon-strategies-projection.test.ts` 41; `src/__tests__/phase-149-my-strategies-parity.test.ts` 15; `src/__tests__/api-key-id-owner-read-pin.test.ts` 6; `src/lib/queries.percentile-columns.test.ts` 5; `src/__tests__/computed-at-reader-census.test.ts` 17; `src/__tests__/public-truth-census.test.tsx` 33; `src/__tests__/no-store-coverage.test.ts` 2. All passed.
  - `npx knip` (non-blocking in CI; it exited 1 here): 394 report lines. Lines naming files this phase created: unused file `scripts/unbounded-select-census/run.ts` (the manual runner); unused exports `BOUND`, `WRAPPERS`, `PAGINATORS`, `PAGE_FACTORY_PROPS`, `SCAN_ROOT`, `BOUND_CLASSES` (`scripts/unbounded-select-census/policy.ts`), types `SiteKind` and `Residual` (`scan.ts`), `READ_ALL_PAGE_SIZE`, `READ_ALL_MAX_PAGES`, type `PageKey` (`src/lib/read-all-pages.ts`), `PostgrestFilter` and `PostgrestResponse` (`src/test/helpers/postgrest-pages.ts`). `knip.json` was not edited, per RESEARCH.

## Deviations from Plan

**1. [Plan expectation not met, recorded] A4c does not turn the live test RED.** The plan expected the live RED to name pk-bounded reads. The live tree has zero chains accepted only by a primary-key `.eq("id", ...)` (measured: acceptance routes are syntax 108, paginated_select 19, head 1, pk 0). With the acceptance disabled the live test stays GREEN and only the fixture needle `test_A4_each_syntax_bound_is_accepted[.eq('id', x)]` goes RED. The arm can fail, but not on a real site; a future pk-only chain would be caught by the live gate.

**2. [Process] Plan names mapped to the as-built code.** The plan's `judge`, `parse_rows`, `check_vacuity` and the census names match the as-built module; the `kind` argument of `parse_rows` and the `pending` argument of `judge` were removed with the mechanism.

**3. [Process] A1 and A2 move `ENTRY_COUNT` in the same edit** to isolate the arm (the 277-02 and 277-13 precedent); A8b covers the count alone.

**4. [Process] TDD ordering.** Task 1 deletes a mechanism and rewrites fixtures in one commit, so there is no test-first commit. The can-fail evidence is S1-py (GREEN before, RED after, identical setup, plus a control showing the pre-fix site is a real finding) and the A3b RED fixtures.

**5. [Process] The second vitest run adds `--coverage.reportOnFailure=true`.** Verbatim, the command prints no coverage when any test fails, and two local-only failures exist; the flag is the only difference and it also evaluates the thresholds. The pytest run adds `-p no:cacheprovider` (no cache directory written) and runs without `CI=true` because the lane was not up (a missing database hard-fails under `CI=true`).

**6. [Process] The Task 2 gate for "each live count line beside 277-02's and 277-04's SUMMARY counts"** is met with the readings above: Python 61 - 12 = 49 UNBOUNDED (277-02), TS 84 findings and the residual line (277-04, 277-13).

**7. [Process] Commit trailers: none, per the project rule** (no Co-Authored-By, no Claude-Session, no CI skip tokens in any message). STATE.md and ROADMAP.md untouched. TODOS.md, CHANGELOG and VERSION untouched (ship work: delete the `TODOS.md` "CLASS - unbounded `.select()`" entry, write the CHANGELOG entry and bump VERSION).

**8. [Plan criterion not met, recorded] The full vitest command did not exit 0.** The task-output `exit=` line (the real exit code of the vitest command, not the trailing echo) is `exit=1` for both runs. Run 1: 3 failed tests in 2 files; run 2: 2 failed tests in 1 file. All failures are the local-only, pre-Phase-277 ones classified above (`compute.conventions` snapshots; `ci-apt-bounded` R4 under load). No failure is in Phase 277 code. CI's `frontend-test` shards and `frontend-coverage` carry the verdict on a clean machine.

**9. [Plan criterion not met, recorded] The local-stack lane was not booted although Docker's daemon answered.** The plan conditions the lane on Docker and the Supabase CLI being available, and both were present. It was skipped on purpose: no Supabase image was on the machine, the CLI is 2.84.2 against the CI pin 2.98.2, and the disk was at 94% (13 GiB free). So `npm run test:local-stack` was listed but not run, and pytest ran with 104 lane-dependent skips instead of `CI=true` against a lane. No lane result is claimed.

**10. [Process] A4c is a fixture-only proof** (deviation 1): the headline count of arms RED on the live tree is 14, not 15.

**Total deviations:** 0 auto-fixed code defects, 3 plan expectations or criteria not met (A4c live RED, full-vitest exit code, lane), 7 process notes. **Impact:** must-have truth 4 holds for 14 arms on the real tree and for A4c at its fixture; the closing-evidence criterion "every command exits 0" holds for tsc, lint, mypy and pytest and not for the full local vitest (pre-existing local failures only).

## Open items

- Ship work left by repo rule: `TODOS.md` entry deletion, CHANGELOG, VERSION.
- (Deviation 9, repeated.) The local-stack lane was not run here (no images, CLI version skew, tight disk): CI's `python` and `frontend-local-stack` jobs carry 277-08's lane spec and the 104 skipped pytest tests.
- `src/lib/factsheet/compute.conventions.test.ts` has two snapshot mismatches on this macOS machine that predate Phase 277 (same file red when run alone, no phase change under its imports). Not fixed here.
- The TS `UNACCOUNTED` message still omits `limitRows` (277-13's open item, unchanged).

## Known Stubs

None.

## Threat Flags

None. T-277-29 is mitigated by the 38-row table (0 ledger hits) and the ledger history naming only 277-02, 277-04, 277-13 and 277-14; the `ledger-py.txt` edit is header-only. T-277-31 by the verbatim commands, the unset live-DB variables, the named lane state and the named skips. T-277-32 by S1-py and A3b/A11. T-277-33 by the verbatim arm record, the byte backups restored by `cp` with empty `cmp`, and the clean `git status` after the last arm.

## Self-Check: PASSED

Run after the code commit and again after the SUMMARY commit:

- FOUND: `analytics-service/tests/test_unbounded_select_census.py`, `scripts/unbounded-select-census/ledger-py.txt`, this SUMMARY.
- FOUND commit `e47dee3cf` (ancestor of HEAD, checked with the merge-base ancestor test); the commit count since `a0576db02` was 1 when `commits:` was written (the code commit; the SUMMARY commit follows it).
- `test ! -e scripts/unbounded-select-census/pending` succeeds; `git status --short` is empty; STATE.md and ROADMAP.md untouched.
- `npx tsx scripts/check-planning-hygiene.ts`: OK over 13372 tracked files (rules 1, 6, 7).
- No Python lint step covers `tests/` in CI's `python` job (a search for ruff, flake8, black and pylint in `ci.yml` found none), so the only gate on the changed module is its own pytest run.
