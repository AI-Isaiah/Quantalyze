---
phase: 290-fxrates
round: 3
reviewed: 2026-12-20T09:00:00Z
reviewed_at_sha: 8d4722e6a1c706a9e360c1df06f66d3a0f30a5c1
fix_commit: 5624d8d7f6574d97684182c360c9aa99d365f2c8
depth: standard
diff_range: 5624d8d7f^..5624d8d7f
files_reviewed: 6
files_reviewed_list:
  - analytics-service/services/fx_rates.py
  - analytics-service/scripts/backfill_eur_fixings.py
  - analytics-service/tests/test_fx_refresh.py
  - analytics-service/tests/test_backfill_eur_fixings.py
  - analytics-service/docs/STATUS_CONTRACT.md
  - src/lib/resilient-fetch.ts
findings:
  critical: 0
  warning: 0
  info: 0
  total: 0
  necessity: 0
status: clean
---

# Phase 290: Code Review Report, Round 3

**Reviewed:** 2026-12-20T09:00:00Z
**Depth:** standard. The write path was traced from `refresh_eur_fixings` and the backfill `main` down to the upsert and the `FakeFxStore` the tests run against.
**Files Reviewed:** 6. These are the files of fix commit `5624d8d7f`. `git diff 5624d8d7f..HEAD -- analytics-service src` is empty, so HEAD `8d4722e6` runs the same source as the fix.
**Status:** clean. There is no new MEDIUM or higher.

## Summary

Round 3 had two parts:
1. Check that R2-WR-01 (REVIEW round 2) and M-R2-1 (SFH round 2) are resolved.
2. Review commit `5624d8d7f` for new defects at MEDIUM or above.

**Verdict:** both findings are resolved, and the commit introduces no new MEDIUM+ defect. Per the brief, LOW/INFO items and earlier-round items are not raised. The sub-MEDIUM observations are recorded under "Checked and found sound" with the reason each stays below MEDIUM, so nobody has to re-derive them.

**Measured at HEAD `8d4722e6`:**
- The five FX pytest files (`test_fx_rates`, `test_fx_refresh`, `test_fx_sources`, `test_fx_refresh_seam_margin`, `test_backfill_eur_fixings`) ran from `analytics-service/` with system Python: **105 passed** (98 in round 2).
- `git status --porcelain analytics-service src` was empty afterwards. No source file was modified.

**Necessity:** `necessity-review.md` was read. No finding qualifies. The new pre-write read and the per-source write mode both act on store and network data, which are trust boundaries.

## R2-WR-01 and M-R2-1: resolution

| ID | Verdict | Evidence |
|---|---|---|
| R2-WR-01 (a Frankfurter fallback night overwrites a stored ECB value, answers 200, and the oldest-edge date is never repaired) | **Resolved** | `services/fx_rates.py:542` sets `overwrite = fetched.source == "ecb"`. `:547` passes it to the writer, and `:370` upserts with `ignore_duplicates=not overwrite`, so Frankfurter is insert-only. On a Frankfurter night with a differing stored row, the stored value stays and the read-back compare at `:567` fires `read_back_mismatch` naming `frankfurter` and the first date. `test_a_frankfurter_night_never_replaces_a_stored_ecb_value` reproduces round 2's own probe (04-02 = 1.0889 stored, Frankfurter 1.15) and asserts the 500, the detail, the kept value and the two captures. `test_only_the_ecb_overwrites_a_stored_row` pins `ignore_duplicates: True` on the Frankfurter path. The backfill writes ECB windows with `overwrite=True` and Frankfurter windows with `overwrite=False` (`scripts/backfill_eur_fixings.py:237-238`), and `test_a_frankfurter_window_never_overwrites_a_stored_row` pins it as `[False, True]`, the stored value kept, `mismatched=1` and exit 1. All three callers of the keyword-only `overwrite` were updated (grep: `fx_rates.py:547`, `backfill:237`, `backfill:238`), so a missed caller would be a TypeError, not a silent default. |
| M-R2-1 (an overwrite that changes a stored rate leaves no trace) | **Resolved for the nightly job** | `_trace_ecb_overwrite` (`fx_rates.py:494`) runs only on an ECB answer (`:543-544`) and before the write. It reads `read_stored_eur_rows(since=min, until=max)` over the fetched dates, counts dates whose stored value exists and differs, and, if the count is above 0, emits one `logger.warning` and one `sentry_sdk.capture_message(..., level="warning")`. The 200 is unchanged. A failed pre-read is a named `store_read_failed` 500 raised before any write, so S-33 stays at nine arms. Tests: `..._traced_once_without_a_rate` (one capture, count, source, first date, the same text logged, no rate in any capture or log line), `..._equal_to_the_stored_rows_leaves_no_trace` (the normal nightly case is silent), and `test_the_pre_write_read_failing_is_a_named_500_and_writes_nothing` (`upserts == []`, table unchanged). The backfill's own ECB overwrite is not traced. See the ruling below on why that stays below MEDIUM. |

