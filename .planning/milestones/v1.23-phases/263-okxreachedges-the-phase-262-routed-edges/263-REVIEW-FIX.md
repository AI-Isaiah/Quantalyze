---
phase: 263
fixed_at: 2026-12-01
review_path: .planning/phases/263-okxreachedges-the-phase-262-routed-edges/263-REVIEW.md
iteration: 1
findings_in_scope: 1
fixed: 1
skipped: 0
status: all_fixed
---

# Phase 263: Code Review Fix Report

## Fix round 1

Scope: WR-01 only (MEDIUM, data integrity). Every other finding in 263-REVIEW.md is LOW or INFO and was left unfixed.

### WR-01: the zero lead overwrote stored returns on days the archive no longer serves

**Status:** fixed: requires human verification (a logic fix: the test arms show the stored day survives, a human should confirm the floor rule).
**Commit:** 520102575
**Files modified:** `analytics-service/services/broker_dailies.py`, `analytics-service/services/job_worker.py`, `analytics-service/tests/test_okx_sparse_first_mark.py`

**Fix chosen: option A.** `okx_zero_lead` takes a fifth argument, `archive_floor_day`, and the lead starts at the later of the reach and that floor. The floor is `_okx_archive_floor_day(now)` in `job_worker.py`: now minus three calendar months plus one day, the same rule `_okx_fills_begin_floor_ms` applies to fills-history, so the floor day is served from its first instant. The call site reads `_utc_now()` once and derives both the reach and the floor from it. When the first mark is on or before the floor the range is empty and the series is returned unchanged (262's outcome). The three gates are unchanged, and gate 3 still reads the reach.

Option B (a single 0.0 row at S-1) was not taken. It still writes a day the archive may not have served when S is within 3 days of the floor, so it needs the same floor. It also drops the dense run that `TestSwitchedPathSparseFirstMark` compares between csv and the USD segment.

**Test changes** (`test_okx_sparse_first_mark.py`):
- New driven arm `TestBoundaryDaysAreNotOverwritten`: a stored real return (`_STORED`) at today-92, pre-reach funding, a first mark at today-63 (reach+30). The bill that made the day is not returned (the archive no longer serves it). The stored row must survive.
- `test_the_first_mark_row_survives_one_day_inside_the_reach` is replaced by `test_a_first_mark_in_the_unserved_boundary_gets_no_zero_lead`. The old arm asserted S's row is present when S is at today-92, but no day before S there is served by the archive, so no lead can be written and the row is reconciled away (262's outcome). The new arm asserts the one thing that must never happen: the row is never the lead's 0.0.
- Two pure arms for the floor, and the five existing pure calls pass the reach as the floor (no change in behaviour).

Known limit of this first change, closed by the second change below: a first mark in the unserved boundary (S within about 3 days of the reach) still got no base and its stored row was reconciled away.

Round 1 addendum, below ("Second change"), replaces the boundary-S arm and the "known limit" above.

### RED on the old code (new arm added, fix not yet applied)

```
$ pytest tests/test_okx_sparse_first_mark.py -q
FAILED tests/test_okx_sparse_first_mark.py::TestBoundaryDaysAreNotOverwritten::test_a_bill_only_day_the_archive_no_longer_serves_keeps_its_stored_return
1 failed, 14 passed in 10.64s

$ pytest tests/test_okx_sparse_first_mark.py -q -k BoundaryDays
E       assert 0.0 == 0.0123
1 failed, 14 deselected in 9.64s
```

### PROOF-01 (N5: neuter the floor from a byte backup)

Neuter: `lead_start = max(reach, date.fromisoformat(archive_floor_day))` replaced by `lead_start = reach` in `services/broker_dailies.py`, after `cp services/broker_dailies.py <scratchpad>/broker_dailies.py.bak`.

```
--- neuter
25:+    lead_start = reach
26:+    if first_mark <= lead_start:
30:+        lead_start, first_mark - timedelta(days=1), freq="D", tz=tz
FAILED tests/test_okx_sparse_first_mark.py::TestSparseFirstMarkKeepsItsRow::test_a_first_mark_in_the_unserved_boundary_gets_no_zero_lead
FAILED tests/test_okx_sparse_first_mark.py::TestBoundaryDaysAreNotOverwritten::test_a_bill_only_day_the_archive_no_longer_serves_keeps_its_stored_return
FAILED tests/test_okx_sparse_first_mark.py::TestOkxZeroLead::test_the_lead_starts_no_earlier_than_the_archive_floor
FAILED tests/test_okx_sparse_first_mark.py::TestOkxZeroLead::test_unchanged_when_the_first_mark_is_on_or_before_the_archive_floor
4 failed, 13 passed in 10.54s
--- restore
cmp silent (identical)
17 passed in 9.80s
```

