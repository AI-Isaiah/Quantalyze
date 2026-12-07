---
phase: 262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored
fixed_at: 2026-11-28T00:00:00Z
review_path: .planning/phases/262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored/262-REVIEW.md
iteration: 1
findings_in_scope: 2
fixed: 2
skipped: 0
status: all_fixed
---

# Phase 262: Code Review Fix Report

**Fixed at:** 2026-11-28
**Source review:** 262-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 2 (WR-01, WR-02), plus the docstring correction from the brief
- Fixed: 2
- Skipped: 0

Verification ran in the dedicated review-fix checkout (branch `gsd/phase-okx-reach`), not a hand-rolled
sub-worktree. The checkout has no `.venv`, so pytest and mypy ran from `analytics-service/` with the
interpreter of the main checkout's venv; `services` imported from this checkout (confirmed by
`services.__file__`).

## Fixed Issues

### WR-01: the derive deleted the stored row of a first mark day older than the reach

**Files modified:** `analytics-service/services/job_worker.py`, `analytics-service/tests/test_okx_reach_guard.py`
**Commits:** `c8800ea4b` (first fix, the clamp), `a062d9009` (refinement, the one that stands)
**Status:** fixed: requires human verification (a logic fix)

**Applied fix, and a deviation from the suggested one.** The review suggested clamping `_span_start`
to the reach on OKX. I applied that first (`c8800ea4b`) and the existing
`tests/test_nav_marks_derive_apply.py::test_a_stale_realized_row_inside_the_marked_span_is_deleted`
went RED: with the whole span older than the reach, a stale realized-basis row on a marked-era GAP day
(D-05: a day a mark's return covers must carry no row) was no longer deleted. In production the same
thing would happen for any gap day in the marked era older than 93 days, leaving a row that
double-counts the gap the next mark's return already covers. So the clamp over-reached.

The row that has to be kept is only the first mark day: it carries no return row once the reach starts
the input after it, and `covered_from` is the only thing that pulls the span back onto it. `a062d9009`
removes the clamp and instead leaves `covered_from` out of `_span_named` on OKX when it is older than
`_okx_bills_reach_day(_now_utc)` (the last mark day is still named). The marks still state every later
day, and the span still starts at the first stated day, so a gap day older than the reach is still
reconciled. `covered_from` is a plain string compare of ISO days. Key mode and the switched path go
through the same persist block.

Trade-off, stated plainly: the delete span may now begin at the day AFTER the first mark even when that
day is older than the reach (the marks state those days, so they are in the payload). The marked arm
asserts that no delete names the first mark day, not that every delete is at or after the reach.
Please confirm this reading of D-05 against "never delete a day older than the reach".

**RED before the fix (arm added on unmodified production code, `red-wr01.txt`):**

```
E       AssertionError: assert None == 0.0123
E        +  where None = <built-in method get of dict object at 0x...>(('strat-1', '2026-08-20'))
FAILED tests/test_okx_reach_guard.py::TestMarkedDeriveKeepsTheFirstMarkRow::test_a_stored_first_mark_row_older_than_the_reach_survives
1 failed, 8 deselected in 6.89s
```

**GREEN:** `tests/test_okx_reach_guard.py`: `9 passed` after the clamp; `12 passed` on the final tree.

**PROOF-01 on the final guard (the `covered_from` condition replaced by `if True:` from byte backup
`job_worker.py.n7`):**

```
E       AssertionError: assert None == 0.0123
FAILED tests/test_okx_reach_guard.py::TestMarkedDeriveKeepsTheFirstMarkRow::test_a_stored_first_mark_row_older_than_the_reach_survives
1 failed, 11 passed in 5.05s
```

Restored with `cp` from the backup; `cmp` printed nothing (silent). GREEN: `12 passed in 4.98s`.

**The new arm** (`TestMarkedDeriveKeepsTheFirstMarkRow`): marks every day from today-100, a stored row on
the first mark day and one on a tiny-base day (marks collapse from 100,000 to 100 at today-50, so the
following days are absent from the payload and the reconcile must delete them). It asserts the first
mark row survives, the tiny-day row is gone (a delete DID run), `delete_bounds` is non-empty, no
delete bound or `in` list names the first mark day.

### WR-02: nothing pinned the reach day, and the delete-bound assertions were vacuous

**Files modified:** `analytics-service/tests/test_okx_reach_guard.py`
**Commit:** `3ec1c172b` (adjusted by `a062d9009` for the marked arm's bound, see WR-01)

**Applied fix.**
- (a) `TestOkxBillsReachDay`: literal oracle, 2026-11-28 05:30Z -> `2026-08-27`, 23:59:59Z -> `2026-08-27`,
  2026-11-29 00:00:00Z -> `2026-08-28`.
- (b) `_old_funding_inputs` gains funding at today-94; both the non-switched arm and the switched derive
  arm now carry a record on that day (non-switched: a stored row asserted unchanged; switched: funding
  at today-94 plus the existing today-100, with the harness's no-write-before-the-reach assertion).
  Midnight-safe: a midnight can only move the derive's reach later.
- (c) The vacuous `is None or` / `filters.get("gte:date", reach)` bound checks are gone. The non-switched
  dense arm issues no delete, so its loop moved to the marked arm above, which forces one. The switched
  derive arm drops the BTC close of day -10, so that day is withheld and the reconcile deletes it; the
  arm now asserts `csv_deletes` is non-empty and `filters["gte:date"] >= reach` with a non-empty
  `in:date` list.

**PROOF-01 (`_okx_bills_reach_day` returning `OKX_BILLS_REACH_DAYS + 1`, from byte backup
`job_worker.py.final`, final tree):**

```
E       AssertionError: assert -1.0019538099293622e-05 == (0.0123 + 1)
E       AssertionError: ['2026-08-26']
E       assert False
E       AssertionError: assert '2026-08-26' == '2026-08-27'
E       AssertionError: assert '2026-08-26' == '2026-08-27'
E       AssertionError: assert '2026-08-27' == '2026-08-28'
FAILED ...TestNonSwitchedDeriveKeepsPreReachRows::test_a_stored_row_older_than_the_bills_reach_survives_an_okx_derive
FAILED ...TestSwitchedDeriveKeepsPreReachRows::test_pre_reach_usd_funding_writes_no_row_before_the_reach
FAILED ...TestOkxBillsReachDay::test_the_reach_is_the_utc_day_93_days_back[now0-2026-08-27]
FAILED ...TestOkxBillsReachDay::test_the_reach_is_the_utc_day_93_days_back[now1-2026-08-27]
FAILED ...TestOkxBillsReachDay::test_the_reach_is_the_utc_day_93_days_back[now2-2026-08-28]
5 failed, 7 passed in 5.11s
```

Both derive arms and all three literal cases go RED (the review's scratch run was `8 passed`). With the
first, clamp, version of WR-01 in place the marked arm went RED too (6 failed); it is not sensitive to
this neuter under the refined fix, which is correct, since it pins a different guard. Restored with `cp`;
`cmp` silent. GREEN: `12 passed`.

### Docstring: `_okx_bills_reach_day`

**Files modified:** `analytics-service/services/job_worker.py`
**Commit:** `b478aca2f`
**Applied fix:** the sentence "the reconcile then keeps that day's stored row" now says it holds only
when that day has no realized bill; with one, the day is written without its funding (a one-day funding
delta). The direction rationale (erring late is right, an early reach rebuilds an unseen day from
funding alone) is kept.

## Verification

- `tests/test_okx_reach_guard.py`, `test_nav_marks_derive_apply.py`, `test_okx_unit_switch_derive.py`,
  `test_unit_switch_series.py`, `test_derive_broker_dailies_dualmode.py`, `test_dailies_writer_no_hole.py`,
  `test_tradesync_legacy_merge.py`, `test_nav_marks_reads.py` together: `305 passed`.
- `test_okx_reach_guard.py` alone: `12 passed` (8 before; 4 new arms: the marked arm and three literal
  helper cases).
- mypy strict, the CI command: `Success: no issues found in 151 source files`.

## Skipped Issues

None.

---

_Fixed: 2026-11-28_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_

## Round 2 fixes (orchestrator, 2026-11-28)

R2-01 and R2-02 (262-REVIEW.md, Round 2) are fixed with the reviewer's proposed shape: on OKX, a `covered_from` on or before the bills reach (`_okx_bills_reach_day(_utc_now())`) is replaced in the named span by the day after it, capped at the last mark day, so the first mark's stored row is never named while the gap days the next mark owns stay inside the span (D-05).

- New arms `TestNightlyFirstMarkRow` (reach + 7, reach + 1, reach-day first mark; stale gap row after an old first mark).
- On the pre-R2 code (byte backup): `2 failed, 2 passed, 12 deselected` (the reach-day arm and the gap-row arm).
- Neuter (condition forced false, from a byte backup): `5 failed, 11 passed`. Restored with `cp`, `cmp` silent.
- GREEN: `tests/test_okx_reach_guard.py` 16 passed; with test_tiny_base_reconcile, test_nav_marks_derive_apply, test_okx_unit_switch_derive, test_unit_switch_series, test_derive_broker_dailies_dualmode, test_dailies_writer_no_hole and test_job_worker: `408 passed, 1 skipped`. mypy strict clean.

**Known limit, routed to a later plan of this phase (deadline: the reach reaches the earliest OKX mark, 2026-10-26, on about 2027-01-27):** the sparse case. When the reach-day has no bill or funding record and the first mark lies inside the reach with no input day before it, the first mark's row is still deleted (before Phase 262, pre-reach funding gave it a base). Keying on "no input before the first mark" breaks the GC1-01 leading-edge rule, so it needs its own design (candidate: an explicit zero record on the reach day, since the walk saw that day).