## New defects at MEDIUM or above in `5624d8d7f`

None. Each concern named in the brief was traced:

- **The pre-read racing the write.**
  - Two ECB runs at once (a double fire, or a seam retry overlapping a run still in its `db_execute` thread): both write the same ECB values. At worst the warning is sent twice, or only by the first run. Either way at least one run traces it.
  - An ECB run and a Frankfurter run at once: Frankfurter could insert date D between the ECB's pre-read and its write, and the ECB would then overwrite D untraced. But the Frankfurter run's own read-back at `:567` would then see the ECB value instead of its own and answer 500 `read_back_mismatch`. So the change is never silent, and the stored value is the ECB's. This is not a defect.
- **Select ordering in the tests (`fail_select_n=3`).** `FakeFxStore` counts one select per `execute()` (`tests/fx_fakes.py:141-145`). `paginated_select` makes one `range().execute()` per page (`services/db.py:522`), and every read here fits in one page. So on the ECB path the selects are: 1 = newest probe, 2 = pre-write read, 3 = read-back. The test cannot pass by accident. If the numbering shifted onto the pre-read, the detail would read "FX refresh failed: reading the stored EUR fixings before the write", not the `FX refresh unverified` prefix that `test_read_back_failed_is_told_apart_from_a_failed_newest_read` asserts. The pre-write test asserts that pre-write text and `upserts == []`. All three `fail_select_n` uses (`test_fx_refresh.py:405`, `:437`, `:497`) are on the ECB path, and the Frankfurter path has no pre-read whose numbering could drift.
- **The backfill's per-source split mis-ordering ECB and Frankfurter windows for the same year.** Each year is fetched once and answered by exactly one source (`_fetch_window`, `backfill:146-164`). So two windows can share a date only at a year boundary: a Frankfurter carry row up to `FX_MAX_CARRY_DAYS` before 1 January, bounded by `_require_in_window` (`fx_rates.py:221-231`).
  - If the two values differ, the conflict gate at `backfill:228-233` refuses before any write.
  - If they are equal, the ECB write runs first with overwrite (`:237`), and the Frankfurter insert of the same value is a no-op (`:238`).
  - Either order would give the same stored value. An empty `ecb_rows` (all windows Frankfurter) makes zero upserts, because the chunk loop does not run (`fx_rates.py:363`).
- **An ECB revision still being caught by the read-back.** With overwrite, the read-back sees the value just written, so a real revision is a traced 200, not a mismatch. That is the intended split. The read-back still catches a write the table did not keep: `drop_writes` drives `test_a_write_the_table_did_not_keep_is_never_a_200` and `..._did_not_overwrite_pages_and_keeps_its_value` to `read_back_mismatch`, and both pass at HEAD.
- **The trace text leaking a rate.** The text is built only from `len(changed)` and `changed[0].isoformat()` (`fx_rates.py:506-509`). `capture_message` carries no frame locals, because `sentry_init.py:422` sets `include_local_variables=False`. The pre-read's own error path logs only a type name (`read_stored_eur_rows`). The test checks every capture and log line against every fixture rate string plus the seeded `1.0777`.
- **Decimal compare.** `stored[d] != v` compares `Decimal(str(close_price))` with the parsed source Decimal. Decimal equality is numeric (`1.0889 == 1.08890`), so a scale difference in the column cannot cause a false trace.
- **Empty fetch.** `min(fixings)` in the trace cannot meet an empty mapping. Both parsers raise "no observations" or "unexpected payload" on an empty answer (`fx_rates.py:143`, `:175`, `:190`), and the existing `since = min(fetched.fixings)` already relied on the same guarantee.

## Checked and ruled below MEDIUM (not raised, so not counted)

- **The backfill's ECB overwrite has no change trace.** `backfill:237` overwrites with ECB values directly, without `_trace_ecb_overwrite`. The proof at `:253` compares against the read-back taken after the write, and the `before` / `after` lines (`_fmt`, `:132-135`) print only count, oldest and newest. So a rerun that replaces stored history prints `mismatched=0` and exit 0 without naming the change (`test_an_ecb_window_overwrites_a_stored_row` pins exit 0). It stays below MEDIUM for three reasons:
  - The behaviour is not new in this commit. The backfill has overwritten since round 1, round 2's REVIEW prescribed exactly `overwrite=True` for ECB windows, and SFH round 2 recorded the backfill overwrite as L-R2-2.
  - The value written is always the ECB's own publication, the authority the nightly repair also converges to.
  - It is a one-time operator script whose stdout is watched.
  - If wanted (LOW): count the dates in `ecb_rows` whose pre-write stored value differs, and print a `replaced=N (first D)` line.
- **The warning is sent before the write lands.** If the write then fails or is not kept, the warning says "replaced" for a value that was not replaced. The same run still answers a named 500 (`write_failed` or `read_back_mismatch`), so this is LOW.

---

_Reviewed: 2026-12-20T09:00:00Z_
_Reviewer: Claude (gsd-code-reviewer), round 3_
_Depth: standard_
