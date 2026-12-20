---
phase: 290-fxrates
round: 2
reviewed: 2026-12-20T07:00:00Z
reviewed_at_sha: 8fa84e4ab39d788cc3da2384180380475ea0daff
depth: standard
diff_range: 5bec2786e..HEAD
files_reviewed: 8
files_reviewed_list:
  - analytics-service/docs/STATUS_CONTRACT.md
  - analytics-service/routers/cron.py
  - analytics-service/scripts/backfill_eur_fixings.py
  - analytics-service/services/fx_rates.py
  - analytics-service/tests/test_backfill_eur_fixings.py
  - analytics-service/tests/test_fx_refresh.py
  - analytics-service/tests/test_fx_sources.py
  - src/lib/resilient-fetch.ts
findings:
  critical: 0
  warning: 1
  info: 4
  total: 5
  necessity: 0
status: issues_found
---

# Phase 290: Code Review Report, Round 2

**Reviewed:** 2026-12-20T07:00:00Z
**Depth:** standard. The money path was traced across files.
**Files Reviewed:** 8. This is the fix diff `git diff 5bec2786e..HEAD -- analytics-service src`, made of five `fix(290):` commits and one docs commit.
**Status:** issues_found

## Summary

Round 2 had two parts:
1. Check that each round-1 MEDIUM is resolved: REVIEW WR-01, WR-02 and WR-03, and SFH M-1, M-2 and M-3.
2. Review the fix diff for new defects at MEDIUM or above.

**Verdict:** five of the six round-1 MEDIUMs are resolved as written. The sixth, WR-01 together with M-3, is resolved for nights the ECB answers. The overwrite that fixed it opens one new MEDIUM (R2-WR-01 below):
- On a Frankfurter fallback night, Frankfurter's value now replaces a stored ECB value, and the run answers 200.
- On the oldest edge of the window, the next ECB night never fetches that date again, so the Frankfurter value stays permanently.
- No signal names the change.
- Before the fix, this exact case was a `read_back_mismatch` 500.

**Measured at HEAD `8fa84e4a`:**
- The five FX pytest files (`test_fx_rates`, `test_fx_refresh`, `test_fx_sources`, `test_fx_refresh_seam_margin`, `test_backfill_eur_fixings`) ran with system Python: **98 passed**.
- Two probes drove the real route with the phase's own fakes (`FakeFxStore`, `mock_transport`, `frankfurter_body`, `ecb_csv_body`). Each probe ran as a temporary file under `analytics-service/tests/` and was deleted straight after. `git status --porcelain analytics-service src` was empty afterwards. No source file was modified.
- `supabase/schema/baseline.sql` was checked for anything that treats UPDATE differently from INSERT on `benchmark_prices`. It has no trigger on the table, an `UPDATE` policy for `service_role`, and `GRANT ALL ... TO service_role`. So the real table accepts the nightly overwrite of about 7 existing rows.

**Necessity:** `necessity-review.md` was read. No finding qualifies. The new `stored_row_unusable` guard sits on store data, and the earlier guards sit on network data. Both are trust boundaries.

## Round-1 MEDIUMs: resolution

