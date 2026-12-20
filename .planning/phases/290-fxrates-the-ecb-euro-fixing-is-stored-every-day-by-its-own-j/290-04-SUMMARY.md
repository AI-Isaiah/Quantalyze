---
phase: 290-fxrates-the-ecb-euro-fixing-is-stored-every-day-by-its-own-j
plan: 04
subsystem: analytics-service
tags: [fx, ecb, frankfurter, backfill, operator-script, benchmark_prices, proof-01]

requires:
  - phase: 290-01
    provides: services/fx_rates.py (fetch_ecb_fixings, fetch_frankfurter_fixings, write_eur_fixings, read_stored_eur_rows, _utc_now, _fx_transport) and tests/fx_fakes.py
provides:
  - "python -m scripts.backfill_eur_fixings: writes the whole ECB EXR.D.USD.EUR.SP00.A history (1999-01-04 on) as benchmark_prices symbol EUR rows, one window per calendar year, and proves it value for value"
affects: [290-ship, 291-FXCONVERT, 296-BOOKVIEW]

plan_head_before: e4eff92f16fdda512c0f85f463292581ef2e63d4
plan_head_after: 3f948ede6ee905905dfd7a19b65cdd0901db5c03

requirements-completed: [FX-01]
status: complete

actuals:
  tokens: 7486     # chars/4 over the two files changed (29943 chars)
  tasks: 2
  commits: 2       # MEASURED: git rev-list --count e4eff92f1..3f948ede6 (task commits; this SUMMARY's own commit follows)

tech-stack:
  added: []
  patterns:
    - "Offline operator-script test: FakeFxStore plus a host-and-year keyed mock transport with per-window scripted attempts"

key-files:
  created:
    - analytics-service/scripts/backfill_eur_fixings.py
    - analytics-service/tests/test_backfill_eur_fixings.py
  modified: []

key-decisions:
  - "Every failed condition has its OWN FAIL line (no source, duplicate-with-different-value, mismatch, missing, value on an ECB empty day) so one condition cannot hide behind another's exit code; NOT PROVEN is a separate line for any window the ECB did not answer, including a no-source window."
  - "The script reaches everything through the fx_rates module attribute (fx_rates._utc_now().date(), fx_rates.fetch_*, write_eur_fixings, read_stored_eur_rows), so the test pins of the clock and the transport apply."
---

# Phase 290 Plan 04: ECB EUR fixing backfill script Summary

**An operator script that writes the full ECB EUR/USD fixing history per calendar year through the nightly job's own parsers and insert-only writer, then reads every row back and exits 1 unless every fetched value is stored exactly and every ECB empty-observation day is absent.**

STEP0_SHA = `e4eff92f16fdda512c0f85f463292581ef2e63d4` (plan start; the phase branch head with plan 290-01 merged).

## What was built

- `analytics-service/scripts/backfill_eur_fixings.py` (`FIRST_YEAR = 1999`, `main`, `_read_range`, `_windows`, `_fetch_window`):
  - `--dry-run` reads and prints `before:` and the window plan, then returns 0 with no request and no write; an empty EUR table (`rows=0`) is the expected first state, a count of None raises.
  - One window per year `(Jan 1, min(Dec 31, today))`; each window asks the ECB twice (120 s each), then Frankfurter `providers=ecb` once (30 s). Only the exception type name is printed.
  - Writes the merged fixings with `fx_rates.write_eur_fixings` (insert-only, chunks of 1000), reads back with `fx_rates.read_stored_eur_rows(since=1999-01-01)` and compares EVERY fetched date as a Decimal (`mismatched`, `missing`), counts ECB empty days with a stored row (`stored_on_empty_days`), and prints `NOT PROVEN` for every window the ECB did not answer.
  - Output is dates and counts only; the test pins the allowed line prefixes.
- `analytics-service/tests/test_backfill_eur_fixings.py`: 14 offline arms (no network; a mock transport keyed on host plus window start year with per-window scripted attempts, `FakeFxStore` patched into both `fx_rates` and the script).

## Verification (all offline, run from analytics-service/)

