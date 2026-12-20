---
phase: 290-fxrates
fixed_at: 2026-12-20T06:10:00Z
review_path: .planning/phases/290-fxrates-the-ecb-euro-fixing-is-stored-every-day-by-its-own-j/290-REVIEW.md
iteration: 1
findings_in_scope: 5
fixed: 5
skipped: 0
status: all_fixed
---

# Phase 290: Code Review Fix Report (round 1)

**Source reviews:** `290-REVIEW.md` (WR-01..03) and `290-SFH-REVIEW.md` (M-1..M-3). LOW/INFO (IN-01..IN-07, L-1..L-5) untouched by instruction.
**Branch:** `phase-290-fxrates`. Fixes were applied in the dedicated phase checkout itself (`quantalyze-290`), not a second worktree.
**Verification ran in:** the main phase checkout (`analytics-service/` in the phase worktree, system Python), so every number is reproducible from this tree.

**Gates after the last commit** (same commands before each commit):
- `pytest tests/test_fx_rates.py tests/test_fx_refresh.py tests/test_fx_sources.py tests/test_fx_refresh_seam_margin.py tests/test_backfill_eur_fixings.py tests/test_backfill_btc_benchmark.py tests/test_benchmark_refresh.py tests/test_limiter_route_coverage.py tests/test_raw_5xx_census.py tests/test_unbounded_select_census.py -q -p no:cacheprovider`: `246 passed` (baseline before the round: 235 passed).
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 153 source files`.
- Same mypy on `scripts/backfill_eur_fixings.py`: `Success: no issues found in 1 source file`.
- After fix 3 (touches `src/lib/resilient-fetch.ts` comment/notes text): `npx vitest run src/lib/seam-retry-registry.test.ts src/lib/seam-budgets.invariant.test.ts src/lib/seam-constants.pin.test.ts src/lib/resilient-fetch.wiring.test.ts src/app/api/cron/refresh-fx/route.test.ts` gave `Test Files 5 passed (5)`, `Tests 306 passed (306)`.

Byte backups of the pre-round files: `/private/tmp/claude-501/s/552213121432/scratchpad/proof-290-fix1/`.

## Fixed Issues

### SFH M-1: ECB failure masked by Frankfurter
**Commit:** `243aa64ee`
**Files:** `analytics-service/services/fx_rates.py`, `analytics-service/tests/test_fx_sources.py`
**Applied fix:** `import sentry_sdk`; in `fetch_fixings_chain`, after Frankfurter answers following an ECB failure, `sentry_sdk.capture_exception(ecb_exc)` (type-only warning log kept; Frankfurter answer returned normally). The capture sits on the Frankfurter-success path only: when both sources fail the route already captures the `FxRefreshError`, and capturing the ECB exception too would have made the existing "one capture per failure" contract (`capture.assert_called_once()` in `_fx_failure`) two.
**Test:** `test_an_ecb_failure_answered_by_frankfurter_is_still_captured_for_sentry`, parametrised over the four ECB failures (timeout, 503, 0-byte 200, non-positive row): Frankfurter answers and exactly one capture of an `FxSourceError`/`httpx.HTTPError`/`TimeoutError` occurs.
**RED (test written first, `import sentry_sdk` added, no capture):** `E       assert 0 == 1` / `E        +  where 0 = len([])` for the 503, non_positive_row, timeout and zero_bytes params (`4 failed, 33 deselected`).
**GREEN:** `4 passed, 33 deselected in 7.55s`.

### SFH M-2: yesterday alarm read raw stored values
**Commit:** `389f85c86`
**Files:** `analytics-service/services/fx_rates.py`, `analytics-service/tests/test_fx_refresh.py`, `analytics-service/docs/STATUS_CONTRACT.md`
**Applied fix:** in `refresh_eur_fixings`, after the read-back mismatch check and before the yesterday rule, any stored row that is not finite or outside `FX_EURUSD_MIN..FX_EURUSD_MAX` (the module's existing rule, same constants, `is_finite()` first so a NaN never reaches the ordering compare) raises `FxRefreshError("stored_row_unusable", "FX refresh failed: stored EUR fixing <date> is unusable")`. S-33 row updated: "all nine failure arms", arm `stored_row_unusable` named, cause added.
**Test:** `test_a_corrupt_stored_row_dated_yesterday_never_satisfies_the_alarm` (stored 0.0 / -1.0 / 9.0 on yesterday 2026-04-06, outside the fetched set): 500 `FX_REFRESH_FAILED` with exactly that detail, one Sentry capture, no value in the text.
**RED (pre-fix code):** `E       AssertionError: {"symbol":"EUR","through":"2026-04-06","points":4,"source":"ecb"}` / `E       assert 200 == 500` (three params).
**GREEN:** `3 passed, 18 deselected in 8.12s`.

### SFH M-3 + WR-01: a differing stored value paged ~7 nights then went silent
**Commit:** `ec37c7d16` (orchestrator decision: the stored value equals what the source publishes now)
**Files:** `analytics-service/services/fx_rates.py`, `analytics-service/scripts/backfill_eur_fixings.py` (docstring), `analytics-service/routers/cron.py` (comment), `analytics-service/docs/STATUS_CONTRACT.md` (S-33), `src/lib/resilient-fetch.ts` (comment and seam `notes` text only), `analytics-service/tests/test_fx_refresh.py`, `analytics-service/tests/test_backfill_eur_fixings.py`
**Applied fix:** `write_eur_fixings` upsert `ignore_duplicates=True` -> `False` (same `on_conflict="symbol,date"`; EUR rows only, BTC code untouched). Docstrings and comments that said "insert-only" now say the source's current value overwrites the stored one. The read-back mismatch arm stays and now means "the write was not kept". `tests/fx_fakes.py` needed no change: its upsert already overwrites when `ignore_duplicates` is False. Backfill rerun stays idempotent (`test_a_rerun_over_a_complete_table_writes_nothing_new_and_exits_0` unchanged and green).
**Tests adjusted/added:**
- `test_tracer_easter_2026_...`: kwargs now pin `"ignore_duplicates": False`.
- `test_read_back_mismatch_keeps_the_stored_value_and_pages` replaced by `test_a_differing_stored_value_is_overwritten_with_the_sources_current_one` (pre-seeded differing 04-01 row -> 200 with the source value stored) and `test_a_differing_row_the_table_did_not_overwrite_pages_and_keeps_its_value` (fake that drops writes -> mismatch 500 "2 of 8").
- backfill: `test_a_stored_value_that_differs_from_the_ecb_exits_1` replaced by `..._is_overwritten` (exit 0, `mismatched=0`) and `test_a_stored_value_the_write_did_not_replace_exits_1` (drop_writes: `mismatched=1 missing=4`, exit 1).
**RED:** with the fix applied, the three tests that pinned insert-only failed (`test_tracer_easter_2026_...`, `test_read_back_mismatch_keeps_the_stored_value_and_pages`, `test_a_stored_value_that_differs_from_the_ecb_exits_1`: `3 failed, 89 passed`), then were rewritten. Neuter proof of the new tests (`ignore_duplicates=False` -> `True`): `FAILED tests/test_fx_refresh.py::test_tracer_easter_2026_stores_the_ecb_fixings_and_answers_from_the_table`, `FAILED tests/test_fx_refresh.py::test_a_differing_stored_value_is_overwritten_with_the_sources_current_one`, `FAILED tests/test_backfill_eur_fixings.py::test_a_stored_value_that_differs_from_the_ecb_is_overwritten` (`3 failed, 34 passed`). Restored from byte copy, `cmp` clean.
**GREEN:** `37 passed` (`test_fx_refresh.py` + `test_backfill_eur_fixings.py`).
**Status note:** this is a logic/data-integrity change replacing CONTEXT's insert-only choice for EUR rows: fixed, requires human verification. Consequence the founder should know: a Frankfurter fallback night now also overwrites ECB-sourced rows with Frankfurter's values (both are the ECB's published values by `providers=ecb`).

### REVIEW WR-02: backfill wrote the first value of a date two windows disagree on
**Commit:** `3981ed080`
**Files:** `analytics-service/scripts/backfill_eur_fixings.py`, `analytics-service/tests/test_backfill_eur_fixings.py`
**Applied fix:** after all windows are fetched and before `write_eur_fixings`, any conflicting date prints `FAIL: N date(s) fetched twice with different values (first <date>); nothing written` and returns 1. The old late `conflicts` FAIL block (now unreachable) was removed.
**Test:** `test_two_windows_returning_one_date_at_different_values_write_nothing` (1999 window also returns 2000-01-03 at another value): exit 1, FAIL line names the date and a count, no value printed, `store.upserts == []`, no EUR rows.
**RED (pre-fix):** `E       AssertionError: assert [[{'close_pri...bol': 'EUR'}]] == []` (the first-seen value was written).
**GREEN:** `16 passed in 5.71s` (file at that commit).

### REVIEW WR-03: backfill proof was one-directional
**Commit:** `31268f83e`
**Files:** `analytics-service/scripts/backfill_eur_fixings.py`, `analytics-service/tests/test_backfill_eur_fixings.py`
**Applied fix:** after the read-back, stored EUR rows with `d <= today`, in a year a source answered, that are not in the merged fetch yield `FAIL: N stored EUR row(s) no source returned (first <date>)` and exit 1; no `ok:` line. Years of a no-source window are excluded so a failed window is not misreported as stray rows (it already has its own FAIL line).
**Test:** `test_a_stored_row_no_source_returned_exits_1` (seeded Saturday 1999-01-09): exit 1, date and count named, no value, no `ok:` line.
**RED (pre-fix):** `assert 0 == 1` (exit 0 with `compared=5 mismatched=0 missing=0` over `rows=6`).
**GREEN:** `17 passed in 6.69s`.

## Skipped Issues

None. LOW/INFO findings (IN-01..IN-07, L-1..L-5) were not touched, per the brief.

---

# Round 2

**Source reviews:** `290-REVIEW-R2.md` (R2-WR-01) and `290-SFH-REVIEW-R2.md` (M-R2-1), one defect: round 1 made every EUR write overwrite, so a Frankfurter fallback night replaced a stored ECB value with a 200 and no record, and an overwrite left no trace. Orchestrator decision applied as given (only the ECB overwrites; a trace for an ECB overwrite that changes a stored value). LOW/INFO untouched; R2-IN-01 ("eight arms", `STATUS_CONTRACT.md:508`) is on a line this round did not edit, so left alone. The arm count stays nine: the pre-write read reuses `store_read_failed`.
**Verification ran in:** the phase checkout (`analytics-service/` in the phase worktree, system Python).
**Commit:** `5624d8d7f` (one commit, both findings; they share the write path).
**Status:** fixed, requires human verification (logic and data-integrity change).

## R2-WR-01 + M-R2-1: only the ECB overwrites; an ECB overwrite that changes a value is traced

**Files:** `analytics-service/services/fx_rates.py`, `analytics-service/scripts/backfill_eur_fixings.py`, `analytics-service/docs/STATUS_CONTRACT.md` (S-33 wording), `src/lib/resilient-fetch.ts` (seam `notes` text only), `analytics-service/tests/test_fx_refresh.py`, `analytics-service/tests/test_backfill_eur_fixings.py`.

**Applied fix:**
- `write_eur_fixings(fixings, *, overwrite: bool)` upserts with `ignore_duplicates=not overwrite`. `refresh_eur_fixings` calls it with `overwrite=fetched.source == "ecb"`.
- New `_trace_ecb_overwrite` runs only on an ECB answer, before the write: `read_stored_eur_rows(since=min(fetched), until=max(fetched))`, counts dates whose stored value exists and differs. If the count is above 0 it logs `logger.warning` and calls `sentry_sdk.capture_message(text, level="warning")` once; text carries the count, the source and the first date, never a rate. The 200 stays a 200. A failed pre-read is `FxRefreshError("store_read_failed", "FX refresh failed: reading the stored EUR fixings before the write raised <Type>")` (existing arm name, so S-33 stays at nine arms). Frankfurter gets no pre-read (insert-only already makes a difference loud).
- Backfill: ECB-window rows are written with `overwrite=True`, Frankfurter-window rows with `overwrite=False` (rows are split per source as the windows are merged; the conflict refusal still runs first on the merged dict).
- Docstrings, the S-33 row (pre-write read arm, ECB-only overwrite, Frankfurter mismatch) and the seam `notes` string updated to the new rule.

**Consequence (intended):** a Frankfurter night whose value differs from a stored row keeps the stored row, and the existing read-back compare answers 500 `read_back_mismatch` naming `frankfurter` and the first date. This also means Frankfurter's `captured` count on that night is two (the ECB failure from round 1's M-1 capture, then the mismatch).

**Tests added or changed** (`test_fx_refresh.py`, `test_backfill_eur_fixings.py`):
- `test_a_frankfurter_night_never_replaces_a_stored_ecb_value`: ECB row 04-02 = 1.0889, ECB times out, Frankfurter returns 1.15 for it: 500 `FX refresh mismatch ... from frankfurter ... 2026-04-02`, stored value still 1.0889, no warning capture.
- `test_only_the_ecb_overwrites_a_stored_row`: Frankfurter-path upsert pins `ignore_duplicates: True`. The ECB path's `False` stays pinned by the existing tracer test.
- `test_an_ecb_overwrite_that_changes_a_stored_value_is_traced_once_without_a_rate`: two stored rows differ: 200, ECB values stored, exactly one `capture_message(..., level="warning")` with "2 stored fixing(s)", "ecb" and the first date, the same text logged, no rate value in the capture or any log.
- `test_an_ecb_answer_equal_to_the_stored_rows_leaves_no_trace`: no capture when the ECB equals the stored rows.
- `test_the_pre_write_read_failing_is_a_named_500_and_writes_nothing`: select 2 fails: 500 naming the pre-write read, `store.upserts == []`, table unchanged.
- `test_read_back_failed_is_told_apart_from_a_failed_newest_read`: `fail_select_n` 2 -> 3 (the pre-write read is now select 2).
- Backfill: `test_a_frankfurter_window_never_overwrites_a_stored_row` (stored 2000-01-03 kept, new date inserted, kwargs `[False, True]`, `mismatched=1`, FAIL line names the date, exit 1) and `test_an_ecb_window_overwrites_a_stored_row` (replaced, kwargs `[False]`, exit 0).

**PROOF-01 (backups in `/private/tmp/claude-501/s/552213121432/scratchpad/proof-290-fix2/`):**
- RED first: old source (`cp` of the pre-round `fx_rates.py` and `backfill_eur_fixings.py`) with the new tests: `6 failed, 40 passed`: `test_read_back_failed_is_told_apart_from_a_failed_newest_read`, `test_the_pre_write_read_failing_is_a_named_500_and_writes_nothing`, `test_an_ecb_overwrite_that_changes_a_stored_value_is_traced_once_without_a_rate`, `test_a_frankfurter_night_never_replaces_a_stored_ecb_value`, `test_only_the_ecb_overwrites_a_stored_row`, `test_a_frankfurter_window_never_overwrites_a_stored_row`. New source restored by `cp`, `cmp` clean, then `46 passed`.
- Neuter `ignore_duplicates=not overwrite` -> `True`: `7 failed` (tracer, differing-stored-overwritten, the trace test, the Frankfurter-night test, the two backfill ECB tests, the backfill Frankfurter test). `cp` restore, `cmp` clean.
- Neuter `overwrite = fetched.source == "ecb"` -> `True`: `2 failed` (`test_a_frankfurter_night_never_replaces_a_stored_ecb_value`, `test_only_the_ecb_overwrites_a_stored_row`). `cp` restore, `cmp` clean.
- Neuter the trace's inequality (`stored[d] != v` -> present in `stored`): `2 failed` (`..._traced_once_without_a_rate` and `..._leaves_no_trace`). `cp` restore, `cmp` clean.
- Neuter backfill `write_eur_fixings(frankfurter_rows, overwrite=False)` -> `True`: `1 failed` (`test_a_frankfurter_window_never_overwrites_a_stored_row`). `cp` restore, `cmp` clean.
- Mid-round correction: my first version of the Frankfurter-night test used the shared failure helper, which asserts one capture; the route actually captures twice there (the M-1 ECB capture plus the mismatch), so the test asserts both captures by type instead.

**Gates after the commit:**
- `pytest` (the ten-file list): `253 passed` (round 1 ended at 246).
- `mypy --strict ... services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 153 source files`.
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml scripts/backfill_eur_fixings.py`: `Success: no issues found in 1 source file`.
- `src/lib/resilient-fetch.ts` (notes text only): `npx vitest run src/lib/seam-retry-registry.test.ts src/lib/seam-budgets.invariant.test.ts src/lib/seam-constants.pin.test.ts src/lib/resilient-fetch.wiring.test.ts src/app/api/cron/refresh-fx/route.test.ts`: `Test Files 5 passed (5)`, `Tests 306 passed (306)`; `npx tsc --noEmit`: no output.

**For the orchestrator:** CONTEXT's CORRECTED note ("the ECB, or Frankfurter serving ECB values") needs the narrowing: only the ECB overwrites; Frankfurter is insert-only and a disagreement with a stored row is a named 500. RESEARCH assumption A4's mitigation (the compare surfaces a source difference) is restored for Frankfurter nights; an ECB night repairs and traces.

---

_Fixed: 2026-12-20_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
