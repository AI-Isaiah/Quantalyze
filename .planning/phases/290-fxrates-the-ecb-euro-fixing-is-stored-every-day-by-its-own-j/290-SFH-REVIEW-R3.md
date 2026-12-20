SUMMARY: 0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW (silent-failure-hunter round 3, Phase 290 FXRATES, commit 5624d8d7f, read-only)

# Phase 290 FXRATES - silent-failure review, round 3

Scope: `git show 5624d8d7f` (fx_rates.py, backfill_eur_fixings.py, tests). Re-ran `pytest tests/test_fx_refresh.py tests/test_fx_sources.py tests/test_backfill_eur_fixings.py`: 83 passed.

## M-R2-1: RESOLVED

- Nightly ECB path (`fx_rates.py` `refresh_eur_fixings` -> `_trace_ecb_overwrite`): runs BEFORE the write, reads `read_stored_eur_rows(since=min, until=max)` of the fetched window, counts dates where a stored value exists and differs, and on any change emits `logger.warning` plus `sentry_sdk.capture_message(level="warning")` once, with count, source and first date and no rate. Equal rows (the normal nightly case) stay quiet. Pinned both ways by `test_an_ecb_overwrite_that_changes_a_stored_value_is_traced_once_without_a_rate` and `test_an_ecb_answer_equal_to_the_stored_rows_leaves_no_trace`.
- Pre-read failure is not swallowed: `FxFixingsReadError` becomes `FxRefreshError("store_read_failed")`, so a 500 with a Sentry capture from the route. Any other exception type from the pre-read is not caught here and reaches the route's unexpected arm (also 500 and captured). `read_stored_eur_rows` already converts every read or parse failure into `FxFixingsReadError`, so an unparseable stored row blocks the run loudly; the post-write read-back would have failed the same way before this commit, so no regression.
- Frankfurter path: `ignore_duplicates=True`, so a differing stored row is never replaced and the existing read-back raises `read_back_mismatch` (500, names the source, captured by the route). No way for Frankfurter to change a stored value with a green 200. Pinned by `test_a_frankfurter_night_never_replaces_a_stored_ecb_value` and `test_only_the_ecb_overwrites_a_stored_row`.
- Changed-value coverage: the trace window equals the written window (`min..max` of the fixings), so every row the ECB write can replace is compared. The comparison uses the same `Decimal` values as the read-back. No path found where a changed stored value reaches a 200 without a warning.
- The 200 body is unchanged; the ECB-failure capture (M-1) and `stored_row_unusable` (M-2) are untouched by this commit.

## Backfill exit codes

- ECB windows written with `overwrite=True`, Frankfurter windows with `overwrite=False`; the proof compares every `merged` value to the stored row. A Frankfurter value that disagrees with a stored row leaves the stored value, so `mismatched` is non-empty and the script returns 1 ("FAIL: ... stored with another value"). A dropped insert-only write shows as `missing` and returns 1. Any Frankfurter window also lands in `unproven_years`, which returns 1 independently. No path turns green on a Frankfurter disagreement. `conflicts` still returns 1 before any write. Two-call write order (ECB then Frankfurter) is covered by a single `except Exception` that returns 1.

## MEDIUM+

None.

## LOW (recorded, not for a fixer round)

### L-R3-1 Backfill ECB overwrite leaves no changed-row trace
`backfill_eur_fixings.py` write step. An operator-run ECB window replacing a stored value that differs (for example a row a Frankfurter night inserted) prints only before/after row counts and then `ok:`, not a changed count. One-time, interactive script, and the ECB is the authoritative writer, so this is a visibility gap, not a hidden failure. A `pre-read and print "replaced=N"` line would close it if wanted.

### L-R3-2 The overwrite warning is emitted before the write
`fx_rates.py` `_trace_ecb_overwrite` says "replaced" before the write has happened. If the write then fails (`write_failed` 500) the warning is slightly early; the 500 is itself captured, so nothing is hidden.
