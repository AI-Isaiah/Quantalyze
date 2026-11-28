---
phase: 262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored
fixed_at: 2026-11-28T00:00:00Z
review_path: .planning/phases/262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored/262-REVIEW-0304.md
iteration: 1
findings_in_scope: 3
fixed: 3
skipped: 0
status: all_fixed
---

# Phase 262: Code Review Fix Report, plans 03 and 04

**Source review:** 262-REVIEW-0304.md (MD-01) plus two silent-failure-hunter MEDIUMs against plan 03.
**Where verification ran:** the dedicated checkout on branch `gsd/phase-okx-reach` (no sub-worktree).
pytest and mypy used the main checkout's venv interpreter from `analytics-service/`; `services` imported
from this checkout. For TypeScript, `node_modules` was symlinked from the main checkout for the run and
removed afterwards; it is not tracked.

## Fixed Issues

### MD-01: the mark-gap note printed the whole-record gap days inside a selected range

**Files modified:** `src/app/factsheet/[id]/v2/MetricsColumn.tsx`, `src/app/factsheet/[id]/v2/FactsheetView.mark-gap.test.tsx`
**Commit:** 499cd3b78
**Applied fix:** when a range is selected only the gap days within `[scope.start, scope.end]` reach
`markGapKpiNote`, and the note is not drawn when none remain. The malformed/unavailable branch is untouched.
Three arms (payload A, 730 days ending 2026-04-30, gap days 04-20..04-22): range holding none draws no note;
range holding two names exactly those two with count 2; the full range still names all three.
Status: fixed (the logic is a range filter; no human check needed beyond the three arms).

PROOF-01 (neuter `(d) => !selected || (d >= scope.start && d <= scope.end)` to `(d) => true || (...)`, from a
byte backup):

```
 × a range holding none of the gap days draws no note
 × a range holding some of the gap days names only those, with their count
AssertionError: a range with no gap day still printed the whole-record note: expected <p ...(2)></p> to be null
AssertionError: expected 'No daily return for 3 days: Apr 20, 2…' to be 'No daily return for 2 days: Apr 20, 2…'
Tests  2 failed | 14 passed (16)
```

Restored with `cp`, `cmp` silent, then `Tests  16 passed (16)`. The full-range arm stays green under the
neuter by design (it is the guard that the fix did not drop the full-record note).

Other readings: `npx tsc --noEmit` clean (no output); `npm run lint` exit 0; vitest over
`MetricsColumn*`, `FactsheetView.mark-gap`, `mark-gap-days.test.ts`: 26 files, 422 tests passed.

### Silent-failure MEDIUM-1: an OKX retry with an untrustworthy read recorded a refusal for a stored day

**Files modified:** `analytics-service/services/job_worker.py`
**Commit:** 1d9d5ce86 (with MEDIUM-2's arms, see below)
**Applied fix:** in `_write_nav_mark_for_this_derive`, when `build_mark_read` returns a token and the venue
is OKX, read the stored mark for `mark_day_for(_mark_read_at)` through `db_execute(read_stored_mark(...))`;
if a row exists, clear the key's refusal row and return `(stored, None)`, as the W3 branch does. Bybit and
Binance were already covered by W3; the other venues are unchanged (see "Not fixed").
Status: fixed: requires human verification (a state-handling condition; the retry arm pins it).

### Silent-failure MEDIUM-2: no test for the retry-after-early-write shapes

**Files modified:** `analytics-service/tests/test_nav_mark_before_refusal.py`
**Commit:** 1d9d5ce86 (one commit for MEDIUM-1 and MEDIUM-2: the arms share the helper change that seeds a
stored row and makes the writer spy write-once, and they were not separable without an interactive stage)
**Applied fix:** `_derive_okx_like` gained `stored_mark` (seeds the closed day's row; the spy is write-once
like the real writer) and `write_raises`; key mode no longer routes `csv_daily_returns`. New class
`TestARetryAfterTheEarlyWriteKeepsTheStoredMark`:
(a) OKX key-mode, stored row + `balance_error` read: DONE, no refusal recorded, no writer call, epilogue
carries `nav_mark` with the stored nav and no `nav_mark_refusal`;
(b) stored row + good read: one writer call (the early one), the stored row is the echoed mark and the db row
is unchanged;
(c) writer raising on the early write: the job raises it (the code's contract: a database error bubbles and
the worker retries; it is not swallowed into a DONE derive).
Module docstring PROOF-01 table gained rows N3-N5.

PROOF-01 readings (each neuter alone, from a byte backup of `services/job_worker.py`, restored with `cp`,
`cmp` silent each time):

| neuter | RED arms |
|--------|----------|
| N3: `... and venue == "okx" and False:` (fix off) | `test_an_untrustworthy_retry_read_records_no_refusal_and_returns_the_stored_mark`, `1 failed, 11 passed` |
| N4: tail guard `if not _nav_mark_written_early:` to `if True:` | `TestOneWritePerDerive::test_a_clean_derive_writes_the_mark_once`, `::test_a_refused_mark_is_recorded_once`, `TestARetryAfter...::test_a_good_retry_read_leaves_the_stored_row_as_the_mark`, `3 failed, 9 passed` |
| N5: early write wrapped in `try/except Exception: pass` | `test_a_database_error_on_the_early_write_is_not_swallowed`, `1 failed, 11 passed` |

Restored: `12 passed in 4.94s`.

## Verification

- `tests/test_nav_mark_before_refusal.py` (12), `test_nav_marks_derive_apply.py`, `test_nav_marks_writer.py`,
  `test_nav_marks_reads.py`, `test_derive_broker_dailies_dualmode.py`, `test_okx_reach_guard.py`:
  `239 passed`.
- Wider: every `tests/` file matching `nav_mark|okx|job_worker`: `2190 passed, 3 skipped`.
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py
  main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 151 source files`.
- `test_metrics.py` and `test_qstats_gate.py` not run (quantstats 0.0.81 in the venv vs the 0.0.86 pin).

## Not fixed

- The refused-mark retry shape for Deribit, MT5 and sFOX: those venues write the mark once at the shared
  tail with no early write, so the "stored by an earlier attempt of the same day" state arises only if an
  earlier attempt reached the tail, in which case it did not refuse. Not touched (outside the finding, and
  the existing mock harnesses for them have no stored-mark reader).
- The LOW item in 262-REVIEW-0304.md about a builtin `TimeoutError` surfacing from the early write stays
  recorded in the review only, per the repo rule. Its other LOW (a same-day retry refused after a stored
  mark) is the shape MEDIUM-1 fixes for OKX; Bybit and Binance are covered by W3.

---

_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
