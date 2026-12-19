---
phase: 273-syncfaults-a-lost-seed-hold-mark-or-a-moved-mt5-terminal-nev
plan: 02
subsystem: analytics-service
tags: [seed-hold, sync_trades, compute_jobs, postgrest, paginated_select, strict-xfail, proof-01]

requires:
  - phase: 273-syncfaults plan 01
    provides: public.clear_compute_job_seed_hold(uuid, uuid, bigint) RETURNS integer and its generated snapshot
  - phase: 257-seedhold
    provides: set_compute_job_seed_hold and the seed_hold_ms mark on compute_jobs.metadata
provides:
  - load_strategy_seed_hold takes the minimum mark over every sync_trades row of the strategy, any status
  - the run that records its provisional bound calls clear_compute_job_seed_hold once, best-effort
  - 96 passed, 7 xfailed arms for the hand-off, the clear and case (iii), a clear parity pin, a real-postgrest query pin, and one live-lane arm
affects: [ship step (TODOS.md entry, CHANGELOG)]

actuals:
  tokens: 13300  # chars/4 over the +/- lines of the analytics-service diff (53341 chars), the same scale as the plan's estimate
  tasks: 3
  commits: 4
plan_head_before: c0bfea62f07f747741711460b745d5ad10118a24
plan_head_after: 1b3b37e510bb16122a9272ae5db2cf918812f0e2

tech-stack:
  added: []
  patterns:
    - "reader = server-side key filter (not.is.null on metadata->seed_hold_ms) drained through paginated_select ordered by id"
    - "strict xfail (raises=AssertionError) classified by running every arm UNMARKED first"

key-files:
  created: []
  modified:
    - analytics-service/services/trade_resume.py
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_seedhold_bound.py
    - analytics-service/tests/test_compute_job_metadata_merge_live.py

key-decisions:
  - "No worker-side reach clamp: the provisional bound's value IS the seed, so the clear floor is max(0, that value)."
  - "The reader drains every page through paginated_select (id order) instead of a bare execute: the unbounded-select census (Phase 277) refuses an unbounded compute_jobs read, and a cut-off row would be a skipped span."
  - "The clear is best-effort: a raise (blip or the function's own 55P03 lock timeout) is logged at ERROR with the strategy and exception class only, the run finishes, the next run over-fetches once more."

requirements-completed: [TODO-02]

duration: ~2h
completed: 2026-12-10
status: complete
---

# Phase 273 Plan 02: every-status seed-hold reader and the clear Summary

The seed-hold reader now takes the earliest mark on any `sync_trades` row of the strategy, whatever its status, and the run that records its provisional bound clears what it read through `clear_compute_job_seed_hold`; TODO-02 shapes (i) and (ii) are closed, shown RED on unmodified code first, and case (iii) is carried by seven strict expected-failure arms naming `[273-SEEDHOLD-TRIPLE-FAULT]`.

## What was built

- **`services/trade_resume.py`, `load_strategy_seed_hold`** (body and docstring only): `select id, metadata where strategy_id, kind = sync_trades, metadata->seed_hold_ms not.is.null`, no status filter, drained by `paginated_select(order_by id)`. Returns `(min(marks), None, False)`, the existing malformed shape when ANY row's value is invalid, and the unchanged read-error tail. A dated `INTENT CHANGE 2026-12-10` note quotes both founder rulings verbatim. The `SEED_HOLD_KEY` comment now names the clear RPC and its parity pin by function.
- **`services/job_worker.py`**: `CLEAR_SEED_HOLD_RPC`, `_hold_seen` (declared, assigned after `_hold_terms`), and an `elif _hold_seen:` arm after the orphan branch holding the best-effort clear (`p_job_id`, `p_claim_token`, `p_recorded_ms = max(0, _provisional_unread_ms)`), ERROR on a raise naming the strategy and exception class only, INFO on a positive count. Nothing else in the worker moved.
- **`tests/test_seedhold_bound.py`**: harness (clear RPC fake, `not_` filter, `range`, multi-key `order`), the two set-C arms unmarked, `TestSeedHoldDurableHandOff` (failed_final x8, failed_retry-row x2), `TestSeedHoldTripleFault` (8 arms, 7 strict-marked), `TestSeedHoldClear` (convergence x2, moving clock x2, orphan, floor and identity, failed clear x2, malformed, negative Deribit, parity pair, query pin), docstring and NEUTER block re-pointed.
- **`tests/test_compute_job_metadata_merge_live.py`**: `test_the_seed_hold_reader_and_clear_answer_on_postgrest`.

