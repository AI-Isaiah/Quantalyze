---
phase: 262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored
plan: 01
reviewed: 2026-11-28T00:00:00Z
depth: deep
diff: a6041ebcd..HEAD -- analytics-service/
files_reviewed: 4
files_reviewed_list:
  - analytics-service/services/job_worker.py
  - analytics-service/services/unit_switch_series.py
  - analytics-service/services/broker_dailies.py
  - analytics-service/tests/test_okx_reach_guard.py
findings:
  critical: 0
  warning: 2
  info: 0
  total: 2
  necessity: 0
status: clean
---

# Phase 262 plan 01 (OKXREACHGUARD): Code Review Report

**Reviewed:** 2026-11-28
**Depth:** deep (call chains traced into `exchange.fetch_daily_pnl`, `broker_dailies.combine_realized_and_funding`, `nav_marks_apply.apply_marks`, the reconcile hull and `okx_archive_rebuild`)
**Files Reviewed:** 4
**Status:** issues_found
**Scope of this report:** MEDIUM and above only, as the brief asked. MEDIUM is filed as Warning. Nothing reached HIGH or CRITICAL.

## Summary

The core change is correct on every point the brief asked about.

- **The reach day matches the walk's real start.** The OKX walk starts at `floor_to_utc_day(_now_ms() - 93 days)` (`services/exchange.py`, `fetch_daily_pnl`, `_okx_reach_ms` / `_okx_window_start`). That is exactly `now.date() - 93 days`. `_now_utc` is read after both fetches, so the helper gives the same day or a later one. Derive callers pass `since_ms=None`, so no cursor moves the start.
- **The non-switched call** passes the reach only on OKX. Bybit's realized and funding reads both look back 365 days, and Binance reads both from inception, so `None` is right for them. The series now opens at the first in-reach record, and the reconcile hull of the index no longer covers older stored rows.
- **Flows need no guard.** `OKX_DEPOSIT_TERMINUS_DAYS = 90` is later than the 93-day reach, and `_union_flow_days` places flows that fall before the first record, so none is orphaned.
- **The switched builder** drops USD-side funding with `day_iso < bills_from_day`. That one bound covers the whole USD run, the R2-02 early run (`funding_usd_side` filtered by `first_mark`) and `usd_has_history`. Funding ON the reach day is kept. The coin-side CR-02 rule is unchanged.
- **Key mode** takes the same non-switched call. I confirmed that `_switched_key_usd`'s unbounded `day_pnl` is never stated for OKX: `dropped_day_pnl_payload` walks only the NaN days of `returns`, and `_basis_day_pnl` applies only to `WRITER_BASIS_VENUES`.
- **`_ccxt_full_history_verdict`** still reads the unfiltered funding. That is the more conservative choice.

**Tests.** I reproduced each neuter in a scratch copy, never in the worktree. Removing the non-switched kwarg and the builder bound turns 5 arms RED. Making the reach unconditional turns both `TestOtherVenuesPassNoReach` params RED.

**Two gaps remain, both MEDIUM:**
1. The marks path can still delete one stored row older than the reach. It falls on a known date for every marked OKX strategy.
2. The tests cannot see a reach that is a few days too early. That is the most likely way this guard regresses, and it brings the defect back.

## Warnings

### WR-01 (MEDIUM, data integrity): once the reach passes a strategy's first NAV mark, the derive DELETES that mark day's stored row, which is older than the reach

**Files:**
- `analytics-service/services/nav_marks_apply.py:493` and `:531`: `base0` is computed only `if pre:`, and `covered_from = ... if pre else start`
- `analytics-service/services/job_worker.py:12639-12643`: `covered_from` joins `_span_named`, so it widens the reconcile hull
- `analytics-service/services/unit_switch_series.py:353-367`: the switched path's R2-02 early run, `early_pnl.setdefault(first_mark, 0.0)`

**Issue.** `apply_marks` measures the first mark against the level of the day before it. It can only do that when an input day lies before the first mark (`pre`). With no such day:
- `base0` is `None`, so the first mark gets no return row (rule 4);
- `covered_from` becomes the first mark day itself;
- the derive puts `covered_from` into the reconcile hull;
- the first mark day is absent from the payload, so the span delete removes its stored row.

Before this change, OKX funding older than the reach supplied the `pre` days. Once it is dropped, the input starts at the reach. So on the night the reach reaches a strategy's first mark day, `pre` becomes empty and that day's real measured row is deleted. The phase goal says a nightly OKX derive must never overwrite a stored row older than the bills reach. This row is exactly that.

**When it happens.** The founder's three OKX strategies carry marks since 2026-10-26 (`okx-headline-drop.md`), so this fires on about 2027-01-27 (10-26 + 93 days). It hits every other marked OKX strategy on its own first-mark date.

