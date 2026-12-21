SUMMARY: 0 CRITICAL, 0 HIGH, 3 MEDIUM, 5 LOW (silent-failure-hunter, Phase 290 FXRATES, diff cb1825722..HEAD, read-only)

# Phase 290 FXRATES - silent-failure review

Scope: analytics-service/services/fx_rates.py, routers/cron.py (fx_refresh), scripts/backfill_eur_fixings.py,
src/app/api/cron/refresh-fx/route.ts, analytics-client.ts (refreshFx), analytics-schemas.ts, resilient-fetch.ts rows,
vercel.json, and the fx tests. Python is 3.12 (Dockerfile), so `TimeoutError` is `asyncio.TimeoutError`.
The `benchmark_prices` table is `DECIMAL` (unbounded) with `PRIMARY KEY (date, symbol)`, so `on_conflict="symbol,date"`
is valid and there is no scale rounding between write and read-back.

No finding is a fabricated rate, a $1 fallback, a swallowed DB read, or a non-2xx that can read 2xx. The three MEDIUMs
are detection gaps (a real problem that stays green or goes quiet), not silent data loss.

## Checked and found sound (so the next reader does not redo it)

- Broad `except Exception` clauses all map to a named `FxRefreshError` / `FxFixingsReadError` / 500 `FX_REFRESH_FAILED`
  with the type name; none returns a default. fx_rates.py:390, 489, 505; cron.py generic arm; backfill.py:222.
- Fallback catch tuple `(FxSourceError, httpx.HTTPError, TimeoutError)` (fx_rates.py:301, 305) is narrow. Programming errors
  (`KeyError`, `TypeError`, `InvalidURL`, `StreamError`, `ValueError` outside the parsers) are NOT masked by Frankfurter; they reach
  the route's unexpected arm. `CancelledError` is a `BaseException` and is not caught by any `except Exception`.