## PROOF-01 (V-2) evidence, verbatim

### RED on unmodified code (`red-at-head.txt`, the arms run before any production edit)

`-k "set-C or TestSeedHoldDurableHandOff or TestSeedHoldClear"` on the unmodified reader: `11 failed, 1 passed, 70 deselected`.

```
E  AssertionError: SEEDHOLD-WALK-START: okx set C: run 2 walked from since_ms=1781913600000 (walk start 1781910000000), after run 1's walk start 1778108400000
E  AssertionError: SEEDHOLD-WALK-START: bybit set C: run 2 walked from since_ms=1781913600000 (walk start 1781910000000), after run 1's walk start 1778108400000
E  AssertionError: SEEDHOLD-WALK-START: binance set failed_final: run 2 walked from since_ms=1781913600000 (walk start 1781910000000), after run 1's walk start 1778108400000
E  AssertionError: SEEDHOLD-WALK-START: okx set failed_final: ... (walk start 1781910000000), after run 1's walk start 1778108400000
E  AssertionError: SEEDHOLD-WALK-START: okx first failed_final: run 2 walked from since_ms=1783987200000 (walk start 1783983600000), after run 1's walk start 1776081600000
E  AssertionError: SEEDHOLD-WALK-START: bybit set failed_final: ... after run 1's walk start 1778108400000
E  AssertionError: SEEDHOLD-WALK-START: bybit first failed_final: run 2 walked from since_ms=1783987200000 (walk start 1783983600000), after run 1's walk start 1752580800000
E  AssertionError: SEEDHOLD-WALK-START: deribit set failed_final: ... after run 1's walk start 1778108400000
E  AssertionError: SEEDHOLD-WALK-START: deribit first failed_final: run 2 walked from since_ms=1783987200000 (walk start 1783983600000), after run 1's walk start 0
E  AssertionError: SEEDHOLD-CLEAR: okx clear: the run that recorded its bound must make exactly one clear call, made 0
E  AssertionError: SEEDHOLD-CLEAR: bybit clear: the run that recorded its bound must make exactly one clear call, made 0
```

**Classification of every `failed_final` arm at HEAD.** RED first: binance-set, okx-set, okx-first, bybit-set, bybit-first, deribit-set, deribit-first (7). GREEN at HEAD, kept as a regression pin: **binance-first** (the Phase 250 Binance reach anchor already walks from the anchor). The plan expected okx and bybit RED and binance/deribit "classified by measurement"; measured, only binance-first is GREEN.

### Case (iii) triple-fault arms, run UNMARKED after the fix (`triple-unmarked.txt`)

`7 failed, 3 passed` on `-k "TestSeedHoldTripleFault or failed_retry_row"` (the 3 passes are binance-first and the two failed_retry-row arms). Every failure is a `SEEDHOLD-WALK-START` verdict with its premise lines passing (run 1 lost both bound writes and its mark, `bounds.rows == {}`):

```
binance-set   RED   run 2 walked from since_ms=1781913600000, after run 1's walk start 1778108400000
okx-set       RED   same
okx-first     RED   run 2 walked from since_ms=1783987200000 (walk start 1783983600000), after run 1's walk start 1776081600000
bybit-set     RED   same as okx-set
bybit-first   RED   ... after run 1's walk start 1752580800000
deribit-set   RED   same as okx-set
deribit-first RED   ... after run 1's walk start 0
binance-first GREEN regression pin (mechanism: the Phase 250 Binance reach anchor floors the first-sync seed, no seed-hold needed)
```

Seven arms carry `marks=RESIDUAL_TRIPLE_FAULT` (strict, `raises=AssertionError`); binance-first carries none. RESEARCH had measured only okx and bybit RED; binance and deribit set/first are RED too.