**Both paths are affected.** On the switched path, the early run's only record at a `first_mark` older than the reach is the `setdefault` 0.0. That record is not strictly before the first mark, so `pre` is again empty.

**Probe evidence.** Measured in a scratch copy with this file's own real-combine harness, the `read_key_marks` patch removed and daily marks seeded:

| first mark | guard ON (this branch) | guard neutered (before the fix) |
|---|---|---|
| today-100 | DONE; the first-mark row is **DELETED** (`csv_deletes: ['<today-100>']`); the first upsert is today-99 | the first-mark row is overwritten with `0.0`; upserts start at the oldest funding day |
| today-93 | the first-mark row is **DELETED** | overwritten with `0.0` |
| today-60 | the row is kept and in-reach behaviour is unchanged | n/a |

The fix is a clear improvement: before it, the row and every older day were flattened. One pre-reach row per strategy is still destroyed, on a known date.

**Why the suite misses it.** Every arm forces `read_key_marks` to `[]` (`tests/test_okx_reach_guard.py:211`). PROD's OKX strategies are all marked.

**Minimal fix.** On OKX, clamp the reconcile DELETE (not the upsert) to the reach. A derive then never deletes a day older than the walk could see, and the mark-measured upserts are untouched:

```python
# job_worker.py, just after _span_start, _span_end = _reconcile_hull(...)
if venue == "okx":
    _span_start = max(_span_start, _okx_bills_reach_day(_now_utc))
```

This reuses the helper. `_now_utc` is assigned on the ccxt route before both the switched and the non-switched branch, so it is in scope at the persist block for OKX. Add a marked arm to `test_okx_reach_guard.py`: first mark at today-100, a stored row on that day, assert it is unchanged. It is RED on this branch, as the probe above shows.

### WR-02 (MEDIUM, a gate that cannot fail on the likely regression): no arm pins the reach to the walk's exact first day, so a reach that is 1 to 10 days too early passes all 8 arms and brings the defect back

**Files:**
- `analytics-service/tests/test_okx_reach_guard.py:229-241`: inputs at today-113, today-103 and today-88 only
- `analytics-service/tests/test_okx_reach_guard.py:357-370`: one switched funding row at day -100
- `analytics-service/tests/test_okx_reach_guard.py:272-276` and `:367-371`: the delete-bound assertions
- `analytics-service/services/job_worker.py:6094-6104`: `_okx_bills_reach_day`, which has no direct pin

**Issue.** The non-switched arm accepts any reach in `(today-103, today-88]`. The switched arm accepts any reach at or after day -100. I mutated the helper to `OKX_BILLS_REACH_DAYS + 1` in a scratch copy, and the module reports **`8 passed`**. Only `+10` turns it RED.

An early-by-one reach is not harmless. Each night, the day just before the walk is rebuilt from funding alone and overwrites its stored realized row. The next night that day is outside the span, so the funding-only figure stays. Every day is flattened once as it leaves the window. That is the original defect, one day per night.

The boundary can be pinned without a midnight flake. A UTC midnight between the test's clock and the derive's clock only moves the derive's reach LATER, so a day at today-94 is always before the reach.

There is a second hole. The delete assertions are vacuous on this fixture:
- The SUMMARY records that the dense series issued no delete.
- The switched arm reads `filters.get("gte:date", reach)`, which passes when the key is absent.

So the hull's lower bound is checked only through upsert dates. That is also why WR-01 is invisible to the suite.

**Minimal fix.**

```python
# _old_funding_inputs: add a funding row ONE day before the reach and a stored row on it
_funding(_day(today, REACH_DAYS + 1), -1.0)          # today-94: always pre-reach, midnight-safe
db.csv[(STRATEGY, _day(today, REACH_DAYS + 1))] = 0.0456
assert db.csv.get((STRATEGY, _day(today, REACH_DAYS + 1))) == 0.0456

# and a direct pin of the helper on a fixed instant, typed oracle (not the helper itself)
from services.job_worker import _okx_bills_reach_day
assert _okx_bills_reach_day(datetime(2026, 11, 28, 5, 30, tzinfo=timezone.utc)) == "2026-08-27"
```

Do the same in the switched arm with a USD funding row at `cal.day(94)`. Add one fixture where the reconcile must issue a delete, such as a guard-NaN day or a marked arm from WR-01, so the delete-bound assertions actually execute.

---

_Reviewed: 2026-11-28_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 2

**Reviewed:** 2026-11-28
**Scope:** the fix delta `d082b26f9..HEAD -- analytics-service/`, including `6723a7891` (the clock seam), and the whole change `a6041ebcd..HEAD` re-read.
**Status:** issues_found. Two MEDIUM findings, both data integrity, both at `services/job_worker.py:12639-12647`. Nothing reached HIGH or CRITICAL.