| ID | Verdict | Evidence |
|---|---|---|
| SFH M-1 (an ECB failure is hidden by a green Frankfurter run) | **Resolved** | `services/fx_rates.py:318`: `sentry_sdk.capture_exception(ecb_exc)` runs only on the Frankfurter-success path, inside the outer `except`. When both sources fail, the route's single `FxRefreshError` capture is unchanged. The test `test_an_ecb_failure_answered_by_frankfurter_is_still_captured_for_sentry` (in `tests/test_fx_sources.py`) is parametrised over timeout, 503, a 0-byte 200 and a non-positive row, and asserts exactly one capture. RED evidence: `0 == 1` without the call. |
| SFH M-2 (the yesterday alarm reads raw stored values) | **Resolved** | `services/fx_rates.py:546-552`: every read-back row must be finite and within `FX_EURUSD_MIN..FX_EURUSD_MAX`, or the run raises `stored_row_unusable`. This happens before `rate_for_day`, and `is_finite()` is checked before the ordering compare, so a NaN never reaches it. The test is `test_a_corrupt_stored_row_dated_yesterday_never_satisfies_the_alarm` (0.0, -1.0, 9.0). The read-back range is `[min(fetched, newest_before), ∞)`, about 7 to 11 days, so the scan never touches legacy rows. Real fixings (0.8252 to 1.599) sit well inside the range. |
| SFH M-3 / REVIEW WR-01 (a differing stored row pages for about 7 nights, then goes quiet) | **Resolved for ECB-answered nights; see R2-WR-01** | `services/fx_rates.py:365` sets `ignore_duplicates=False`. An ECB revision inside the window is now repaired, as `test_a_differing_stored_value_is_overwritten_with_the_sources_current_one` shows. `read_back_mismatch` (line 534) now means "the write was not kept", as `..._the_table_did_not_overwrite_pages_...` shows with `drop_writes`. A neuter back to `True` turns 3 tests red, per the fixer's record. Not resolved: a Frankfurter value that differs from the ECB now overwrites with no signal (R2-WR-01). |
| REVIEW WR-02 (the backfill writes the first value of a date it saw twice with different values) | **Resolved** | `scripts/backfill_eur_fixings.py:222-229`: when `conflicts` is non-empty, the script prints the FAIL line and returns 1 before `write_eur_fixings` (line 232). The late, unreachable block was removed. `test_two_windows_returning_one_date_at_different_values_write_nothing` asserts `store.upserts == []`, an empty EUR table, and no value printed. It can fail: with the old order it was red, `[[{...}]] == []`. |
| REVIEW WR-03 (the backfill proof runs in one direction only) | **Resolved** | `scripts/backfill_eur_fixings.py:253-257` builds `extra`, the stored rows dated up to today in years a source answered that are not in `merged`, and prints FAIL with exit 1 (lines 286-291). Excluding the years no source answered does not misfire on a failed window, because that window already has its own FAIL line and exits 1. Around today, the only benign trigger is a fixing that lands between the fetch and the read-back, which round 1 already noted. It exits 1 and a rerun clears it. `test_a_stored_row_no_source_returned_exits_1` was red before the fix. |

## Warnings

### R2-WR-01: A Frankfurter fallback night overwrites a stored ECB value with its own, answers 200, and the date at the window's oldest edge is never repaired

**Severity:** MEDIUM. Data-integrity. The overwrite fix introduced this.

**Files:**
- `analytics-service/services/fx_rates.py:345-366`: `write_eur_fixings`, with `ignore_duplicates=False` for every source.
- `fx_rates.py:509`: the next night's `start`.
- `fx_rates.py:534`: the mismatch compare, which now only sees the value just written.
- `fx_rates.py:318`: the only capture, which names the ECB failure and not the value change.

**Issue:** The overwrite treats Frankfurter as equal to the ECB. So on any night the ECB fails, the fallback source rewrites the ECB-sourced rows in the window.
- The read-back compares stored values against what was just written. It is therefore always equal, and the run answers 200.
- The next ECB night refetches only from `newest - 7`. That start has moved forward by the new fixings, so the dates at the old window's oldest edge are not fetched again. That includes the row Frankfurter returns before `from` under the 4-day carry.
- Those dates keep Frankfurter's value permanently.
- Nothing records that a stored value changed. The M-1 capture says "ECB ReadTimeout", not "a stored fixing was replaced".

Under insert-only, the same night was a `read_back_mismatch` 500 that named Frankfurter and the date.

This also removes the mitigation RESEARCH records for assumption A4. A4 says "Frankfurter `providers=ecb` equals the ECB for the whole history", and is ASSUMED beyond the checked points. Its recorded mitigation was "the all-rows ECB compare would surface any difference". With overwrite, neither the nightly compare nor a backfill rerun can see a difference between the sources any more. Each only sees whether its own write was kept.

**Conflict with a recorded decision (Rule 7):** the CONTEXT CORRECTED note says the stored row equals what "the ECB, or Frankfurter serving ECB values" publishes now. The parenthetical is A4 restated as a premise. The fixer flagged this consequence for the founder in 290-REVIEW-FIX.md. The fix below narrows the decision, so it is the orchestrator's call.

**Probe (real route, phase fakes, temporary file under `tests/` then deleted):**
- **Seed:** ECB rows 04-02 = 1.0889 and 04-07..04-10.
- **Night 1:** clock 2026-04-14 00:20Z. The ECB raises `ReadTimeout`. Frankfurter, asked from 04-03, returns 04-02 = 1.1500 plus the rest at the ECB's values. Result: `200 {"through":"2026-04-13","points":6,"source":"frankfurter"}` with 04-02 stored as **1.15**.
- **Night 2:** clock 2026-04-15 00:20Z. The ECB answers. Its `startPeriod` is 2026-04-06 and the read-back `gte` is 2026-04-07. Result: `200 {"source":"ecb"}` with 04-02 still **1.15**.
- **Captures:** `['ReadTimeout']` only.
- **Second probe:** the same shape with a differing value on 04-07, inside the window. Night 1 was a 200 with 1.2 stored and the same single capture.