### Neuters (production files backed up with `cp`, restored with `cp`, `cmp` exit 0 every time; driver `neuter_driver.py`, command `python -m pytest tests/test_seedhold_bound.py -q -p no:cacheprovider --tb=line -rf`, N7 with `-k test_clear_parity_with_the_generated_snapshot`)

| id | file and edit | first RED line | summary line | cmp |
|---|---|---|---|---|
| N1 | `trade_resume.py`: `.not_.is_("metadata->seed_hold_ms", "null")` becomes `.eq("status", "done")` AND `for row in paginated_select(builder, order_by=(("id", False),)):` becomes `for row in rows(builder.order("claimed_at", desc=True).limit(1).execute()):` (the pre-fix reader exactly) | `SEEDHOLD-WALK-START: okx set C: run 2 walked from since_ms=1781913600000 (walk start 1781910000000), after run 1's walk start 1778108400000`; the query pin: `SEEDHOLD-QUERY: the key filter is missing from [('select', 'id,metadata'), ('strategy_id', 'eq.strat-232-cursor'), ('kind', 'eq.sync_trades'), ('status', 'eq.done'), ('order', 'claimed_at.desc'), ('limit', '1')]` | 14 failed, 82 passed, 7 xfailed (set-C x2, failed_final x7, failed_retry-row x2, failed-clear x2, query pin) | [0, 0] |
| N6 | `trade_resume.py`: the `.not_.is_(...)` line deleted (Python-side key check kept) | `SEEDHOLD-QUERY: the key filter is missing from [('select', 'id,metadata'), ('strategy_id', 'eq.strat-232-cursor'), ('kind', 'eq.sync_trades'), ('order', 'id.asc'), ('offset', '0'), ('limit', '1000')]` | 1 failed, 95 passed, 7 xfailed: ONLY the query pin | [0] |
| N7 | `supabase/schema/functions/clear_compute_job_seed_hold.sql`: every `p_recorded_ms` becomes `p_recorded_mx` (edited on disk, never committed) | `SEEDHOLD-MECHANISM: ['p_recorded_ms'] are not in clear_compute_job_seed_hold.sql: the Python and SQL names have diverged` | 1 failed, 102 deselected | [0] |
| N2 | `trade_resume.py`: key filter gains `.in_("status", ["done", "failed_final"])` AND the `paginated_select` line becomes the newest-row read (the ruling's literal first wording) | `SEEDHOLD-WALK-START: okx failed_retry row: run 2 walked from since_ms=1781913600000 (walk start 1781910000000), after run 1's walk start 1778108400000` | 3 failed, 93 passed, 7 xfailed: failed_retry-row x2 and the query pin (see deviation 3) | [0, 0] |
| N3 | `job_worker.py`: `elif _hold_seen:` becomes `elif False:` | `SEEDHOLD-CLEAR: okx clear: the run that recorded its bound must make exactly one clear call, made 0` | 9 failed (convergence x2, moving clock x2, floor and identity, failed-clear x2, malformed, negative Deribit) | [0] |
| N4 | `job_worker.py`: `"p_recorded_ms": max(0, _provisional_unread_ms),` becomes `"p_recorded_ms": 0,` | `SEEDHOLD-CLEAR: okx clear: the clear floor must be the provisional bound's value` | 4 failed (convergence x2, floor and identity, malformed) | [0] |
| N5 | `job_worker.py`: `max(0, _provisional_unread_ms)` becomes `_provisional_unread_ms` | `SEEDHOLD-CLEAR: a negative seed must send floor 0: [{'p_job_id': 'job-neg', 'p_claim_token': 'tok-neg', 'p_recorded_ms': -1}]` | 1 failed: the negative-Deribit arm | [0] |
| H2 | `job_worker.py`: `if _hold_terms and min(_hold_terms) < fills_since_ms:` becomes `if False:` | `SEEDHOLD-WALK-START: binance set persistent: run 2 walked from since_ms=1781913600000 (walk start 1781910000000), after run 1's walk start 1778108400000` | 51 failed (7 Matrix persistent arms: binance-set, okx-set, okx-first, bybit-set, bybit-first, deribit-set, deribit-first, plus hand-off, retry, failed_final, clear and mechanism arms) | [0] |
| H6 alone | `job_worker.py`: `if isinstance(_own_meta, dict) and SEED_HOLD_KEY in _own_meta:` becomes `if False:` | none | **96 passed, 7 xfailed: GREEN** (the every-status reader also returns the claimed row's own mark, so the own-row term is redundant) | [0] |
| H6 + N1 | both edits | `SEEDHOLD-WALK-START: okx set C: ...` | 18 failed: N1's 14 plus the four Retry arms (okx/bybit x rpc-up/rpc-down) | [0, 0, 0] |
| live N1 | `trade_resume.py` as N1, run against the real PostgREST on the local-stack lane | `AssertionError: (1778112000000, None, False)` | live arm 1 failed | `cmp` 0 |

H3 no longer exists (N1 replaces it). After the last restore the module was rerun GREEN: `96 passed, 7 xfailed` (`green-after-neuters.txt`), and `git status --short` was empty.

### Counts

- Task 1 gate (module plus the three siblings): `274 passed` with no xfailed (`green-t1.txt`). Task 2: `288 passed, 7 xfailed`. After the reader moved to `paginated_select`, module + siblings + `test_unbounded_select_census.py`: `370 passed, 7 xfailed`; `xfailed` equals `grep -c 'marks=RESIDUAL_TRIPLE_FAULT'` (7), no xpassed.
- mypy 2.4.0, CI's invocation: `Success: no issues found in 151 source files`.
- Full analytics suite, serial, from `analytics-service/` (`full-suite2.txt`, on the final code): `18 failed, 19017 passed, 106 skipped, 7 xfailed in 582.25s`. The 18 failures are the known local-only quantstats-pin set: `tests/test_metrics.py` (17) and `tests/test_qstats_gate.py` (1), unrelated to this plan and not fixed. The first full run (`full-suite.txt`, before the reader moved to `paginated_select`) had 19 failures: the same 18 plus `test_unbounded_select_census.py::test_the_live_tree_is_fully_accounted`, which is deviation 1.
- Live arm, first execution: local-stack lane booted with `scripts/local-stack/run.sh up` (the lane replays plan 01's migration, `clear_compute_job_seed_hold installed (catalogue verified: ... pinned lock_timeout ...)`). `test_compute_job_metadata_merge_live.py` + `test_live_db_reach_roster.py`: `36 passed`, 0 skipped, run twice (before and after the reader moved to `paginated_select`; the second run is the one that proves real PostgREST accepts `order=id.asc&offset=0&limit=1000&metadata->seed_hold_ms=not.is.null`). The live arm was shown RED under the pre-fix reader (live N1 above). `scripts/local-stack/run.sh down` exited 0 both times; `docker ps -a` and `docker volume ls` print nothing, `.stack-env` is gone. Locally without the lane the arm skips (`36 passed, 5 skipped` offline).

## Planner decisions, restated as decisions

1. No worker-side reach clamp (RESEARCH Pitfall 2 not adopted). The provisional bound's value is the seed, at or below every mark read, so the clear floor is `max(0, <that value>)`; RESEARCH arm (g) and neuter N4-the-clamp are dropped.
2. The server-side filter is `.not_.is_("metadata->seed_hold_ms", "null")`; the `->` form keeps a JSON-null mark visible, so it reads as malformed. Pinned on a real postgrest client over a mock transport and once more on the lane's PostgREST.
3. The claimed row's own-mark read stays (redundant but harmless); H6 is re-pointed and paired with N1.
4. The clear runs only on a run that read a mark. A run with seed `None` reads no marks, so a live mark waits for the next run that has a seed.
5. Retention is bounded by the reapers, as in 257: 30 days for `done` rows, 90 for failed rows.

## Deviations from Plan

1. **[Rule 3 - blocking] The unbounded-select census (`tests/test_unbounded_select_census.py::test_the_live_tree_is_fully_accounted`) refused the reader.** The plan's reader ends in a bare `.execute()` on `compute_jobs`, a time-driven table; the first full-suite run failed with `UNACCOUNTED analytics-service/services/trade_resume.py:239 table=compute_jobs function=load_strategy_seed_hold#1 verdict=UNBOUNDED`. The census forbids a ledger row for a growth-table read and names `paginated_select` as the remedy. A `.limit(N)` would risk cutting the earliest mark, which is a skipped span. Fix (commit `1b3b37e51`): the reader drains every page through `paginated_select(builder, order_by=(("id", False),))` (same `services.db` import, so the module stays a leaf). The fake gained `range` and multi-key `order`; the query pin now expects `order=id.asc`, `offset=0` and no `status=` instead of "no order and no limit"; N1 and N2 became the two-edit pre-fix reader; the NEUTER docstring says so. All neuters were re-run on the final code (the table above is that run).
2. **[Plan scope, minor] Two production comments were edited in the docstring commit** (`trade_resume.py` and `job_worker.py`), only to stop naming the closed `[257-SEEDHOLD-DOUBLE-FAULT]` id (the plan's own closing note says no pointer to it should survive outside `.planning` and the CHANGELOG).
3. **N2 reddens the query pin too.** The plan said N2 reddens "ONLY the failed_retry-row arms". The mock-transport pin forbids a `status=` parameter, so it goes RED under N2 as well: `SEEDHOLD-QUERY: the reader must not filter by status (every status is read): [... ('status', 'in.(done,failed_final)'), ('order', 'claimed_at.desc'), ('limit', '1')]`. No set-C, `failed_final` or clear arm is RED under N2, which is the load-bearing evidence for "Every status".
4. **N3 to N5 redden more arms than the plan listed** (N4: four arms, not only the floor arm; N3: nine). More bites, nothing weaker.
5. **Case (iii) classification differs from RESEARCH's prediction**: binance and deribit set/first are RED too (7 of 8), binance-first is the one GREEN regression pin.
6. **The plan's first `failed_final` expectation** ("the okx and bybit arms RED, binance and deribit classified by this run") resolved as stated in the RED section.
7. **No `done` `compute_analytics_from_csv` row in the live arm**: `_seed_job`'s row is of that kind and is flipped to `done` carrying a mark, as the plan's step 1 wants; the arm asserts the other kind's key survives the clear.

Otherwise none. No auth gates. No Rule 4 stop.

## Known limits (unmeasured / not proved)

- Postgrest 2.28.3 was the planning reading; the shared venv has 2.31.0 and CI pins 2.33.0. The query pin and the live arm ran on 2.31.0 only. The committed pin will run on 2.33.0 in CI's `python` job.
- The full suite ran serially in one process; `xdist` is not installed locally.
- The behaviour under a real 55P03 lock timeout is modelled (an `APIError` with code 55P03 from the fake), not provoked on a live database.
- The clear RPC on PROD's image (`17.6.1.104`) is unmeasured; the lane runs `17.6.1.113`.

## Known Stubs

None.

## Threat Flags

None beyond the plan's `<threat_model>`: the reader adds no endpoint, the clear's call is the one RPC plan 01 shipped. T-273-09 to T-273-13 each have a named arm and neuter above; T-273-14 is accepted and carried by the seven strict arms.

## Ship hand-over (owned by the ship step, not this plan)

The plan's executor did not touch `TODOS.md`, `CHANGELOG.md`, `VERSION` or `package.json`. The marker reason that used to name `[257-SEEDHOLD-DOUBLE-FAULT]` in `test_seedhold_bound.py` is already gone, and the two production comments that named it are reworded.

In the ship PR, the ship step:
1. Deletes the `[257-SEEDHOLD-DOUBLE-FAULT]` entry from `TODOS.md`. Closed by this plan.
2. Deletes the `[230-MT5-REGISTRY-CROSS-PROCESS-STALE]` entry from `TODOS.md`. Closed by plan 03.
3. Adds this entry to `TODOS.md`, in the section where the deleted `[257-SEEDHOLD-DOUBLE-FAULT]` entry stood:

   - [ ] **`[273-SEEDHOLD-TRIPLE-FAULT]`** (logged 2026-12-10, Phase 273 SYNCFAULTS; MEDIUM, data-integrity; owner: founder decision). This is one sync run in which the provisional `set_strategy_fills_reread_bound` write, the `set_compute_job_seed_hold` mark write AND the epilogue bound write all fail, with no earlier live mark, on a set column with no stored fill or on a first sync. That run leaves no record of its seed, so a daily row that `cron_sync` or `POST /fetch-trades` stores later moves the next run's seed past the span it never read. Research measured that the job's own failure record cannot close it: a retry re-claims the same row, the claim clears `last_error` and `error_kind`, and ending FAILED also flips the strategy to `failed`. Both existing ERROR lines log it every time. It is pinned by the strict `RESIDUAL_TRIPLE_FAULT` arms in `analytics-service/tests/test_seedhold_bound.py` (seven of the eight arms: binance first sync is a GREEN regression pin). Trigger: both RPCs failing for a whole run with no earlier mark.

4. Names both deleted ids and the new id in the CHANGELOG entry for the release.

Ship verification (run on the ship branch before the push; a failure blocks the push):
- `grep -a -c "273-SEEDHOLD-TRIPLE-FAULT" TODOS.md` is at least 1 [HEAD=0 EXPECT>=1]
- `grep -a -c "257-SEEDHOLD-DOUBLE-FAULT" TODOS.md` is 0 [HEAD=1 EXPECT==0]
- `grep -a -c "230-MT5-REGISTRY-CROSS-PROCESS-STALE" TODOS.md` is 0 [HEAD=1 EXPECT==0]
- `BASE=$(git merge-base HEAD origin/main)` exits 0 with a non-empty value, `git diff "$BASE"..HEAD -- CHANGELOG.md > "${SCRATCH:?}/273/ship-changelog.diff"` exits 0, and each of `grep -a -c "257-SEEDHOLD-DOUBLE-FAULT"`, `grep -a -c "230-MT5-REGISTRY-CROSS-PROCESS-STALE"` and `grep -a -c "273-SEEDHOLD-TRIPLE-FAULT"` on that diff prints at least 1 [HEAD=0 EXPECT>=1 each]

Also for the ship step: the migration timestamp `20261210120000` appears nowhere under `analytics-service/` (`grep -a -r -l` prints nothing), so a timestamp re-pick touches nothing here.

## Commits

- `a3043aa61` fix(273-02): a seed-hold mark on any sync_trades row holds the next seed until a run that records its bound clears it
- `104d368c4` test(273-02): failed_retry and triple-fault arms, clear arms, parity and query pins
- `23d9964bf` docs(273-02): NEUTER block re-pointed for the every-status reader and the clear
- `1b3b37e51` fix(273-02): the seed-hold reader drains every page, the unbounded-select census stays green
- (this SUMMARY: a fifth, docs commit)

## Self-Check: PASSED

All four task commits (`a3043aa61`, `104d368c4`, `23d9964bf`, `1b3b37e51`) are ancestors of HEAD. Modified files exist (`trade_resume.py`, `job_worker.py`, `test_seedhold_bound.py`, `test_compute_job_metadata_merge_live.py`). Acceptance greps on the final code: `marks=RESIDUAL_DOUBLE_FAULT` 0, non-comment `.eq("status", "done")` in `trade_resume.py` 0, `not_.is_("metadata->seed_hold_ms", "null")` 1, `CLEAR_SEED_HOLD_RPC` in `job_worker.py` 3, `_hold_seen` 3, `257-SEEDHOLD-DOUBLE-FAULT` in the test module 0, `RESIDUAL_TRIPLE_FAULT` 8 and `marks=RESIDUAL_TRIPLE_FAULT` 7, `273-SEEDHOLD-TRIPLE-FAULT` 2, `clear_compute_job_seed_hold.sql` 1, the migration timestamp under `analytics-service/` 0 files. No `compute_jobs` `.update/.upsert/.insert` was added (diff grep 0); `analytics-service/routers` is unchanged against the base; STATE.md, ROADMAP.md and TODOS.md are untouched. Docker is clean (`docker ps -a` and `docker volume ls` print nothing).