**Method.** All probes ran in a scratch copy of HEAD, never in the worktree. They use this file's own real-combine harness (`_derive_with_real_combine`) with stored marks.

**What holds.**
- The `realized_reach_start` kwarg, the switched builder's USD-funding bound and `_okx_bills_reach_day` are unchanged since round 1 and still correct.
- `6723a7891` swaps `_now_utc` for `_utc_now()` in the WR-01 check. In production both are wall clocks, and `_utc_now()` is read later, so across a UTC midnight its reach can only be one day later than the input's reach. That direction leaves more out, so it is harmless. It does contradict the "ONE source" sentence in `_okx_bills_reach_day`'s docstring. Below MEDIUM, recorded only.
- No stored row older than the reach is deleted by the new condition. When `covered_from < reach` on OKX, `pre` is provably empty: the input holds no day before the reach, so a non-empty `pre` gives `covered_from >= reach + 1`. The hull then starts at the first emitted day. Every day it deletes from there on is one the marks own: a gap day, a tiny day, or a mark day with no usable base.

### R2-01 (MEDIUM, data integrity): WR-01 is not closed for a nightly derive. The first mark row is deleted on the night the reach reaches it, one night before the guard engages

**File:** `analytics-service/services/job_worker.py:12644-12646` (`covered_from >= _okx_bills_reach_day(_utc_now())`)

**Issue.** The guard leaves `covered_from` out only when it is strictly older than the reach. Follow one strategy night by night:
- **Dense input (a bill or funding row on the reach day).** On the night the reach day equals the first mark day, `pre` is empty, because the input starts on that day. The first mark gets no row. `covered_from` equals the first mark day, which equals the reach, so the `>=` test names it, and the stored row is deleted.
- **Sparse input (no in-reach record before the first mark).** `pre` empties earlier, on the first night the reach passes the last record before the first mark. `covered_from` is then newer than the reach, so it is named and the row dies that night.

Either way, by the time `covered_from < reach` holds, the row is already gone. The fixer's arm (`TestMarkedDeriveKeepsTheFirstMarkRow`) seeds a stored row at today-100 and runs one derive. Nightly derives cannot reach that state without a restore, so the arm proves the guard on an unreachable input. The round-1 table already showed the equality case ("today-93: the first-mark row is DELETED").

**Probe evidence (scratch, HEAD `6723a7891`).** One funding row is added on the reach day and the marks are daily from the first mark:

| first mark | stored first-mark row |
|---|---|
| today-100 | kept |
| today-94 | kept |
| **today-93 (= reach)** | **deleted** |
| today-90, no in-reach record before today-88 (sparse) | **deleted** |

**Minimal fix (tested).** Leave the first mark day out when it is on or before the reach, and name the day after it instead, so the marks still own the leading gap (this also fixes R2-02):

```python
_cf = _applied_marks.covered_from
if venue == "okx" and _cf <= _okx_bills_reach_day(_utc_now()):
    # The first mark's base lies before the walk, so it has no row. Keep its stored row; the
    # marks still own every later day, the gap to the second mark included.
    _cf = min((date.fromisoformat(_cf) + timedelta(days=1)).isoformat(), _applied_marks.terminal[0])
_span_named = [*_span_named, _cf, _applied_marks.terminal[0]]
```

Measured in scratch:
- the equality probe and the R2-02 probe both pass;
- `test_tiny_base_reconcile.py`, `test_okx_reach_guard.py`, `test_nav_marks_derive_apply.py`, `test_okx_unit_switch_derive.py`, `test_derive_broker_dailies_dualmode.py`, `test_dailies_writer_no_hole.py` and `test_unit_switch_series.py` together report **263 passed**.

`<=` is safe when `pre` is not empty. Then `covered_from` is at least the reach (the reach plus one, unless a UTC midnight falls between the two clocks), and the hull's own index already covers the first mark.

Add one arm: first mark on the reach day, a record on the reach day, a stored row on the first mark day, assert it survives. It is RED at HEAD.

**Residual, with no tested fix: the sparse case stays RED under this fix.** That row is inside the reach, but losing it is caused by this phase: before Phase 262, funding older than the reach supplied `pre`.
- I tried keying the exclusion on "`apply_marks` had no day before the first mark", that is, no `returns` index day before `marks_since`. It passes all five probes and the 254-test set, but it turns `test_tiny_base_reconcile.py::test_key_leading_edge_stale_rows_are_deleted` and `::test_strategy_leading_edge_stale_rows_are_deleted` RED.
- So GC1-01's contract (delete a stale row on a first mark day that has no base) conflicts with keeping this row. The derive cannot tell a stale realized row from an earlier mark-measured one.
- Untested direction: on OKX, give the non-switched input an explicit zero record on the reach day. The walk saw that day, and a day with no bill is a real zero. `pre` would then exist whenever the first mark is after the reach.