**Fix (minimal):** overwrite only with the primary source.
```python
async def write_eur_fixings(fixings: Mapping[date, Decimal], *, overwrite: bool) -> None:
    ...
    .upsert(batch, on_conflict="symbol,date", ignore_duplicates=not overwrite)

# refresh_eur_fixings
await write_eur_fixings(fetched.fixings, overwrite=fetched.source == "ecb")
```
What changes:
- An ECB night still repairs revisions, so the M-3 fix stands.
- A Frankfurter night never replaces a stored row. Where it disagrees with one, it reaches the existing `read_back_mismatch` arm ("... from frankfurter ..."), a named 500, which restores the A4 detector.
- New dates still get Frankfurter's values. The ECB overwrites them once it answers within the window.

In the backfill (`scripts/backfill_eur_fixings.py:232`), write the ECB-answered windows with `overwrite=True` and the Frankfurter-answered windows with `overwrite=False`. A Frankfurter-only window already exits 1 as NOT PROVEN, so this only stops it rewriting rows that are already proven.

Tests to add:
- (a) An ECB row is seeded, the ECB times out and Frankfurter differs: assert a 500 `FX refresh mismatch` naming `frankfurter` and the date, with the stored value unchanged.
- (b) The tracer's `upsert_kwargs` pin for the Frankfurter route test (`test_route_frankfurter_answers_when_the_ecb_times_out`) asserts `ignore_duplicates: True`.

If the orchestrator keeps overwrite-for-all instead, the minimum is to make the change visible. Read the stored values for the fetched dates before the write, and log or capture a warning that names the source, the count of changed dates and the first date. That would be a recorded acceptance of A4, not a fix.

## Info

### R2-IN-01: The STATUS_CONTRACT tally paragraph still says "eight arms"

**File:** `analytics-service/docs/STATUS_CONTRACT.md:508`
**Issue:** The fix updated row S-33 to "all nine failure arms", adding `stored_row_unusable`. The Phase 290 CORRECTED tally paragraph below it still says "its eight arms share one code". The site count of one is unaffected.
**Fix:** Change it to "nine".

### R2-IN-02: The new plausibility refusal and the consumer reader use two rules for a usable row, and the refusal goes quiet once the window moves on

**File:** `analytics-service/services/fx_rates.py:543-552` (`read_eur_fixings` is the consumer reader)
**Issue:**
- The comment says such a row is one "no consumer can use (read_eur_fixings raises on it)".
- `read_eur_fixings` raises only on a value that is non-finite or ≤ 0 (`usable_price`).
- So a stored 9.0 is refused by the refresh but served by the consumer reader that Phase 291 will convert with.
- The refusal only scans the read-back range. A stray bad row pages for about 7 nights, then drops out and goes quiet.

Neither writer can produce such a row, because both source parsers gate on 0.5..2.5. That makes this LOW.
**Fix:** Apply the same plausibility rule in `read_eur_fixings`, or correct the comment.

### R2-IN-03: The WR-03 bounds leave future-dated and pre-1999 rows outside the `ok:` claim

**File:** `analytics-service/scripts/backfill_eur_fixings.py:241, 256`
**Issue:** The read-back starts at 1999-01-01, and `extra` filters `d <= today`. A stray row dated after today or before 1999 is neither read nor checked, yet the run prints `ok: N fixings stored and equal to the ECB`. These bounds came from round 1's own suggested fix. No writer can produce such a row.
**Fix:** Optional. Read from `date.min` and drop the `d <= today` bound, so a future row also counts as extra.

### R2-IN-04: The M-1 capture is an untagged error-level event on every fallback night

**File:** `analytics-service/services/fx_rates.py:318`
**Issue:**
- Each night the ECB fails and Frankfurter answers produces one error-level Sentry event, with no FX tag and no level. That is grouped noise, not a defect, unless a Sentry alert rule pages per event. Those rules live in Sentry and were not inspected.
- The event's exception message for an `httpx.HTTPStatusError` carries the public ECB URL and its `startPeriod`, which round 1 already recorded. `FxSourceError` messages interpolate no value.
- Frame locals may carry public ECB values.
- No secret is involved.

**Fix:** Optional: `sentry_sdk.capture_exception(ecb_exc)` inside `with sentry_sdk.new_scope() as scope: scope.set_tag("fx_source", "ecb"); scope.set_level("warning")`.

---

_Reviewed: 2026-12-20T07:00:00Z_
_Reviewer: Claude (gsd-code-reviewer), round 2_
_Depth: standard_