- `python3 -m pytest tests/test_backfill_eur_fixings.py tests/test_backfill_btc_benchmark.py -q -p no:cacheprovider`: 29 passed.
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml scripts/backfill_eur_fixings.py`: `Success: no issues found in 1 source file` (scripts/ is outside the CI mypy command; checked locally as the plan asks).
- `ruff check --select F` on both files: clean.
- Acceptance greps: `NOT PROVEN` 2, `stored_on_empty_days` 1, `def test_` 14 (needs 13), `FIRST_YEAR` and `write_eur_fixings` present.
- Invariant gates: `git diff --quiet e4eff92f1 HEAD -- analytics-service/services/fx_rates.py analytics-service/tests/fx_fakes.py` exit 0; `git diff --quiet $(git merge-base HEAD origin/main) -- supabase/migrations analytics-service/requirements.txt` exit 0.
- Nothing was run against PROD, Supabase, Railway or any real network.

## TDD record

- Task 1 RED: the test file existed before the script; collection failed with `ImportError: cannot import name 'backfill_eur_fixings' from 'scripts'`. GREEN after the script: 2 passed.
- Task 2 step 1 did NOT go RED: the 12 added arms all passed on first run against the Task 1 script (29 passed with the BTC tests), because Task 1's script already carried the whole contract the plan's step 2 describes (every FAIL line, the NOT PROVEN rule, the dry run). So no Task 2 script change was needed. The arms' ability to fail is shown by PROOF-01 below, not by an initial RED.

## PROOF-01 records (verbatim)

Backups under `/private/tmp/claude-501/s/552213121432/scratchpad/proof-290-04/` (`script.orig`, `script.t2`, `fx_rates.orig`, `fx_fakes.orig`); every restore was `cp` from the byte backup and `cmp` (silent apart from the echoed confirmation). No git checkout, restore or stash. No neuter was committed.

Task 1 (run against the two-arm test file, script as committed in Task 1):

- **T1-A (all-rows compare)**
  - Edit: `mismatched = sorted(d for d, v in merged.items() if d in stored and stored[d] != v)` replaced by `mismatched: list[date] = []`.
  - Command: `python3 -m pytest tests/test_backfill_eur_fixings.py -q -p no:cacheprovider`
  - RED: `E       assert 0 == 1` / `FAILED tests/test_backfill_eur_fixings.py::test_a_stored_value_that_differs_from_the_ecb_exits_1` / `1 failed, 1 passed in 6.55s`
  - Restore: `cp script.orig scripts/backfill_eur_fixings.py; cmp ...` -> `cmp clean`
  - GREEN (after both T1 restores): `2 passed in 6.02s`
- **T1-B (the history is written)**
  - Edit: the line `await fx_rates.write_eur_fixings(merged)` replaced by `pass`.
  - Command: same.
  - RED: `FAILED tests/test_backfill_eur_fixings.py::test_tracer_writes_history_year_by_year_and_proves_it_value_for_value` / `FAILED tests/test_backfill_eur_fixings.py::test_a_stored_value_that_differs_from_the_ecb_exits_1` / `2 failed in 6.13s` (the tracer assertion showed `assert 1 == 0`, and the printed lines carried `compared=5 mismatched=0 missing=5 ...`)
  - Restore: `cmp clean`. GREEN: `2 passed in 6.02s`.

Task 2 (14-arm file; the script restored from `script.t2`, md5 `7e313ea070f005232678ab0155b39af5`, after each):

- **T2-A (empty-day proof)**: `if stored_on_empty:` -> `if False:`. RED: `FAILED tests/test_backfill_eur_fixings.py::test_an_ecb_empty_day_with_a_stored_row_exits_1` / `1 failed, 13 passed in 6.32s`. Restore: `restored, cmp clean`. GREEN: `29 passed in 13.60s` (final run, all restored).
- **T2-B (Frankfurter cannot prove absence)**: `if unproven_years:` -> `if False:`. RED: `FAILED tests/test_backfill_eur_fixings.py::test_a_window_only_frankfurter_answered_is_stored_but_not_proven` / `1 failed, 13 passed in 6.47s`. Restore: `restored, cmp clean`. GREEN: as above.
- **T2-C (short write)**: `if missing:` -> `if False:`. RED: `FAILED tests/test_backfill_eur_fixings.py::test_a_write_that_answers_success_and_stores_nothing_exits_1` / `1 failed, 13 passed in 6.39s`. Restore: `restored, cmp clean`. GREEN: as above.
- **T2-D (dry run)**: the early `if args.dry_run: ... return 0` removed and the same check placed after the first `_fetch_window` call. (A first, cruder variant that only disabled the early return also went RED on the same arm: `1 failed, 13 passed in 6.55s`; the literal variant is the record.) RED: `E           AssertionError: unexpected request: data-api.ecb.europa.eu window 1999` / `FAILED tests/test_backfill_eur_fixings.py::test_dry_run_reads_and_plans_but_neither_fetches_nor_writes` / `1 failed, 13 passed in 5.85s`. Restore: `restored, cmp clean`. GREEN: as above.
- **T2-E (no source)**: `if no_source_years:` -> `if False:` (the window then adds zero rows and the run continues; its NOT PROVEN line and exit 1 survive, so the arm asserts the window's own FAIL line). RED: `FAILED tests/test_backfill_eur_fixings.py::test_a_window_no_source_answered_exits_1_with_its_own_fail_line` / `1 failed, 13 passed in 6.46s`. Restore: `restored, cmp clean`. GREEN: as above.
- **T2-F (chunking)**: in `analytics-service/services/fx_rates.py` (plan 290-01's file; never committed) `range(0, len(payload), FX_WRITE_CHUNK)` -> `range(0, len(payload), max(len(payload), 1))`. RED: `FAILED tests/test_backfill_eur_fixings.py::test_writes_go_in_chunks_of_at_most_1000_rows` / `1 failed, 13 passed in 6.83s`. Restore from `fx_rates.orig`: `restored, cmp clean`; `git status --short` then showed only the test file (the then-uncommitted Task 2 file), never `services/fx_rates.py`; the md5 of `services/fx_rates.py` equals the backup's (`93d55af929f9d8fb2dcd9d458a20e8a7`). GREEN: as above.
- **T2-G (output)**: the sample line printed `stored.get(day)` (the rate) instead of `stored`/`absent`. RED: `FAILED ...::test_tracer_writes_history_year_by_year_and_proves_it_value_for_value` / `FAILED ...::test_a_stored_value_that_differs_from_the_ecb_exits_1` / `FAILED tests/test_backfill_eur_fixings.py::test_output_is_dates_and_counts_only` / `3 failed, 11 passed in 15.41s`. Restore: `restored, cmp clean`. GREEN: as above.
- **T2-H (ECB retry)**: `_ECB_ATTEMPTS = 2` -> `_ECB_ATTEMPTS = 1`. RED: `FAILED tests/test_backfill_eur_fixings.py::test_the_first_ecb_attempt_may_time_out_and_the_second_answers` / `FAILED tests/test_backfill_eur_fixings.py::test_output_is_dates_and_counts_only` / `2 failed, 12 passed in 10.15s`. Restore: `restored, cmp clean`. GREEN: as above.
- **T2-I (unverifiable count refused)**: `if counted.count is None:` -> `if False:` and `int(counted.count)` -> `int(counted.count or 0)`. RED: `FAILED tests/test_backfill_eur_fixings.py::test_an_unverifiable_row_count_raises_instead_of_printing_zero` / `1 failed, 13 passed in 6.75s`. Restore: `restored, cmp clean`. GREEN: as above.
- **T2-J (rerun is not a failure)**: before `if failed: return 1`, add a FAIL when `after.n_rows == before.n_rows`. RED: `FAILED tests/test_backfill_eur_fixings.py::test_a_rerun_over_a_complete_table_writes_nothing_new_and_exits_0` / `1 failed, 13 passed in 6.99s`. Restore: `restored, cmp clean`. GREEN: as above.
- **T2-K (failed write named)**: the `except` body `print(f"FAIL: write raised ..."); return 1` replaced by `pass` (continue to the read-back). RED: `FAILED tests/test_backfill_eur_fixings.py::test_a_failed_write_is_named_and_stops_before_the_read_back` / `1 failed, 13 passed in 6.29s`. Restore: `restored, cmp clean`. GREEN: as above.

Final state check after T2-K: `md5` of `scripts/backfill_eur_fixings.py` equals `script.t2`; of `services/fx_rates.py` equals `fx_rates.orig`; `git status --short` showed only the Task 2 test file.

## Deviations from Plan

None - plan executed as written, with two notes:

1. The plan's T2-D wording ("move the dry-run return after the first window fetch") was applied literally for the record (see T2-D).
2. Task 2 step 1 produced no RED because Task 1's script already satisfied every Task 2 arm (see TDD record). The 14th test (`test_the_window_plan_is_one_window_per_year_ending_today`) is an extra pure unit arm on `_windows`; the plan required at least 13.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change; the script only imports `fx_rates` and `services.db`.

## Operator notes (not run by this plan)

Nothing below was run by this plan; the PROD run is a PROD write handed to the main session.

After the ship merges AND Railway has deployed it (the analytics service `/health` check), the main session runs, from `/app`:

1. `railway ssh "cd /app && python -m scripts.backfill_eur_fixings --dry-run"` (expect `before: ... rows=0` on the first run, then `plan: windows=<n> first=1999 last=<this year>` and `plan: dry-run, no fetch and no write`; exit 0).
2. `railway ssh "cd /app && python -m scripts.backfill_eur_fixings"` and record the `compared=... mismatched=0 missing=0 ecb_empty_days=... stored_on_empty_days=0` line, the per-window `window=<year> source=... rows=... empty=...` lines and the `after:` line (dates and counts only; safe to paste into tracked notes). A `FAIL:` line, a `NOT PROVEN` line or a `source=none` window means rerun (insert-only, idempotent; rows already written stay). A run on 1 or 2 January may see an empty current-year window and exit 1; rerun after the first fixing of the year.
3. SC-2 PROD spot-check through the Supabase MCP, marker query first (`SELECT shobj_description(oid, 'pg_database') ... `): EUR `1999-01-04` is 1.1789, `2026-12-18` is 1.0704, `1999-12-31` has no row, and the EUR row count is near 7.2k. SC-2's PROD half is a post-deploy item: this plan does not claim it.

## Self-Check: PASSED

- FOUND: `analytics-service/scripts/backfill_eur_fixings.py`, `analytics-service/tests/test_backfill_eur_fixings.py`.
- Commits `3234a3648` (Task 1) and `3f948ede6` (Task 2) are ancestors of HEAD.
- `services/fx_rates.py` and `tests/fx_fakes.py` unchanged since STEP0_SHA; STATE.md, state.json and ROADMAP.md untouched.