### R2-02 (MEDIUM, data integrity, a regression from `a062d9009`): a stale row on a gap day between the first and second mark is now kept when the first mark is older than the reach

**File:** `analytics-service/services/job_worker.py:12641-12646`

**Issue.** With `covered_from` left out, the hull starts at the first emitted day, which is the second mark's row. The leading gap days (first mark + 1 through second mark − 1) fall outside the span. The second mark's return covers them (D-05: a covered day carries no row), so a stale row there is never deleted and double-counts the gap.

This contradicts the REVIEW-FIX claim that "a gap day older than the reach is still reconciled". That claim holds for gaps between later marks, not for the leading one. The fixer's arm misses it because its marks are daily, so there is no leading gap.

The D-05 test whose failure under the clamp motivated `a062d9009` (`test_a_stale_realized_row_inside_the_marked_span_is_deleted`) fails only because of its clock. The harness patches `_utc_now` to March 2026, while the clamp read the wall clock. Its inputs are 2026-03 days fed through a mocked combiner, an input no real OKX derive can produce after this phase. The clock seam in `6723a7891` addresses that class.

**Probe evidence.** First mark today-100, next mark today-96, a stale `0.5` row on today-98:
- `d082b26f9` (round-1 code): row deleted (pass).
- HEAD: row kept (fail).

**Likelihood.** Steady-state nightly derives delete such a row while the span is still inside the reach. A stale row older than the reach needs a writer other than the derive, such as the archive rebuild filling `unrecovered_gaps` or a backfilled mark.

**Minimal fix:** the R2-01 snippet (it names `covered_from + 1`, so the leading gap stays inside the hull). Tested as above.

### Not probed

Key mode and the switched path go through the same persist block, but I ran no probe on either. Strategy-mode non-switched was the only path probed.

_Round 2 reviewed: 2026-11-28. Reviewer: Claude (gsd-code-reviewer), depth deep._

## Round 3

**Reviewed:** 2026-11-28
**Scope:** `9d2216d08..HEAD -- analytics-service/` (`6723a7891` clock seam, `d7f8ac0af` R2-01/R2-02 fix), read against `apply_marks` (`services/nav_marks_apply.py`, `pre` / `covered_from` / output index) and the persist block (`services/job_worker.py:12638-12656`).
**Status:** clean. No MEDIUM or above.

**R2-01: closed.** With `pre` empty, `covered_from` is the first mark day, which has no row and is not in the output index (`out` is `pre + rows` only). The condition is now `<=`, so the reach-day night is covered. The span is named from `covered_from + 1`, so the first mark's stored row is outside the hull. `TestNightlyFirstMarkRow` pins reach+7, reach+1 and reach-day first marks, with a funding record on the reach day and the harness's `_utc_now` frozen to the test clock.

**R2-02: closed.** Naming `covered_from + 1` keeps the leading gap (first mark + 1 through second mark - 1) inside the hull, so a stale row there is deleted (D-05). Pinned by `test_a_stale_gap_row_after_an_old_first_mark_is_deleted` (gap of 3, stale row at reach+5).

**No new regression.**
- When `pre` is not empty, the input holds no day before the reach, so `covered_from >= reach + 1` and the condition is false on one clock. If a UTC midnight falls between the walk and `_utc_now()`, the condition can fire, but then the index already holds the `pre` days, which are older than `covered_from`. The hull start does not move.
- Key mode, strategy mode and the switched path all reach this block through the one `apply_marks` call (`job_worker.py:11517`). `venue` is in scope on all of them. On the switched path the early run's only pre-reach record is the `setdefault(first_mark, 0.0)` on the first mark day itself. That is not `< start`, so `pre` is empty and the same branch applies.
- `date` and `timedelta` are already imported (`job_worker.py:57`).
- The sparse first-mark case is unchanged by this fix. It is the recorded known limit routed to a later plan.
- `tests/test_okx_reach_guard.py`, `test_tiny_base_reconcile.py`, `test_nav_marks_derive_apply.py` and `test_okx_unit_switch_derive.py` together: `112 passed`.

**Below MEDIUM, recorded only (not booked, per the LOW/Info rule).** A strategy with exactly ONE mark day on or before the reach has `covered_from == terminal[0]`. The `min(..., terminal[0])` cap then names that day, and `terminal[0]` is named on its own anyway, so its stored row is still deleted. This was already true after round 1, because the terminal was always named. It needs an OKX strategy whose marks stopped after a single day at least 93 days ago while derives keep running.

_Round 3 reviewed: 2026-11-28. Reviewer: Claude (gsd-code-reviewer), depth deep._