Restore was `cp <scratchpad>/broker_dailies.py.bak services/broker_dailies.py`, then `cmp` printed nothing.

### GREEN

From `analytics-service/`, repo venv:

```
pytest tests/test_okx_sparse_first_mark.py tests/test_okx_reach_guard.py tests/test_tiny_base_reconcile.py tests/test_nav_marks_derive_apply.py tests/test_okx_unit_switch_derive.py -q
129 passed, 18 warnings in 14.34s

pytest tests/test_okx_composite_reach.py tests/test_nav_mark_before_refusal_venues.py tests/test_okx_archive_rebuild.py -q
85 passed, 12 warnings in 11.19s

mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py
Success: no issues found in 150 source files
```

Verification ran in the isolated phase worktree checkout (`quantalyze-263-wt`, branch `gsd/phase-263-okxreachedges`), not the main checkout.

### Second change: the span block compares with the archive floor (SC-3 deadline case)

**Commit:** see `git log` (follows 520102575)
**Files modified:** `analytics-service/services/job_worker.py`, `analytics-service/tests/test_okx_sparse_first_mark.py`

The gap in the first change: with the reach advancing toward the earliest OKX first mark, a first mark S with reach < S <= archive floor (a window of about 3 days) gets no lead, and the derive's span block still named S, so its stored row was deleted for good. The span block's OKX rule (262 R2-01 / R2-02) now compares `_covered_from` with `_okx_archive_floor_day(_utc_now())` instead of `_okx_bills_reach_day(_utc_now())`, same clock seam. A first mark on or before the floor is never named, exactly as 262 treats one on or before the reach, and the gap days after it stay in the span (D-05). The two bounds cannot overlap: a lead is written only when S is after the floor.

Test: `test_a_first_mark_in_the_unserved_boundary_gets_no_zero_lead` is replaced by `test_a_first_mark_in_the_unserved_boundary_keeps_its_stored_row`, parametrized on today-92 and today-91, asserting S's stored row is exactly `_STORED`. Both days always sit on or before the floor (the floor is today-89 at the earliest).

RED before the change (both days; `db.csv.get(...)` was `None`, the row deleted):

```
FAILED tests/test_okx_sparse_first_mark.py::TestSparseFirstMarkKeepsItsRow::test_a_first_mark_in_the_unserved_boundary_keeps_its_stored_row[92]
FAILED tests/test_okx_sparse_first_mark.py::TestSparseFirstMarkKeepsItsRow::test_a_first_mark_in_the_unserved_boundary_keeps_its_stored_row[91]
E       AssertionError: assert None == 0.0123
2 failed, 16 passed in 10.75s
```

GREEN after the change: `test_okx_sparse_first_mark.py`, `test_okx_reach_guard.py` (includes `TestNightlyFirstMarkRow` and `TestMarkedDeriveKeepsTheFirstMarkRow`), `test_tiny_base_reconcile.py`, `test_nav_marks_derive_apply.py` (includes `test_a_stale_realized_row_inside_the_marked_span_is_deleted`), `test_okx_unit_switch_derive.py`: `130 passed, 18 warnings in 15.11s`.

PROOF-01 (N6): byte backup of `services/job_worker.py` with `cp`, then the comparison put back to `_okx_bills_reach_day(_utc_now())`:

```
--- neuter
FAILED tests/test_okx_sparse_first_mark.py::TestSparseFirstMarkKeepsItsRow::test_a_first_mark_in_the_unserved_boundary_keeps_its_stored_row[92]
FAILED tests/test_okx_sparse_first_mark.py::TestSparseFirstMarkKeepsItsRow::test_a_first_mark_in_the_unserved_boundary_keeps_its_stored_row[91]
2 failed, 16 passed in 10.15s
--- restore
cmp silent (identical)
135 passed, 30 warnings in 15.30s
```

The last line adds `test_okx_composite_reach.py` to the five files. Restore was `cp` from the backup, `cmp` silent.

mypy strict after the change: `Success: no issues found in 150 source files`.

---

_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_

## Fix round 2 (orchestrator, 2026-12-01): R2-01

R2-01 (MEDIUM, a calendar-dated CI red, no data effect): `test_the_first_mark_row_survives_with_no_reach_day_record[88]` would fail on 1-28 May of a non-leap year, when the archive floor is today-88 and S equals it. The parameter is now 87, which stays after the floor on every date, and the boundary arm's docstring states the floor's range (today-91 at the earliest, today-88 at the latest).

- After the change: `tests/test_okx_sparse_first_mark.py` `18 passed`.
- PROOF-01: `okx_zero_lead` neutered to return its input unchanged (byte backup first): `FAILED ...test_the_first_mark_row_survives_with_no_reach_day_record[60]`, `FAILED ...[87]`, `2 failed, 16 deselected`. Restored with `cp`; `cmp` silent; `18 passed`.