- Failed DB reads raise: `read_stored_eur_rows` (fx_rates.py:362-394), `newest_stored_eur_date` (fx_rates.py:319-336, via the
  caller's wrap), `_read_range` in the backfill (count None raises). `{}` is returned only for a genuinely empty table.
- Read-back (fx_rates.py:524): `stored.get(d) != v` covers a lost write (absent -> None != v), an `ignore_duplicates` no-op on a
  differing existing row, and a short write. Decimal compare is numeric, not textual (`Decimal("1.1000") == Decimal("1.1")`),
  and PostgREST returns DECIMAL as a JSON number that round-trips through `str(float)`. No type-mismatch false green found.
- Status is 500, never 503, on every arm (cron.py), so the TS breaker cannot be tripped. Every arm calls
  `sentry_sdk.capture_exception`. The TS route has one catch arm, awaits `captureToSentry`, answers 502; the schema parse sits
  inside the `try`, so contract drift is a 502 with a capture (route.test.ts 389).
- Deadline path: the 85 s `wait_for` cancels the awaiting coroutine; a half-done write is reported 500, never 200. The wrong
  direction (success reported over a half-write) is not reachable.
- Backfill exit logic: every FAIL sets `failed`; NOT PROVEN also exits 1 and keeps the rows (insert-only); a write exception
  returns 1; any unhandled exception is a non-zero traceback.

## MEDIUM

### M-1 An ECB failure or ECB contract drift is masked by a green Frankfurter run, with a log line only
- Where: analytics-service/services/fx_rates.py:299-313 (chain), :302 (`logger.warning` only); route.ts:101-106 (source goes
  to `console.info` only); cron.py returns 200 with `source: "frankfurter"`.
- Evidence: `except (FxSourceError, ...)` at :301 treats "ecb: unexpected header", "ecb: unexpected series" and
  "ecb: unusable OBS_VALUE" the same as a timeout. Verified: a BOM-prefixed ECB body raises `FxSourceError("ecb: unexpected header")`.
  Those three are CONTRACT-DRIFT signals (orientation gate, plausibility gate), not transient outages. The fallback then
  returns 200, the nightly is green, and nothing reaches Sentry. If the ECB endpoint changes shape or is blocked from Railway,
  the job can run on Frankfurter for months with no page. A real source failure becomes a success.
- Impact: the "every refresh failure pages as FX" rule is met only for both-sources-down. The orientation/plausibility gate firing
  on the ECB (the exact event the gate exists to surface) is silent.
- Minimal fix: in `fetch_fixings_chain`, when the ECB fails, `sentry_sdk.capture_exception(ecb_exc)` (or `capture_message`
  at warning level with the type name) before trying Frankfurter, at least for `FxSourceError`. Alternatively have the TS route
  `captureToSentry` a warning when `result.source !== "ecb"`. No behavioural change to the 200.

### M-2 The yesterday alarm reads raw stored values, so a corrupt non-positive row dated yesterday reads green
- Where: fx_rates.py:515 (raw `read_stored_eur_rows`) and :534
  (`rate_for_day(yesterday, {d: float(v) ...})`).
- Evidence: verified `rate_for_day(date(2026,12,19), {date(2026,12,18): 0.0})` returns `FxRate(rate=0.0, ...)`, not None. The
  consumer path `read_eur_fixings` (:425-445) deliberately raises on such a row, but the refresh gate does not use it. The
  read-back only compares rows the source returned; a bad row on a date the source did not return (an ECB-empty day, or a row
  newer than anything the source answers) is never examined, and then satisfies the alarm.
- Impact: the alarm certifies "yesterday has a rate" for a rate of 0 or a NaN-shaped value, while every consumer (291/296) will
  raise on it. Low probability (the writer cannot produce it), but it is exactly the "green while a day is bad" case asked about.
- Minimal fix: build the alarm mapping with the same guard `read_eur_fixings` uses: for each stored row apply
  `usable_price(float(v))` and raise `FxRefreshError("read_back_mismatch", ...)` (naming only the date) on `None`.

### M-3 A differing stored row pages for about 7 nights, then goes quiet while the wrong value stays
- Where: fx_rates.py:499 (`start = newest_before - FX_REFRESH_LOOKBACK_DAYS`) and :524 (mismatch check limited to fetched dates).
- Evidence: the insert-only upsert (`ignore_duplicates=True`, :355) never repairs a row, and the read-back only compares dates
  inside the fetch window. A row that differs from the ECB (an ECB correction, or a Frankfurter fallback value written first)
  yields `read_back_mismatch` 500 every night until the date falls out of the 7-day lookback, then the job is green again with the
  wrong rate still stored. There is no repair path in code and no note in the 500 detail telling the operator one is needed.
- Impact: a EUR/USD value that is wrong for one day silently feeds Phase 291/296 conversions after the alarm stops.
- Minimal fix: no code needed beyond (a) putting the manual repair step (UPDATE of that one row after confirming the ECB value)
  in the runbook and naming it in the `read_back_mismatch` detail ("repair the stored row by hand"), and (b) booking that the
  alarm expires with the window. If the founder wants it closed in code: when a mismatch is found, also keep the mismatch
  failing until the stored value equals the source (a nightly re-check of older mismatches) - larger, probably not worth it.

## LOW (recorded, not for a fixer round)

### L-1 Duplicate TIME_PERIOD rows silently resolve last-wins
- fx_rates.py:172 `fixings[day] = value`. Verified: two rows for 2026-12-18 (1.10, 1.20) parse to `{2026-12-18: 1.20}` with no error.
  An ECB answer carrying two values for one day should fail the source (like the backfill's cross-window `conflicts`). Fix: raise
  `FxSourceError("ecb: duplicate TIME_PERIOD")` if `day in fixings or day in empty_days`. Same in parse_frankfurter_json:213.

### L-2 Source failures are named by exception type only, so a 404 and a 503 look identical
- fx_rates.py:312 (`ecb HTTPStatusError, frankfurter HTTPStatusError`), backfill.py:154/160. Add the status code (a count, so
  within the log rule) for `httpx.HTTPStatusError`: `exc.response.status_code`. Diagnosability only.

### L-3 `except Exception` around newest-read and write labels programming errors as store failures
- fx_rates.py:489, 505. A `ValueError` from `date.fromisoformat` in `newest_stored_eur_date` surfaces as "reading the newest stored
  EUR fixing raised ValueError". Still loud and named by type, so not silent; just imprecise. No change needed.

### L-4 A limiter 429 skips the day's refresh with no Sentry capture
- route.ts:83-95 captures only the misconfigured (503) case. A 429 (20/min/IP, identifier fixed) is non-2xx so the cron run
  shows red, and the next night's window starts at the newest stored fixing so it self-heals; the 4-day rule pages if it persists.
  Acceptable; noted because "every failure with a Sentry capture" is read literally.

### L-5 A wiped EUR history is indistinguishable from "never backfilled"
- fx_rates.py:496-497. With zero EUR rows the job fetches 14 days and answers 200. A truncated table is green until a consumer
  asks for an older day, where `rate_for_day` returns None (named, so not a fabricated rate). Optional: log/capture a warning when
  `newest_before is None` after the backfill has run (founder's call; no code needed before the backfill is run).

## Informational (no action)

- Zombie DB thread after the 85 s deadline: `db_execute` runs in a thread pool, `wait_for` cannot stop an in-flight write, so
  rows may land after the 500. This errs on the safe side (failure reported, data real and equal to the source); next night's
  read-back sees it as already stored.
- Sentry events carry the `__cause__` chain (httpx messages can include the public ECB/Frankfurter URL; postgrest messages are
  scrubbed by `sentry_init._redact_before_send`). The "no URL" rule is met for logs and the 500 detail, not literally for the
  Sentry chain. No secret is involved.
- `points` in the 200 is the fetched-row count, not new rows, so a night that stored nothing new still answers 200 (correct under
  the carry rule, and the alarm is the 4-day check).

## Tests: gaps that matter for the findings above

- No test makes the ECB fail on a CONTRACT error (wrong series / bad header / implausible value) and asserts a Sentry capture;
  test_fx_refresh.py:236 covers only the ECB timeout fallback (M-1).
- No test seeds a non-positive stored row for yesterday and asserts the refresh refuses (M-2).
- No test for a duplicate TIME_PERIOD row (L-1).
