---
phase: 263-okxreachedges-the-phase-262-routed-edges
reviewed: 2026-12-01T00:00:00Z
depth: standard
files_reviewed: 9
files_reviewed_list:
  - analytics-service/services/job_worker.py
  - analytics-service/services/broker_dailies.py
  - TODOS.md
  - analytics-service/tests/test_okx_composite_reach.py
  - analytics-service/tests/test_okx_sparse_first_mark.py
  - analytics-service/tests/test_nav_mark_before_refusal_venues.py
  - analytics-service/tests/test_nav_marks_reads.py
  - analytics-service/tests/test_job_worker_flipretry.py
  - analytics-service/tests/test_worker_isolation_e2e.py
findings:
  critical: 0
  warning: 4
  info: 3
  total: 7
  necessity: 0
severity_breakdown:
  critical: 0
  high: 0
  medium: 1
  low: 3
  info: 3
status: clean
---

# Phase 263: Code Review Report

**Reviewed:** 2026-12-01
**Depth:** standard (with call-chain tracing into `nav_marks`, `nav_marks_apply`, `unit_switch_series`, `native_to_usd`, `exchange` and `stitch_composite`)
**Files Reviewed:** 9
**Status:** issues_found

## Summary

Scope: `git diff $(git merge-base HEAD origin/main)..HEAD -- . ':!.planning'`. That covers the SC-2 composite bound and persist floor, the SC-3 `okx_zero_lead` and its call site, the SC-4 early mark writes on Deribit, MT5 and sFOX with the sFOX crawl/parse split, the widened same-day stored-mark check, the two TODOS entries, and the new and edited tests. Severity labels follow the repo scale: CRITICAL, HIGH, MEDIUM, LOW, INFO. In the frontmatter, `warning` counts the MEDIUM and LOW findings and `info` counts the INFO ones.

The six things the brief asked me to look for came out as follows:

- **A delete that can still remove stored history.** None in the composite path. The `lt` delete is skipped or floored, the `gt` delete is floored, and the gap delete is filtered at the floor. Member windows are disjoint (`stitch_composite.assert_windows_disjoint`), so the payload upsert never overwrites a pre-reach day with a value that has lost OKX's share. One LOW: in-reach idle days lose their 0.0 rows (WR-03).
- **The zero lead fabricating or duplicating days.** Duplicates are impossible: gate 2 rejects any input day before S, and NaN days count. The lead does assume that every day from `_okx_bills_reach_day` on was seen. That reach is 93 days, but the bills archive is documented as the last 3 months (at most 92 days). On those 1-3 boundary days the lead can write 0.0 over a stored real return (WR-01, MEDIUM).
- **An early mark from an untrustworthy or mis-dated read.** None found. Deribit writes after the blank-read raise, and the collapse refuses `balance_error` on an unvaluable currency. MT5 writes after the clock gate (the founder's ruling), after the currency-blank, malformed and changed gates, after the non-finite equity gate and after the BTC closes read. sFOX writes only with an observed NAV, after a parse that refuses any non-finite point. `marked_at` is the worker's UTC clock in every case, never the broker clock.
- **Double writes.** None. There are five call sites (census pin 5). Every early site sets `_nav_mark_written_early`, the tail is guarded, and no path calls the writer twice.
- **A same-day retry overwriting a good mark.** It cannot. `write_nav_mark` upserts with `ignore_duplicates=True` on `api_key_id,mark_day` (`services/nav_marks.py`, around lines 453-456). The widened check returns the stored row on a refused retry read. One LOW on the tests (WR-04).
- **sFOX refusal messages and dispositions.** The text is byte-identical (one handler each, shared by both crawls). Precedence changed in one place: the NAV parse now runs before the transactions crawl (WR-02, LOW).

Test run, from `analytics-service/` with the repo venv: `pytest tests/test_okx_composite_reach.py tests/test_okx_sparse_first_mark.py tests/test_nav_mark_before_refusal_venues.py tests/test_nav_marks_reads.py tests/test_job_worker_flipretry.py tests/test_worker_isolation_e2e.py -q` printed `108 passed, 12 warnings in 7.13s`.

Necessity: the rubric (`necessity-review.md`) was read. No necessity finding. The sFOX arm of the widened check is reachable: see IN-01. A last usd_value at or below 0, or below dust, refuses `nonpositive` or `dust`.

## Narrative Findings (AI reviewer)

## Warnings

### WR-01: [MEDIUM] The zero lead treats the 1-3 days between the 93-day reach and the archive's documented 3-month reach as "seen and flat", so it can overwrite a stored real return with 0.0

**File:** `analytics-service/services/broker_dailies.py:359-411` (`okx_zero_lead`, gates at :391-401, lead at :402-411), called at `analytics-service/services/job_worker.py:11613-11614`; the reach comes from `job_worker.py:6092-6103` (`_okx_bills_reach_day`)

**Issue:** Gate 3's stated premise is "the days from the reach on were seen and are flat". The reach is `now.date() - OKX_BILLS_REACH_DAYS` with the constant at 93 (`services/exchange.py:241`). The constant's own comment says it is chosen to be *longer* than "any calendar three months (92 days at most), the archive's documented reach". So the walk requests `[now-93, now-3 months)`, but the venue documents no data there. Today that is 2026-08-30 and 2026-08-31. Those 1-3 days are not seen.

`apply_marks` returns the lead days as output rows (`nav_marks_apply.py`: `labels = [d for d, _ in pre] + ...`), and the derive upserts them. That means the lead writes 0.0 over whatever is stored on the boundary days. The loss happens when the last pre-S record of an OKX key or strategy falls on a day D that has a realized bill and no funding record (a position opened and closed inside one funding interval, or a spot trade), and nothing follows D until the first mark S. Then:

- While D is inside the served zone, gate 2 fails because D is an input day. No lead, and D's stored row is correct.
- On the 1-3 nights D sits in the boundary zone, the archive no longer returns D's bill. Funding on D does not exist, so D is not an input day either, and gate 2 passes. The lead writes `D = 0.0` over the stored realized return.
- From the next night D is older than the reach and is never rewritten. **D's stored P&L is permanently replaced by 0.0.**

Before this phase, 262 left D's stored row alone in this case. 262's reach helper has the same imprecision ("the walk's real first day or a LATER one" counts only the midnight crossing, not the documented 3-month limit), but there it only rebuilt funding-bearing days. 263 turns it into an active overwrite. Exposure is narrow: OKX only, S inside the reach (until about 2027-01-27), pre-reach funding present, and a bill-only last record that crosses the boundary. In that case the loss is permanent and silent. The switched path is covered as well, because the lead runs on the switched headline whenever its lead days are USD-era days.

**Fix:** Bound the lead to days the archive is documented to serve. Two minimal options:

```python
# Option A: the lead starts at the later of the reach and the archive's documented floor
# (now minus three calendar months plus one day, the rule `_okx_fills_begin_floor_ms` already applies
# to fills-history). The day must come from the same `_utc_now()` the call site uses.
lead_start = max(reach, okx_archive_floor_day(now))
lead_index = pd.date_range(lead_start, first_mark - timedelta(days=1), freq="D", tz=tz).as_unit(unit)
```

```python
# Option B: a single 0.0 row at S-1. `apply_marks` needs only a non-empty `pre` for the first mark's
# base (`base0` is taken from the first mark's own wallet and `r_S`, never from the `pre` values), and
# `covered_from` is then S, so no hole opens. Nothing older than S-1 is rewritten.
lead_index = pd.DatetimeIndex([pd.Timestamp(first_mark - timedelta(days=1), tz=tz)]).as_unit(unit)
```

Option B rewrites at most one day, and that day sits in the served zone unless S is within 3 days of the reach (then combine it with option A's floor). Add a driven arm: a stored non-zero row at reach+1, a bill-only record on that day that the fake no longer returns, pre-reach funding, and a first mark at reach+30. Assert the stored row is unchanged. That arm should be RED on the current code.

### WR-02: [LOW] The sFOX split changes refusal precedence: a bad NAV point now pre-empts a transactions-crawl timeout or truncation

**File:** `analytics-service/services/job_worker.py:9143-9146` (parse) vs `:9171-9186` (transactions crawl)

**Issue:** Before the split, both crawls ran first and the parse ran after them. A run where the balance history held a garbage point *and* the transactions crawl timed out ended `transient` ("sfox crawl exceeded its per-crawl wall-clock bound"). A truncated transactions crawl plus a garbage NAV point ended with the truncation message. Both now end `permanent` with the `sfox ledger value unvaluable` message, and the transactions crawl is never attempted (`test_an_unparseable_nav_writes_no_mark` pins the new order). No data is affected: the parse error is deterministic on the same rows, so a retry would have reached the same permanent refusal. Still, it is a disposition change the plan calls "the one order change", and the operator message for a run with both faults is now the valuation one. The handler texts themselves are byte-identical (one local function each).

**Fix:** None is required for data integrity. If the old precedence matters for operator triage, record the order change in the CHANGELOG entry (as the SUMMARY already does) so a reader of a `permanent` sFOX failure knows the transactions crawl may never have run.

### WR-03: [LOW] On a composite with an OKX member, in-reach idle days before the member's first in-reach record lose their stored 0.0 rows (a csv hole)

**File:** `analytics-service/services/job_worker.py:16512-16546` (`_reconcile_full_delete`) and `:16554-16555` (gap filter)

**Issue:** With SC-2 the OKX member's series opens on its first in-reach record. Before, it was dense from the oldest funding day. The days `[floor, first in-reach record)` are therefore absent from the payload. They are at or after the floor, so the `lt` delete (when OKX is the first member) or the gap delete (when it is later) removes their stored rows, which the pre-263 gap fill had written as 0.0. The composite csv ends up holding preserved pre-reach rows, a run of missing in-reach days, then the member's first record. Compounding is unaffected (an absent day and a 0.0 day chain the same way), but day-count readers and the chart see a hole where the account was flat. This has the same root as `[263-COMPOSITE-SPARSE-FIRST-MARK]` (0.017), which covers only the marks consequence. PROD has no OKX composite member (CONTEXT, re-measured 2026-12-01), so nothing is affected today.

**Fix:** None now. Extend TODOS 0.017's text to name this non-marks consequence, so the follow-up phase that adds the composite zero lead also closes the hole. The same lead fixes both.

### WR-04: [LOW] The same-day retry arms' "the stored mark is unchanged" assertion cannot fail, and write-once is not exercised by any arm

**File:** `analytics-service/tests/test_nav_mark_before_refusal_venues.py:662, 674, 954, 964`

**Issue:** `assert run.db.marks[(KEY, MARK_DAY)]["nav_usd"] == MT5_STORED_NAV_USD` (and the MT5 and sFOX twins) reads the seeded `StrategyDb.marks`. All three `_write_recorder` spies only *read* `run.db.marks` and never write to it, so the dict holds the seed whatever the derive does. The assertion is a tautology. The property it appears to guard ("a same-day retry does not overwrite a good mark") is held by the real writer's `ignore_duplicates=True` upsert, and every arm replaces that writer with the spy. The `_key_inputs(...)["nav_mark"]["nav_usd"] == SFOX_STORED_NAV` assertions (lines 955 and 965) are meaningful. Separately, the Deribit retry test reuses `MT5_STORED_NAV_USD` as its Deribit stored nav (line 658), which is a constant borrowed across venues.

**Fix:** Delete the four tautological assertions, or make them real. Either assert on what the derive carries (`_stored_nav_mark` via the key-mode epilogue, as the sFOX arms do), or have the spy write-once into `run.db.marks` (insert if absent) so a regression to an overwriting writer would show. Give the Deribit arm its own stored-nav constant.

## Info

### IN-01: [INFO] Stale and inaccurate comments around the mark writer after the widening

**File:** `analytics-service/services/job_worker.py:7726-7729`, `:7732-7737`, `:7811-7820`, `:10931-10932`, `:10295`, `:10394-10396`; `analytics-service/tests/test_nav_marks_reads.py:477-481`

**Issue:**

- The `_nav_mark_written_early` comment and the writer's header still say only the ccxt branch writes early and that "every other path calls it at the shared tail". The tail comment says "the ccxt branch has already called it".
- The widened check says "no real sFOX read reaches a builder refusal today". That is wrong: `build_mark_read` refuses `nonpositive` or `dust` when the last observed usd_value is at or below 0 or under the dust floor, which an emptied sFOX account produces.
- The locals `_okx_key_id` and `_okx_mark_day` now serve four venues.
- MT5 reassigns `open_unrealized_usd`, `equity`, `balance_error` and `upnl_unreadable` after the early block, all to identical values.
- The census test keeps the superseded dated note "sFOX's site lands in plan 263-07" beside the one that replaced it.

**Fix:** Update the three comments to name Deribit, MT5 and sFOX. Correct the sFOX sentence. Rename the two locals (`_mark_key_id_check`, `_mark_day_check`). Drop the redundant MT5 reassignments or note that they are deliberate. Delete the superseded census note.

### IN-02: [INFO] The widened stored-mark check adds a database read on the refusal path, which can now fail the derive

**File:** `analytics-service/services/job_worker.py:7821-7823`

**Issue:** Before this phase, a Deribit, MT5 or sFOX mark the builder refused went straight to `_record_nav_mark_refusal`, which never raises, and the derive carried on. It now first runs `read_stored_mark` through `db_execute`, and a transient database error there bubbles. The early write also sits before the crawls, so a blip now fails the derive as a generic retry. Before, it could not touch a refused mark at all. This is benign (a retry, no data effect), but it is a new failure point on a path documented as "a refused mark never fails the derive".

**Fix:** None required. If the "never fails the derive" contract is to stay literal, wrap the read the way `_record_nav_mark_refusal` wraps its write (log the class name, fall through to recording the refusal).

### IN-03: [INFO] The switched-path zero lead is safe in the coin era only because the coin segment is dense, and no arm pins that

**File:** `analytics-service/services/job_worker.py:11613-11614`; `analytics-service/services/unit_switch_series.py` (`coin_pnl = {coin_base_day: 0.0, latest_close_day: 0.0}`) and `services/native_to_usd.py:149`

**Issue:** On a coin day the USD headline return is `(1 + r_coin) * close_t / close_{t-1} - 1`, so a flat coin day is not a 0.0 USD day. A USD 0.0 lead over coin-era days would be a fabricated return. That cannot happen today, because the coin segment is seeded at `coin_base_day` and at `latest_close_day` and is therefore dense. Whenever a lead day would be a coin day, the headline already holds a day before S and gate 2 fails. The only route around this is a stored closes table missing every day over `[reach, S)`, which removes those days from the headline. The plan 03 probe switches at day -14, after S at day -30, so every lead day is USD-era and the coin-era case is untested.

**Fix:** Add a probe arm with the switch before the reach and an idle coin era over `[reach, S)`, asserting no lead (headline unchanged). That pins the invariant the safety rests on. Optionally, gate the call on `_unit_switch is None or S - 1 <= _unit_switch.last_usd_day`, so the dependency is explicit.

---

_Reviewed: 2026-12-01_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Silent-failure hunt (pr-review-toolkit:silent-failure-hunter, 2026-12-01)

No CRITICAL, HIGH or MEDIUM finding beyond the ones above. Three LOW observability gaps, recorded here only; this repo does not fix LOW:

- **SF-263-A [LOW]** `okx_zero_lead` adds flat rows with no log line and no data-quality note, so a reader cannot tell a measured flat day from a supplied one.
- **SF-263-B [LOW]** The widened same-day stored-mark shortcut returns the stored mark and clears the refusal row without logging the refused token. Before 263 only OKX was quiet; now Deribit, MT5 and sFOX are too.
- **SF-263-C [LOW]** The composite floor is composite-wide: once any member is OKX, pre-reach rows of every member survive, including a removed non-OKX member's old rows, and nothing logs the floor. This is latent, because PROD has no OKX composite member.
- Note on IN-02: the early write moves the first DB write ahead of the venue crawls. A transient DB error then fails the derive as a generic retry, which is the same disposition as the old tail write. Not a new defect.

## Round 2 (re-review of fix round 1)

**Reviewed:** 2026-12-01
**Scope:** fix commits `520102575` (the lead starts at max(reach, archive floor)) and `b7325241f` (the span block's OKX rule compares with the archive floor), plus their docs commits `efb26bf77` and `37f4ecafe`. I traced the fix through `okx_zero_lead` (`services/broker_dailies.py:359-422`), `_okx_archive_floor_day` (`services/job_worker.py:6106-6114`) and `exchange._okx_fills_begin_floor_ms` (`services/exchange.py:801-806`), the call site (`job_worker.py:11615-11632`), `apply_marks`' `covered_from` (`services/nav_marks_apply.py:531`), the span block (`job_worker.py:12761-12781`), the key-mode short exit (`job_worker.py:12370-12435`) and the switched path's `_unit_segments_payload` carry (`job_worker.py:6396-6454`).
**Round-2 verdict:** one MEDIUM (R2-01, a test that goes red on a calendar window and was introduced by the fix), two LOW and three INFO. `status: issues_found`.

### Runs (all from `analytics-service/`, repo venv, no source edited)

- Baseline: `pytest tests/test_okx_sparse_first_mark.py tests/test_okx_reach_guard.py tests/test_okx_composite_reach.py tests/test_nav_marks_derive_apply.py tests/test_okx_unit_switch_derive.py tests/test_tiny_base_reconcile.py -q` printed `135 passed, 30 warnings`.
- Independent neuters, done with `-p` plugins in the scratchpad that monkeypatch module attributes. The worktree was not touched.
  - **N5** (the lead gets the reach as its floor): `5 failed, 13 passed`. Both boundary-S arms fail with `assert 0.0 == 0.0123`, the stored-day arm fails with `assert 0.0 == 0.0123`, and the two pure floor arms fail.
  - **N6** (the span block compares with the reach, and the lead keeps the real floor): both boundary-S arms fail with `assert None == 0.0123`, meaning the row was deleted. My plugin also swapped the floor argument of the pure calls, so the three pure-arm failures in that run are an artifact of the plugin. They are not evidence.
  - Restored (no plugin): `18 passed`.
- Floor-offset sweep. I pinned `_okx_archive_floor_day` to today-88, -89, -90 and -91, across the seven OKX and marks suites (181 tests). It is red only at -88 (R2-01).
- Scratch probes (scratchpad only, not committed). All 5 passed:
  - Switched path with a first mark at today-92 and today-91, in both strategy and key mode. S is not written, the csv deletes do not name S, and the first written day is S+1.
  - Sparse marks: S at today-91, the next mark at today-85, and a stale stored row on the gap day today-88. The gap-day row is deleted (D-05 holds), S's stored row survives, and the today-85 mark's row is written.
- A table of `(today - floor).days` over 800 days from 2026-12-01 gave: 91 on 468 days, 90 on 213, 89 on 91 and 88 on 28. The 88 days are 2027-05-01 to 2027-05-28.

### (1) Is WR-01 closed? Yes, on the path it named.

- The lead now starts at `max(reach, floor)`, and the floor is always 2 to 5 days after the reach. The floor is the first day served in full: the `+86_400_000` makes the floor day start after the archive's cut-off instant on floor-1. So no lead day falls on a day the archive did not serve in full.
- The span hull starts at the first lead day, which is the floor. Days in `[reach, floor)` therefore fall outside the span and are neither upserted nor deleted. A bill-only day there keeps its stored return.
- The driven arm `TestBoundaryDaysAreNotOverwritten` reproduces the WR-01 shape. It fails under N5 and passes on the fixed code.
- The lead's clock and the span's clock are both `_utc_now()`. That reading is taken after the bills fetch, so a midnight crossing only moves the floor later, which is the conservative direction.

### (2) Did the fixes introduce anything at MEDIUM or above? One, in a test (R2-01). In the source, no.

I checked each named risk against the code:

- **A gap-day row that D-05 must delete, now surviving: none.** The shift fires on `covered_from <= floor`. When `pre` is empty (`covered_from == S`), the span starts at `min(S+1, last mark)`, so the gap days `(S, next mark)` stay in the span and are deleted. The sparse-marks probe confirms this.
  - The new rule can also fire when `pre` is non-empty, which the reach rule never did: `covered_from = D+1` with D in `[reach, floor-1]`. It changes nothing there, because the hull already starts at D (`returns.index` holds the `pre` days, NaN days included). So D+1 stays in the span.
- **The first mark's row double-counting with the next mark's return: none.**
  - S's preserved row is the return over (S-1, S], whether it came from an earlier night's lead base or from pre-262 input. The next mark's return covers (S, M2] (`apply_marks`: `level_prev = nav_S`). They do not overlap.
  - `marks_covered_from` is S with S's row present. That is the same shape the pre-fix lead produced (`covered_from = (S-1)+1 = S` with a row on S), and the same shape 262's R2 case leaves. The series runner sees nothing new.
- **An off-by-one between the floor and the reach: none in the source.**
  - The lead is written only when `S > floor` (`first_mark <= lead_start` returns early, and `lead_start == floor` because the floor is always after the reach).
  - The span shifts only when `covered_from <= floor`. A written lead gives `covered_from == S > floor`, so the two bounds are exact complements at S.
  - At `S == floor` the code takes the no-lead branch. That is correct, because floor-1 is served only in part.
  - The test suite has an off-by-one: R2-01.
- **Interplay with the switched path and with key mode.** On the switched path, `_carry_older_points` carries the stored USD point for an S that is older than the first fresh point, so csv and segment stay consistent. The probe passes in both modes. Key mode shares the main-path span block. The key-mode short exit never had the OKX exemption (R2-02, LOW, pre-existing).

### (3) Can the replaced test still fail? Yes.

`test_a_first_mark_in_the_unserved_boundary_keeps_its_stored_row[92|91]` asserts S's row `== _STORED` exactly:

- Under N5, a lead from the reach gives S a base and the mark step writes 0.0, so the arm goes RED with `0.0 == 0.0123`.
- Under N6, S is named and deleted, so the arm goes RED with `None == 0.0123`.

Both parameter values are always in `(reach, floor]`: the reach is today-93, and the floor ranges from today-91 to today-88. The test can therefore fail on both mutations, on every date. One mutant gets past it on some dates (IN-R2-02).

### R2-01: [MEDIUM] `test_the_first_mark_row_survives_with_no_reach_day_record[88]` goes red every year from 1 to 28 May (in non-leap years), because the fix moved the lead's bound and the arm was not re-sized

**File:** `analytics-service/tests/test_okx_sparse_first_mark.py` (`TestSparseFirstMarkKeepsItsRow`, `@pytest.mark.parametrize("first_back", [60, 88])`, the assertion `db.csv[(STRATEGY, first)] == 0.0`)

**Issue:**
- The arm was sized against the 93-day reach ("5 days inside the reach") and asserts that the lead was written: S's row is the mark step's 0.0.
- Since `520102575`, the lead needs `S > floor`, where the floor is `now - 3 calendar months + 1 day`. When the three months span 89 days, the floor is exactly today-88. That happens on 1 to 28 May of every non-leap year, first on 2027-05-01. On those days S equals the floor.
- At S equal to the floor, no lead is written. S keeps its stored `_STORED` row through the span shift, which is correct code behaviour. The arm then fails with `assert 0.0123 == 0.0`.
- Reproduced with the floor pinned to today-88: `1 failed, 180 passed` across the seven OKX and marks suites. It is the only failure, and the -89, -90 and -91 pins are all green.
- No data is affected. But for four weeks a year the arm makes the `python` CI job red on every PR and on main. That blocks merges, and a red main blocks the Railway analytics deploy.
- The fixer re-sized the boundary arms (92 and 91) but not this one. The docstring of the replaced arm says the floor is "today-89 at the earliest". The floor actually ranges from today-91 to today-88, so the margin was miscounted in the same place.

**Fix:** Size the strict arm against the floor's latest position (today-88). `first_back = 87` is strictly after the floor on every date:

```python
@pytest.mark.parametrize("first_back", [60, 87])
async def test_the_first_mark_row_survives_with_no_reach_day_record(self, first_back: int) -> None:
    """Strict arms. S is after the archive floor on every date (the floor is today-91 .. today-88), so
    the lead is always written and S's row is the mark step's own 0.0, never the stale ``_STORED``."""
```

Also correct "today-89 at the earliest" in the boundary arm's docstring to "today-91 to today-88". Verify with the floor pinned to today-88 (a `-p` plugin that sets `services.job_worker._okx_archive_floor_day`), which must be green.

### R2-02: [LOW] The key-mode short exit still names the raw `covered_from`, so "a first mark on or before the floor is never named" does not hold there (pre-existing from 262)

**File:** `analytics-service/services/job_worker.py:12429-12431` (`_reconcile_hull([], [*_stale_days, _applied_marks.covered_from, _applied_marks.terminal[0]])`)

**Issue:**
- The key-mode `< 2` interpretable-rows exit computes its own stale-day span and applies no OKX shift. An OKX key with S in `(reach, floor]`, no `pre`, and fewer than two measured rows would have S named, and its stored row deleted.
- This was already true for S at or before the reach under 262. Phase 263 did not touch this block (`git diff` of the merge base shows no change there).
- The fix widens the window by 2 to 5 days.
- It is close to unreachable: marks are written daily (and since 263 SC-4, before refusals too), so an S about 90 days old comes with about 90 later marks, and those are measured rows.
- Recorded only because the fix report and the span-block comment state the rule without that exception.

**Fix:** None required at LOW. If the rule should hold literally, apply the same `venue == "okx" and covered_from <= _okx_archive_floor_day(_utc_now())` shift to the short exit's `covered_from` before the hull.

### R2-03: [LOW] The composite persist floor still uses the 93-day reach, so WR-01's root (reach is not the same as the served floor) remains on the composite path (latent)

**File:** `analytics-service/services/job_worker.py:16517` (`_okx_floor = _okx_bills_reach_day(datetime.now(timezone.utc))`)

**Issue:**
- The fix moved the zero lead and the span block onto the archive floor. The composite's persist floor (263 SC-2) still treats `[reach, floor)` as rebuilt.
- A bill-only OKX member day in that window is no longer served, so it is absent from the member series. The composite gap or `lt` delete then removes its stored row, and from the next night that day is older than the reach and is never rebuilt.
- This is the same class as WR-01 and is not introduced by this fix. It is latent because PROD has no OKX composite member (CONTEXT, re-measured 2026-12-01), the same reason WR-03 and SF-263-C are LOW.

**Fix:** None now. When the composite zero lead (`[263-COMPOSITE-SPARSE-FIRST-MARK]`) is built, use `_okx_archive_floor_day` for `_okx_floor` as well, from the composite's clock.

### IN-R2-01: [INFO] Stale docstrings after the second fix commit

- `_okx_archive_floor_day` (`job_worker.py:6112`) still says "Only ``okx_zero_lead`` reads it". Since `b7325241f` the span block (`:12772`) reads it too.
- `test_okx_sparse_first_mark.py`, the boundary arm's docstring: "the archive floor (today-89 at the earliest)" is wrong. The floor ranges from today-91 to today-88 (see R2-01).

### IN-R2-02: [INFO] The span block's `<=` at `covered_from == floor` is pinned only on some dates

A `<` mutant of the comparison at `job_worker.py:12772` is caught by the `[91]` boundary arm only when the floor is today-91 (468 of 800 days in the sweep). On the other days S at today-91 is strictly before the floor and both operators shift. A driven arm with S pinned to the floor (`first_back = (today - floor).days`, computed from `_okx_archive_floor_day(now)`) would pin it on every date.

### IN-R2-03: [INFO] The floor rests on OKX's "3 months" being calendar months with a day clamp

`_okx_fills_begin_floor_ms` clamps the day (2027-05-31 gives 02-28, so the floor is 03-01, today-91). If OKX's bills-archive cut-off is a fixed count of days under 91, the floor day on those dates would be served only in part. Nothing here measured the archive's real cut-off; this is the same unmeasured assumption fills-history already relies on. No action unless a venue measurement shows otherwise.

---

_Round 2 reviewed: 2026-12-01_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard, with neuter and probe runs_

## Round 3 (re-review of fix round 2)

**Reviewed:** 2026-12-01
**Scope:** commit `4b8ba9add`. The only source change is in `analytics-service/tests/test_okx_sparse_first_mark.py`: the strict arm's parameter went from `88` to `87`, and the boundary arm's docstring now gives the floor's range.
**Round-3 verdict:** R2-01 is closed. Nothing new at MEDIUM or above. One INFO. `status: clean`.

### Runs (from `analytics-service/`, repo venv; no source edited)

- Plain: the seven OKX and marks suites printed `181 passed`.
- Floor pinned to today-88, today-89, today-90 and today-91 in turn, each with a scratchpad `-p` plugin that sets `services.job_worker._okx_archive_floor_day`: `tests/test_okx_sparse_first_mark.py` printed `18 passed` at every pin. Before the fix, the today-88 pin failed the `[88]` arm. That pin is the 1 to 28 May calendar window, now green.
- The lead neutered to start at the reach: still `5 failed, 13 passed`. Both boundary arms, the stored-day arm and the two pure floor arms are red, so the round-2 arms still catch the mutation.
- The fixer's PROOF-01 neutered `okx_zero_lead` to a no-op, and both `[60]` and `[87]` went red. The strict arm therefore still requires the lead to be written.

### R2-01: closed

S at today-87 is strictly after the floor on every date (the floor ranges from today-91 to today-88) and strictly after the reach (today-93). So the arm's premise, that a lead is written and S's row is the mark step's 0.0, now holds on every calendar day. The boundary arm's docstring states the range correctly. No source file changed, so the round-2 source analysis stands as written.

### IN-R3-01: [INFO] The strict arm's docstring still counts the old margin

**File:** `analytics-service/tests/test_okx_sparse_first_mark.py` (`test_the_first_mark_row_survives_with_no_reach_day_record`)

**Issue:** The docstring still says "Strict arms (33 and 5 days inside the reach)". With `87` the margin is 6 days, and the margin that matters is now the floor, not the reach.

**Fix:** Reword it, for example "33 and 6 days inside the reach, and after the archive floor on every date". Recorded only.

R2-02, R2-03 and IN-R2-01 to IN-R2-03 are unchanged. They are LOW or INFO and stay unfixed under the repo rule. IN-R2-01's test-docstring half is resolved by `4b8ba9add`. Its `_okx_archive_floor_day` half remains.

---

_Round 3 reviewed: 2026-12-01_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard, with floor-pin and neuter runs_
