SUMMARY: 0 CRITICAL, 0 HIGH, 1 MEDIUM, 3 LOW (silent-failure-hunter round 2, Phase 290 FXRATES, diff 5bec2786e..HEAD, read-only)

# Phase 290 FXRATES - silent-failure review, round 2

Scope: `git diff 5bec2786e..HEAD -- analytics-service src` (commits 243aa64ee, 389f85c86, ec37c7d16, 3981ed080, 31268f83e).
Re-ran `pytest tests/test_fx_refresh.py tests/test_fx_sources.py tests/test_backfill_eur_fixings.py`: 76 passed.

## Round-1 findings: status

| Finding | Status | Evidence |
|---|---|---|
| M-1 ECB failure masked by Frankfurter | RESOLVED | `fx_rates.py:305` keeps the answer, `:318` `sentry_sdk.capture_exception(ecb_exc)` on the Frankfurter-success path only; both-fail path is still captured once by the route (`cron.py` FxRefreshError arm, chained via `__context__`). Capture is outside the inner try, so a Sentry failure cannot turn a good Frankfurter run into a failure path. |
| M-2 alarm read raw stored values | RESOLVED | `fx_rates.py:545-552`: every stored row in the read-back window must be finite and inside `FX_EURUSD_MIN..MAX` before `rate_for_day(yesterday)`; `is_finite()` first so NaN never reaches the ordering compare. Ordered after the mismatch check, before the alarm. Detail carries the date, never the value. |
| M-3 differing row pages ~7 nights then quiet | RESOLVED (as decided) | `fx_rates.py:365` `ignore_duplicates=False` (verified in the installed postgrest: `merge-duplicates`). `benchmark_prices` has no trigger; the service role bypasses the UPDATE policy. A differing row is now repaired by the next run. See M-R2-1 for what the overwrite lost. |

## New: overwrite and read-back

A lost write cannot read green under overwrite. The read-back (`:534`) compares every fetched date against the stored value. A dropped or no-op write leaves the old value, which either differs (mismatch 500) or equals the source (nothing was lost). `test_a_write_the_table_did_not_keep_is_never_a_200` and `..._overwritten_pages_and_keeps_its_value` pin both. Concurrent double-fire is idempotent. Only `date, symbol, close_price` are sent, so merge touches no other column.

## MEDIUM

### M-R2-1 The overwrite leaves no trace: a changed stored rate (history rewritten) is silent

- Where: `analytics-service/services/fx_rates.py:514` (`write_eur_fixings`) with the read at `:525` happening AFTER the write.
- Evidence: the pre-write stored values for the lookback window (`newest_before - 7` days) are never read. Before the fix, a source value that differed from a stored one paged (`read_back_mismatch`); after it, the stored row is replaced with no log, no count and no capture. The orchestrator decision (overwrite) is not in question; what is lost is the only cross-source / revision signal the job had. Two cases that now pass unseen as a green 200: (a) an in-range wrong value from a source (the plausibility gate is 0.5..2.5, so a bad but plausible number passes) silently rewrites up to 7 days of good history, and (b) a Frankfurter night rewrites ECB rows with Frankfurter's value (the REVIEW-FIX note records this consequence as accepted, but nothing records that it happened). If the two sources ever differ by rounding, the stored value would flip nightly with no trace.
- Impact: stored EUR rates feed money conversions (Phase 291/296). A rate that changed after a conversion consumed it cannot be reconstructed from logs; the job reports `points` (fetched count), not rows changed.
- Minimal fix: in `refresh_eur_fixings`, before `write_eur_fixings`, read `read_stored_eur_rows(since=min(fetched.fixings))` (one extra read inside the 20 s DB budget; a failure is `store_read_failed`-style named) and count dates where the stored value exists and differs. If the count is above 0: `logger.warning("fx_rates: %d stored fixing(s) replaced by the %s value (first %s)", n, fetched.source, first)` and `sentry_sdk.capture_message(...)` at warning level, dates and counts only. No change to the 200.

## LOW (recorded, not for a fixer round)

### L-R2-1 `stored_row_unusable` on a row the source never returns cannot self-heal and goes quiet when the window slides
- `fx_rates.py:545-552`. An unusable row on a date the source does not answer (an ECB-empty day stored as 0) is not overwritten, pages for the lookback span, then falls out of `since` and the nightly is green again. Consumers still raise on it (`read_eur_fixings`), so it is loud downstream, not silent. The detail names the date but gives no repair hint.

### L-R2-2 A Frankfurter-only backfill year now overwrites ECB-proven rows
- `backfill_eur_fixings.py:~228` (write) with `unproven_years`. Previously insert-only could not damage a proven row. It still exits 1 ("NOT PROVEN") and a rerun with the ECB restores the values, so it is loud.

### L-R2-3 The M-1 capture carries no tag, so it is only as findable as the exception type
- `fx_rates.py:318`. The event is an `FxSourceError` / `HTTPError` / `TimeoutError` with no FX tag or fingerprint (the route's captures are untagged too, so this is parity). An ECB that times out often (4 to 40 s measured, 55 s bound) will produce routine events.

## Checked and found sound

- Backfill FAIL paths: `conflicts` returns 1 at `:224` before any write (dry-run returns earlier, so it is unaffected); the old late block is gone with no dead reference. `extra` (`:253`, `:286`) sets `failed`, suppresses the `ok:` line, excludes only years that already carry their own FAIL line, and bounds on `d <= today`. A stored row dated in the future is not examined (not reachable from the writer). Every `FAIL` and `NOT PROVEN` path returns 1; `_read_range` raises on a None count; an unhandled exception is a non-zero exit.
- `stored_row_unusable` arm: mapped by the generic `FxRefreshError` handler to 500 `FX_REFRESH_FAILED` with a Sentry capture (never 503); S-33 row updated to nine arms; the detail carries a date only.
- No `except` was added or widened in the diff; the Sentry call cannot raise into the chain in practice.
