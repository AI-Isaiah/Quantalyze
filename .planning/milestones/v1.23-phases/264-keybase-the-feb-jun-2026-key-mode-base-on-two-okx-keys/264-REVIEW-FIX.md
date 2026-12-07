---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
fixed_at: 2026-12-06
review_path: .planning/phases/264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys/264-REVIEW.md
iteration: 1
topic: A (transfer classifier and derive seam)
findings_in_scope: 5
fixed: 5
skipped: 0
status: all_fixed
---

# Phase 264: Code Review Fix Report, round 1, topic A

**Branch:** `phase-264-keybase-fixA` (from `phase-264-keybase` at `d92d84e8d`, merged with the commit that added 264-REVIEW.md).
**Scope:** WR-01 plus four silent-failure-hunter items (M1 to M4). WR-02 and WR-03 belong to other topics.

Every finding got a test that is RED on the pre-fix source (PROOF-01: byte copy of the fixed file, the pre-fix file written over it, RED, `cp` back, `cmp` silent, GREEN). Fixed means RED then GREEN. WR-01 and M1 are logic changes: both are "fixed: requires human verification" on the semantics (the account-code rule is a docs-based reading, no live master/sub-account bill was captured).

## Fixed issues

### WR-01: own-side-only account-code check (`services/okx_transfer_flows.py`)

**Change:** an inbound bill (subType 11) refuses `direction_conflict` only when `to` is set and is not 18; an outbound bill (12) only when `from` is set and is not 18. The counterpart side is not checked, so a master to sub-account move with `from` 18 and `to` 18 books.
**Tests (`tests/test_okx_transfer_flows.py`):**
- `test_a_blank_or_agreeing_account_code_passes` gained `11/18/18`, `12/18/18`, `11/18/""`, `12/""/18`.
- `test_a_contradicting_account_code_refuses` now holds only genuine own-side contradictions: `11/""/6`, `12/6/""`, `11/18/6`, `12/6/18`, `11/6/6`, `12/6/6`. Changed from its old rows (`11/18/""` and `12/""/18` moved to the passing test, since they are no longer a contradiction).
- The refusing arms pass an amount signed the way the venue signs it (`-500` for subType 12). Without that, M1's sign check would refuse them first and the account-code arm could not fail (advisor catch, fixed in its own commit).
**RED/GREEN:** pre-fix source: the four new passing arms fail (`11-18-18`, `12-18-18`, `11-18-`, `12--18`). With only the OUT own-side line neutered (`if False and ...`) the three `12` refusing arms fail; with only the IN line neutered the three `11` refusing arms and `test_no_refusal_text_carries_a_venue_value[bill2]` fail. Both restored by `cp`, `cmp` silent, 61 passed.

### M1: a sign that contradicts the subType refuses (`services/okx_transfer_flows.py`)

**Change:** subType 11 with a negative `balChg`, or subType 12 with a positive one, refuses `direction_conflict` (checked after the unknown-subType check; a zero `balChg` is skipped before and is never a conflict). The booked amount is still `abs(balChg)`.
**Test change:** `test_the_direction_is_the_subtype_never_the_sign` is REWRITTEN as `test_a_sign_that_contradicts_the_subtype_refuses` (arms `12/500` and `11/-500`, expects `direction_conflict`), plus `test_a_sign_that_agrees_with_the_subtype_books_the_magnitude`. The old test pinned the opposite behaviour (a positive transfer-out booked as an outflow).
**Fixture changes forced by M1** (same file): `test_a_stable_value_code_is_a_stable_row_valued_at_par` now uses `-4` for its subType 12 bill (was `4`); `test_a_blank_or_agreeing_account_code_passes` signs its amount by subType (`-500` for 12); `test_no_refusal_text_carries_a_venue_value[bill2]` moved from `from_="18"` to `to="6"` (the old row is now a passing bill; this one is still an own-side contradiction).
**RED/GREEN:** pre-fix source fails `test_a_sign_that_contradicts_the_subtype_refuses[12-500]` and `[11--500]`.
**Commit note (deviation from one-commit-per-finding):** WR-01 and M1 share one commit (`d3bd606be`) because both edit the same function and the same test file and the test edits interleave; the refusing-arm signing correction is its own later commit.

### M2: the closed reason reaches the marker (`services/job_worker.py`)

**Change:** the OKX flow seam passes `_transfer_exc.reason` as the `error_class` of `_refuse_incomplete_read`, not `type(_transfer_exc).__name__` (always `OkxTransferBillRefused`). Checked first: `_record_read_incomplete` accepts any string matching `^[A-Za-z_][A-Za-z0-9_]{0,63}$` as the class and the four reasons are identifiers, so no validation change was needed; `READ_INCOMPLETE_TOKENS` (the closed set) governs the token, which is unchanged.
**Where it lands:** the marker payload `error_class` and the WARNING log line (`class=`). It does NOT reach `DispatchResult.error_message` (that text carries the read and token only, as before); the fix is not widened to change that.
**Test:** `test_d4b_an_unknown_transfer_subtype_refuses_by_name` (`tests/test_okx_transfer_flows_derive.py`) now also asserts `marker["payload"]["error_class"] == "unknown_subtype"`. RED pre-fix: `'OkxTransferBillRefused' == 'unknown_subtype'`.

### M3: the archive `balChg` assumption is visible (`services/okx_transfer_flows.py`, `services/job_worker.py`)

**Change:** `ARCHIVE_BALCHG_IS_CCY_AMOUNT` stays True, per the orchestrator's decision (docs plus the repo evidence in 264-03-SUMMARY; defaulting to False would refuse every switched OKX key on an archive-served coin transfer). Coin rows whose amount basis rests on the flag now carry `amount_assumed: True` (an extra key; no test asserts exact coin-row dicts). `_book_switched_series` (single call site, once per derive) counts the held rows with that key after the `okx_transfer_coin_amount_unestablished` return, and emits one `logger.info` with the count only (no id, no amount) when the count is above zero.
**Tests (`tests/test_okx_transfer_flows_switched.py`):** `test_s5b_...` (two archive-served transfers on days 10 and 11 and one 7-day-served on today-5: exactly one line, count 2, no ids or amounts in it) and `test_s5c_...` (a 7-day-only derive logs nothing about the assumption). RED pre-fix: `s5b` finds zero lines. `s5c` is a negative guard and is green before the fix by design.
**Still unmeasured:** the flag itself. Nothing here measures it on a live account (no PROD access in this round).

### M4: an unset OKX transfer channel refuses (`services/job_worker.py`)

**Change:** on OKX, `_okx_transfer_bills is None` now returns `_refuse_incomplete_read("okx_transfer_bill_unreadable", "channel_unset", permanent=False, read="flows")` instead of reading as no transfers (`okx_transfer_flow_rows(_okx_transfer_bills or ())` is now `okx_transfer_flow_rows(_okx_transfer_bills)`). `channel_unset` matches the class-name grammar; the token is in the closed set. Transient, so the retry reads the walk again.
**Production invariant checked (`services/exchange.py`):** `fetch_daily_pnl` resets the channel to None at entry and sets it after the OKX window loop. The loop's only exits are `break`s (deadline, page cap, window complete); a raise propagates. So every non-raising opted-in OKX walk sets the channel (a tuple, empty when no transfer bill); a deadline or page-cap exit also sets it AND leaves a DQ flag that the realized verdict refuses earlier. The guard therefore fires only when the walk did not run or was replaced, and no production path was found that would turn it into a nightly refusal.
**Test:** `test_d4c_an_unset_transfer_channel_refuses_instead_of_reading_as_no_transfers` (`tests/test_okx_transfer_flows_derive.py`), driven through the harness's `patch_fetch_all_trades`, asserts FAILED, `error_kind` transient, token `okx_transfer_bill_unreadable` and marker `error_class` `channel_unset`. RED pre-guard: the derive returned DONE.
**Pre-existing OKX derive tests changed (test-file-local; `conftest.py`, `_okx_bills.py` and shared fixtures untouched).** Each patched the realized read, so the channel was never set. Without these edits the guard fails 149 tests, of which 131 are this (the other 18 are the quantstats baseline). Two forms:
- Kwarg-gated, mirroring the real walk: `tests/test_derive_broker_dailies_dualmode.py`, the `_realized_read` inside `_ccxt_key_derive_with_real_combine` sets the channel to `()` when called with `okx_transfers`.
- An added `patch("services.job_worker.get_and_clear_last_okx_transfer_read", new=lambda: ())` beside the `fetch_all_trades` patch, in `tests/test_job_worker.py` (two sites: the shared derive harness and `test_marks_failed_on_insufficient_history`), `tests/test_allocator_equity_realized_basis.py`, `tests/test_nav_mark_before_refusal.py`, `tests/test_nav_marks_compose_roundtrip.py`, `tests/test_nav_marks_derive_apply.py`, `tests/test_nav_marks_l4_read.py`, `tests/test_nav_marks_option_value.py`, `tests/test_nav_marks_writer.py`, `tests/test_okx_reach_guard.py`, `tests/test_tiny_base_derive_flags.py`. The existing `_okx_transfer_read` helper (dualmode) could not be reused as is: it is a context manager with bills, and these call sites build one patch list. The `test_job_worker.py` harness patch is unconditional across venues (non-OKX derives never read the channel); the other nine are likewise venue-agnostic.
Other test files (`test_nav_marks_reads`, `test_okx_sparse_first_mark`, `test_tiny_base_*`, ...) were failing only through helpers in the files above and needed no edit.

## Skipped issues

None.

## Deviations from the brief

- WR-01 and M1 share one commit (see M1).
- A follow-up commit signs the subType 12 refusing arms (a catch that M1's sign check had made WR-01's arms vacuous).
- This file is committed on the fix branch, not left for the orchestrator, so it cannot die with the worktree.
- M3 adds an `amount_assumed` key to coin rows (a small shape addition; the brief asked for a count at the derive, which needs the per-row marker).
- 264-REVIEW.md was not in the fork; it arrived by merging `phase-264-keybase`.

## Gates

Run from `analytics-service/` in the isolated worktree, with the main checkout's analytics venv interpreter (no gate was run in the main checkout; the results are reproducible from this branch).
- mypy: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`, the CI invocation: `Success: no issues found in 151 source files`.
- Full suite at the final source HEAD (`446cc3732`): `18 failed, 18470 passed, 104 skipped, 2 xfailed, 889 warnings in 568.27s`. The 18 failures are exactly the 17 `tests/test_metrics.py` ids plus `tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false` that 264-03-SUMMARY lists (the borrowed venv's quantstats 0.0.81 against the 0.0.86 pin); nothing else failed, and the timing flake did not fire.

_Fixer: Claude (gsd-code-fixer), iteration 1_

---

# Round 1, topic B (write bounds): WR-02 and WR-03

**Branch:** `phase-264-keybase-fixB` (from `phase-264-keybase` at `03c973a25`). **Code commits:** `38c3e8466` (WR-02), `1bb995f18` (WR-03), `ae6f87530` (fixtures, the marks pin, comment rewording). Both findings are logic changes, so both are "fixed: requires human verification" on the semantics. Findings in scope: 2. Fixed: 2. Skipped: 0.

**OKX v5 docs, fetched 2026-12-06** (page `docs-v5/en`, text-converted under `python3 -I`): Get bills details (last 3 months), `GET /api/v5/account/bills-archive`: "This endpoint can retrieve data from the last 3 months." That is the reach the 263 `_okx_archive_floor_day` encodes; the 93-day walk start is longer on purpose.

## WR-02: no OKX day older than the bills archive floor is written or deleted (`services/job_worker.py`)

**Change.** `_okx_write_floor = _okx_archive_floor_day(_utc_now())` for OKX (the helper and clock `okx_zero_lead` and the span block already use). The csv payload builders (key and strategy) skip a day older than it, and the reconcile span (`returns.index` days and `_span_named`) is filtered to days on or after it, so the delete cannot name a band day. Stored band rows are neither rewritten nor deleted, and nothing is NaN'd. An empty filtered span (a series that ended before the floor) deletes nothing instead of raising in `_reconcile_hull`. The DQ-02 terminus is unchanged (still the reach, option A): moving it to the floor would add a `flow_coverage_incomplete` flag and is a separate decision (see decisions).

**Marks carve-out (decision 1).** When marks applied, the floor is `min(floor, covered_from)`: the marks own every day from the first covered day, and 262's span rule deletes a stale row anywhere in that stretch whatever its age (`test_okx_reach_guard::test_a_stale_gap_row_after_an_old_first_mark_is_deleted`). A literal bound there turned that pin RED. Measured: with stored marks from today-100 and an unserved band transfer, the band days ARE written, and the value is the mark step (`10 / prev_nav`), not the funding-only value. A mark is an observed NAV, so no base is rolled back through an unserved transfer; the exposure left is a one-day error on a transfer day that falls between two band-day marks.

**Tests (`tests/test_okx_transfer_flows_derive.py`).**
- Harness: `TransferFakeOkx(archive_floor_ms=...)` models the venue's floor (the archive serves nothing older), `run_transfer_derive(funding=..., archive_floor_ms=...)` takes funding rows. Both default to the old behaviour.
- D5 made realistic: floor pinned at today-91 (`_okx_archive_floor_day` patched, archive fake from that midnight), bills only on served days, the transfer at today-91. Same claim as before (option A keeps the 90-day-terminus-exposed day), on a day the venue serves.
- `test_a_funding_only_day_older_than_the_archive_floor_is_not_written[key|strategy]`: floor at today-90, funding every day from today-93, a transfer held on today-91 and not served. The band days must not be written.
- `test_a_nan_day_older_than_the_archive_floor_is_not_deleted`: a served transfer IN of 1,000,000 on today-80 makes earlier NAVs negative (NaN days). A served day among them is deleted (non-vacuity), the band days are not.
- `test_a_day_the_stored_marks_own_is_still_written_from_the_marks_not_from_funding`: pins the carve-out and the value above.
- `tests/test_okx_transfer_flows_switched.py::TestSwitchedPathBandDays[key|strategy]`: the switched headline carries funding-only band days and is cut at the same csv seam.

**RED to GREEN (PROOF-01: byte backup of the fixed file, pre-fix file over it, run, `cp` back, `cmp` silent, rerun).**
- Pre-fix `job_worker.py`: `3 failed, 12 passed` in the derive file (`..._is_not_written[True]`, `[False]`: band days `2026-09-04..06` written; `..._is_not_deleted`: the same three days deleted) and `2 failed` in the switched class (band days written). Fixed: 15 passed in the derive file, 2 passed switched.
- Payload filter neutered alone (`True or ...`): the two `is_not_written` arms RED. Span filter neutered alone (`if False:`): `is_not_deleted` RED. Carve-out neutered (`pass`): the marks arm RED and the 262 stale-gap pin RED. N8 (option A reverted) against the rewritten D5: D5 RED. Each restore `cmp` silent.

**Fixtures that premised an OKX walk older than its archive floor** (test-file-local; `conftest.py`, `_okx_bills.py` and the shared harness untouched), found by the full suite (13 failures after the first change, all fixture premises):
- `tests/test_okx_sparse_first_mark.py::test_a_funding_record_on_the_reach_day_needs_no_lead`: the first row written is the floor day (or the next on a midnight), not the reach day; the no-lead intent is kept.
- `tests/test_allocator_equity_realized_basis.py` (`_run_ccxt_key_mode`, a February 2026 book) and `tests/test_job_worker.py::test_flowless_account_keeps_full_history` (a 400d-old record): the floor is patched to 1970 beside the existing terminus patch, since both pin other rules.
- `tests/test_okx_unit_switch_readers.py::_switched_account` (a 91-day bill): the floor is pinned at today-91.

**Switched path, stated.** `bills_from_day` is the reach, so the switched headline carries band days (measured: pre-fix they reach the csv) and shares the csv seam, which is now bounded. Not bounded: the `key_inputs.unit_segments` record (see decision 2).

## WR-03: the archive rebuild's live reference books transfer bills (`services/okx_archive_job.py`)

**Change (`_live_reference`).**
- The live walk opts in (`fetch_all_trades(..., okx_transfers=True)`), and the transfer channel is drained on the statement run right after the DQ flags.
- Classified with `okx_transfer_flow_rows` and refused by name like the derive: channel unset is transient `live_fetch_failed` (`live_transfers=channel_unset`); a classifier refusal is permanent `live_anchor_unusable` with `live_transfers=<closed reason>`; a coin row is `live_transfers=non_usd` (the derive's `okx_transfer_non_usd` on a path with no switch).
- Stable rows are valued by the same `ccxt_rows_to_dated_flows` at par. Deposit and withdrawal history is no longer read (the `fetch_ccxt_transfers`, `_resolve_ccxt_flow_price_index` imports are gone).
- Checked: a capped or errored typed pass records `daily_pnl_truncated_okx` or `daily_pnl_fetch_error` (the same flags the untyped pass records, `services/exchange.py` ~2148-2222), both already refused by `_check_live_realized_flags`; `daily_pnl_deadline_okx` cannot occur because the rebuild passes no deadline.

**Seam (decision 3, deviation from the brief's wording).** `flow_window_first_day` is `max(90-day retention day, _okx_archive_floor_day(now))`, not the reach. The live bills come from the walk, which the archive serves from its floor, so a seam at the reach, or at the 90-day day when the floor is later (88 to 89 days back at some dates), leaves days with no source: the archive's transfers are used only BEFORE the seam and the live ones are not served there. The later of the two gives no gap and no double count at every date. `_flow_readings` and the seam constant docs, and the two seam tests' docstrings, no longer describe an on-chain leg.

**Tests (`tests/test_okx_archive_apply.py`).** The fake `_trades` takes `okx_transfers` and fills the channel from `_Live.transfers` (a deposit is subType 11, a withdrawal 12), so the existing scenarios now run through the bills channel. `_Live.deposit_history` serves the old endpoints (patched with `raising=False`, since the job no longer imports them), `raw_transfer_bills` and `transfer_channel_unset` drive the refusals.
- RED arms on the pre-fix job (8 failed, 191 passed): the live-window bill is booked (`..._counts_once`, the withdrawal seam arm, `test_a_live_transfer_bill_is_booked_...`), a deposit-history row is not booked and the history is not read, the seam is never earlier than the floor, a coin transfer refuses `live_transfers=non_usd`, a classifier reason is named, an unset channel is a transient stop. Fixed: the whole file passes (199 tests at the code commit, before the docstring edits).
- Neuters, each alone, restore `cmp` silent: seam `max` removed (seam arm RED), coin refusal removed (coin arm RED), channel `None` read as empty (unset arm RED).
- The claim-budget arm moved its sleeping fake from `fetch_ccxt_transfers` to `fetch_all_trades` (the job no longer makes the third crawl).

## Decisions and residuals for the orchestrator

1. **Marks carve-out.** The brief says band rows are neither rewritten nor deleted; a marked key's band days are, by design (above). Alternative: bound them too and drop the 262 stale-gap pin, which risks a stale daily row beside a mark-step row (double count). Kept the carve-out; the owner of 262's rule should confirm.
2. **`key_inputs.unit_segments` still carries band days.** Measured on the switched key derive: csv starts at the floor day, the USD segment's first points are the three band days (`n=80`). `_unit_segments_payload` takes the unfiltered `returns`, and `_carry_older_points` only keeps stored points older than the fresh ones. So the founders' switched accounts refresh funding-only band points in the segment record each night, which then freeze. Not fixed (outside the csv seam the brief named, and the carry logic needs its own look). Suggest a topic C item: pass the floor-bounded headline to `_unit_segments_payload` at both call sites and let the stored band points carry.
3. **Seam = later of retention day and archive floor** (above). The pure archive floor is equally gap-free; `max` keeps the 90-day day the seam docs and 263/262 tests pin.
4. **DQ-02 terminus left at the reach** (review WR-02 step 3, IN-09): it still cannot fire on real OKX data, and nothing flags the band as unserved. Moving it to the floor would stamp `flow_coverage_incomplete` on a band transfer, a user-visible change, so it is not made here.
5. **Key-mode `<2`-day short exit** (`_measured` upsert) is not bounded: it writes at most one interpretable day, and that day being in the band needs a series with no other measured day. Recorded, not fixed.
6. **`dropped_day_pnl` / `tiny_base_days` and the unbounded delete.** In the negative-NAV key-mode run both are empty (the guard NaNs are not stated). A tiny-base band day would be stated while its stored row now survives, which the compose reads as `key_inputs_mismatch` (loud, not silent); not demonstrated, it needs a band base below the tiny floor.
7. **Switched or coin accounts and the rebuild.** A coin transfer inside the live window now refuses the rebuild (`live_transfers=non_usd`, permanent). Before, a priced coin deposit was valued. The rebuild already stops on a non-USD archive file, so no new class of account is shut out, but the founder's switched keys would need the switch-aware valuer first.
8. **Unmeasured.** WR-02 step 1 (does a PROD key's `bills-archive` return anything older than the floor) is still the 264-07 measurement; the fix rests on the docs sentence above. `_live_reference`'s `supabase` parameter is now unused (signature kept; callers unchanged).

## Gates (topic B)

Run from `analytics-service/` in the isolated worktree with the main checkout's venv interpreter.
- mypy strict, the CI invocation: `Success: no issues found in 151 source files` at `ae6f87530`.
- Full suite at `ae6f87530` (source and tests; this record is docs only): `18 failed, 18480 passed, 104 skipped, 2 xfailed, 891 warnings in 1084.39s`. The 18 failures are exactly the 17 `tests/test_metrics.py` ids and `tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false` (the baseline); the timing flake did not fire. An earlier run before the fixture edits showed 31 failures, the 13 extra ones being the fixtures above.

# Round 1, topic C (the switched `unit_segments` band points)

**Branch:** `phase-264-keybase-fixC` (from `phase-264-keybase` at `dbf6e82fd`). **Code commit:** `67e56b47a`. One finding (topic B's decision 2, data integrity on the switched OKX keys), a logic change: fixed, requires human verification on the semantics. Findings in scope: 1. Fixed: 1. Skipped: 0.

## The finding: the USD segment wrote the band days funding-only (`services/job_worker.py`)

**Defect.** Topic B bounded the csv upsert and the reconcile delete at `_okx_archive_floor_day`, but the switched derive passed the unbounded headline to `_unit_segments_payload`, so the USD segment of the `unit_segments` record (on the `key_inputs` row in key mode, on `strategy_analytics` in strategy mode) began at the band days between the 93-day reach and the floor. The archive never serves those days, so the points are funding-only, refreshed each night and frozen once they age past the reach.

**Change.** `_okx_write_floor` (with its marks carve-out, unchanged) moved from just above the csv payload builders to just above the key-mode compose epilogue's definition. The epilogue has a second call site, the key-mode `<2`-day exit, which runs before the old position, so the floor had to exist earlier. A new `_segment_returns` is `returns` cut to days on or after that floor (all of `returns` when the floor is `None`, that is any non-OKX venue). Both `_unit_segments_payload` call sites (the key epilogue and the strategy pre-stamp) take `_segment_returns` instead of `returns`. No parameter, helper or abstraction was added. The csv seam reads the same variable as before.

**How the carry behaves.** `_carry_older_points` keeps every stored point dated before the first fresh point, so with the fresh series starting at the floor:
- a band point the record already stores carries unchanged (the stored value, not a recomputed one);
- a band point not stored is not written;
- points far older than the band (the 263 SC-1 / 264 SC-1 points) carry as before: pinned at a point dated today-200 (value kept) in the test.

On a first switched derive the R2-03 seed (`stored_usd_rows`, the stored csv rows through S) is cut the same way, so a stored csv band row seeds the segment and a band day with no stored row is absent.

**Marks carve-out, stated.** The segment shares the csv seam's variable, so it follows the same rule: when marks applied, the floor is `min(floor, covered_from)`. A band day the marks own is written to the csv from the mark step (an observed NAV) and the segment carries it from the same series. Where no marks cover the band the segment is bounded exactly like the csv.

**Disclosure lists (`unpriced_days`, `withheld_days`).** `final_returns` also feeds `final_days`, the set of days the headline has a figure for, which filters those two lists. A band day is no longer in `final_days`, so a band day that the switched builder names unpriced or withheld (a missing close, or a mixed day) is now named in the list where before the funding-only figure suppressed it. That is the honest direction (the day has no point), and it needs a switch or a missing close inside a 3-day band, which the founder accounts do not have. Not tested.

**Tests (`tests/test_okx_transfer_flows_switched.py::TestSwitchedSegmentsHonourTheArchiveFloor`).**
- `test_no_band_point_is_newly_written_and_a_stored_one_survives_unchanged[key|strategy]`: funding every day from today-93, floor at today-90. Night one: the USD segment holds no band day and starts at or after the floor. Night two: the stored record gains a band point (today-92, value 0.12345) and an old point (today-200, value 0.5); both survive with their stored values and the only band day in the segment is the stored one.
- `test_a_band_day_the_stored_marks_own_stays_in_the_segment_as_the_csv_keeps_it`: marks daily from today-100; the three band days are in the csv and in the segment.

**RED to GREEN (PROOF-01: byte copy of the fixed `job_worker.py`, the pre-fix file written over it, run, `cp` back, `cmp` silent, rerun).**
- Pre-fix `job_worker.py`: `2 failed, 1 passed`. Both band-point arms fail at the first segment assertion (`band days the archive does not serve were written funding-only`, the three band days named). The marks arm passes pre-fix by construction (the unbounded series already includes the marks' days); it is a pin, and only the carve-out neuter below bites it. Because the pre-fix run stops at the first assertion, the "stored band point survives unchanged" half was not itself shown RED by this run; it is covered in GREEN and by the neuters, not independently RED.
- Fixed: `3 passed`; the whole file `19 passed` after the restores.
- Neuters, each alone, each followed by `cp` and a silent `cmp`: key call site back to `returns` (the `[key]` arm RED), strategy call site back to `returns` (the `[strategy]` arm RED), carve-out removed (`pass` in place of the `min`; the marks arm RED).

## Decisions and residuals for the orchestrator

1. **The coin segment has the same defect, and it is NOT fixed here.** `coin_points` comes from `switched.coin_returns`, which is unbounded, and `_carry_older_points(stored_coin, coin_points)` drops stored points dated at or after the first fresh coin point. Measured on the strategy path with a scratch test (not kept): a stored record with sentinel coin values 0.777 on today-10 and today-9, `OKX_BILLS_REACH_DAYS=10`, floor patched to today-8. After the derive both coin points were `0.0` (rewritten; the sentinel did not carry). So a coin day in the band is overwritten each night from the bills read, not carried. The brief names the USD segment; the coin fix is its own decision (the coin returns are native-unit and the band base question differs), so it is a candidate for topic D or a routed item. The founder's switch is months old, so this is the live case.
2. **Not changed:** the DQ-02 terminus, the `<2`-day short exit's `_measured` upsert, and topic B's other residuals.
3. **Moved, not duplicated:** `_okx_write_floor` is now computed once, earlier. The clock is read a few lines earlier than before, within the same derive; no behaviour depends on the gap.

## Gates (topic C)

Run from `analytics-service/` in the isolated worktree, with the main checkout's venv interpreter. No PROD access, no Docker.
- mypy strict, the CI invocation: `Success: no issues found in 151 source files` at `67e56b47a`.
- Full suite at `67e56b47a` (clean tree, so bound to that commit): `18 failed, 18483 passed, 104 skipped, 2 xfailed, 889 warnings in 558.60s`. The 18 failures are exactly the baseline ids in `264-03-SUMMARY.md` (17 in `tests/test_metrics.py`, plus `tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false`); the job07 timing flake did not fire.

# Round 1, topic D (the switched coin segment's band points)

**Branch:** `phase-264-keybase-fixD` (from `phase-264-keybase` at `41dea3f1d`). **Code commit:** `4ceeef2df`. One finding (topic C's decision 1, data integrity on the switched OKX keys, the founder's live case), a logic change: fixed, requires human verification on the semantics. Findings in scope: 1. Fixed: 1. Skipped: 0.

## The finding: stored coin points in the band were rewritten each night (`services/job_worker.py`)

**Defect.** In the switched `unit_segments` record, `coin_points` came from the builder's unbounded `switched.coin_returns`. `_carry_older_points(stored_coin, coin_points)` drops every stored point dated at or after the first fresh point, so a coin day between the bills reach and the archive floor was rebuilt each night from a read that never sees it. Topic C measured stored coin sentinels rewritten to `0.0`.

**Change.** `_unit_segments_payload` takes a keyword `write_floor: str | None = None` and drops fresh coin points dated before it. Both call sites (the key-mode epilogue and the strategy pre-stamp) pass `_okx_write_floor`, the variable topic C already computes (archive floor, marks carve-out included, `None` off OKX). The fresh coin series then starts at the floor, so `_carry_older_points` carries a stored band coin point unchanged and a band coin point that is not stored is not written. Coin points far older than the band carry as before. Days from the floor on are written normally. No helper or abstraction was added; a keyword is the smallest consistent change (the coin returns are builder output, not part of `_segment_returns`).

**Marks carve-out, stated.** The coin segment follows the shared floor variable like the USD segment, so with applied marks the floor is `min(floor, covered_from)`. Coin days are native-unit returns that the builder computes from bills, not from the marks, so the carve-out only lowers the bound; it never adds a coin point.

**Disclosure consequence of the same change, stated.** On a derive with no stored record (a first switched derive), the coin segment now starts at the floor, so the existing SF2-03 gap rule names the band coin days (first coin return day up to the first coin point) in `withheld_days`, where before they had points. That is the honest direction: those days have no point and the chart must not draw across them. With a stored record the first point is the stored one, so no gap is named (the founder case). A side effect on the series runner: on a switched strategy with no marks, `marks_covered_from` is the oldest named day, so on that first derive it is the first coin return day, which precedes the first csv row (the csv write is bounded at the same floor). It lands before the first row, not inside the series, so it is not an interior hole.

**Residual, not changed.** A stored record whose coin segment has a hole inside the band (a band day never stored, older points present) does not name that hole, because the gap rule only looks at days before the first point. That state cannot arise from this fix (it only drops fresh points; the stored record is carried as it was) and the founder's record stores the band days from the earlier unbounded derives.

**Tests (`tests/test_okx_transfer_flows_switched.py`, floor patched to today-8, switch S at today-14, band today-13 .. today-9).**
- `TestSwitchedCoinSegmentHonoursTheArchiveFloor::test_no_band_coin_point_is_newly_written[key|strategy]`: the coin days today-8 .. today-1 are written (non-vacuity), no band coin day is, and the band is named in `withheld_days`.
- `...::test_a_stored_band_coin_point_survives_unchanged_and_later_days_are_written[key|strategy]`: second night over a stored record with sentinel coin values on two band days (today-13: 0.777, today-10: 0.333) and on today-200 (0.5). All three carry with their stored values, the only band days in the segment are the two stored, and the days from the floor on equal what the derive computes.
- `TestBandDaysTheBuilderNamesAreNamedInTheDisclosureLists` (both modes): a band day with no stored close is in `unpriced_days`; the band mixed days (holdings missing one day) are in `withheld_days` and not in `unpriced_days`. Funding is present on every day in both.

**RED to GREEN (PROOF-01: byte copy of the fixed `job_worker.py` in a scratch slot, the topic C file written over it, run, `cp` back, `cmp` silent, rerun).**
- Topic C `job_worker.py` (`git show HEAD:...`): `4 failed, 23 passed`. The four are the two coin tests in both modes. `test_no_band_coin_point_is_newly_written` fails with `coin days the archive does not serve were written: [today-13 .. today-9]`; `test_a_stored_band_coin_point_survives...` fails with `the stored band coin point at today-13 was rewritten`. The two halves are independent tests, so the "stored point survives" half is itself RED, which topic C's USD test was not.
- Fixed: `27 passed` (whole file).
- Neuters, each alone, each followed by `cp` and a silent `cmp`: key call site `write_floor=None` (the two `[key]` coin tests RED, 2 failed), strategy call site `write_floor=None` (the two `[strategy]` coin tests RED, 2 failed).
- **Disclosure tests are a pin, not RED on the pre-topic-C code, and that is a measured finding, not an omission.** Against `67e56b47a~1:analytics-service/services/job_worker.py` (byte-backed up and restored, `cmp` silent) the `unpriced_days` and `withheld_days` lists were identical to the current ones on every fixture tried (missing close at today-11 and today-6, mixed days, floors at today-7, -8, -10 and -200, both modes). A day the builder names has no headline figure there either (a withheld mixed day is NaN, a day with no close has no return, and a USD-side funding day on such a day is left out by the builder). So topic C's note that the funding-only figure "suppressed" such a day does not occur on a reachable path I could build; the lists were not changed by topic C on these inputs. The pin bites when the lists are dropped: neutering both list builds (`withheld_days = []`, the `unpriced_days` comprehension to `if False`) turns all four tests RED (`4 failed, 23 passed`), then restored with a silent `cmp`.

## Decisions and residuals for the orchestrator

1. **Topic C's note on the disclosure lists should be read as "no change observed", not "now named".** If a path exists where a builder-named band day carries a headline figure, I could not construct it (marks carve-out lowers the floor to the marks' first day, so marked band days stay in `final_days` either way).
2. **First derive of a new switched account names its band coin days withheld** (above). Not a regression for the founder (stored record), but it is the one visible behaviour change on a fresh derive.
3. **Not changed:** `_okx_write_floor`, `_segment_returns`, the DQ-02 terminus and topic B's other residuals.

## Gates (topic D)

Run from `analytics-service/` in the isolated worktree with the main checkout's venv interpreter. No PROD access, no Docker.
- mypy strict, the CI invocation: `Success: no issues found in 151 source files` at `4ceeef2df`.
- Full suite at `4ceeef2df` (source and tests; this record is docs only): `18 failed, 18491 passed, 104 skipped, 2 xfailed, 889 warnings in 552.46s`. The 18 failures are exactly the baseline ids in `264-03-SUMMARY.md` (17 in `tests/test_metrics.py`, plus `tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false`); the job07 timing flake did not fire.

# Round 2, topic E (R2-WR-01 and R2-WR-02)

**Branch:** `phase-264-keybase-fixE` (from `phase-264-keybase` at `a9686b8c0`). **Code commit:** `bf54ee2ce`. Two MEDIUM findings, both logic changes: fixed, requires human verification on the semantics. Findings in scope: 2. Fixed: 2. Skipped: 0.

## What changed (`services/job_worker.py`)

- **R2-WR-01 (estimated labels).** In `_unit_segments_payload`, after `fresh_usd_start` is taken from the builder's unbounded USD start, `if write_floor is not None: fresh_usd_start = max(fresh_usd_start, write_floor)`. The stored `estimated_days` (and `withheld_days`, a harmless union) older than the floor are now carried, so a band estimated day keeps its label while its USD point carries. `write_floor` is the existing marks-carved floor (`_okx_write_floor`), the same bound `final_returns` arrives under.
- **R2-WR-02 (coin bound).** `write_floor` used to drive the coin filter too, so with marks starting before the band the carve-out lowered it below the band and the coin filter passed every band coin point. A new keyword `coin_floor` now drives the coin filter alone. `_okx_archive_floor` is the raw `_okx_archive_floor_day(...)` (None off OKX), `_okx_write_floor` starts as that and keeps the marks carve-out for the csv and the USD segment, and both call sites (key epilogue, strategy pre-stamp) pass `coin_floor=_okx_archive_floor`.
- Deviation from the review's snippet, stated: the reviewer showed one `write_floor=_okx_archive_floor` for both call sites. That would also cut the USD label carry at the raw floor and drop the carve-out for it. Two keywords keep the USD side on the carved floor, as the csv and USD points are, and put the raw floor on the coin side only.

## Tests (`tests/test_okx_transfer_flows_switched.py`)

- `TestSwitchedCoinSegmentHonoursTheArchiveFloor::test_a_stored_band_coin_point_survives_when_the_marks_start_before_the_band[key|strategy]`: the marked twin (daily marks from today-100), sentinels 0.777 on today-13 and 0.333 on today-10, floor today-8. Both stored band points survive, only they are in the band, days from the floor on equal the derive's own, and night one wrote no band coin day.
- `TestAStoredBandEstimatedDayKeepsItsLabel::test_a_stored_estimated_day_in_the_band_is_still_named_on_the_second_night[key|strategy]`: two nights on the mixed-holdings fixture. Night one under a far-old floor stores all six estimated days (today-13 .. today-8); night two under floor today-10 puts today-13 .. today-11 in the band and must still list all six, with their USD points carried.

## RED to GREEN (PROOF-01)

Byte copy of the fixed `job_worker.py` made with `cp`; the pre-fix source (`git show` of the previous head) written over it; run; fixed copy restored with `cp` and a silent `cmp`; run again.
- Pre-fix source, whole file: `4 failed, 27 passed`. The RED lines:
  - `AssertionError: the stored band coin point at today-13 was rewritten` (key and strategy)
  - `AssertionError: a stored band estimated day lost its label: ['2026-11-26', '2026-11-27', '2026-11-28']` (key and strategy; the three post-floor days only, the three band days dropped)
- Fixed source: `31 passed` (whole file), `cmp` silent after the restore.
- On the first draft the coin twin's non-vacuity assertion (no band coin day newly written on night one) came first and was itself RED on the old head; it now sits after the survival assertions so the RED above is the sentinel one the reviewer measured.
- Not done: separate per-call-site neuters of `coin_floor` / `write_floor`. Both modes are RED on the old source, which covers both call sites jointly.

## Decisions and residuals for the orchestrator

1. First-night behaviour is unchanged: a band coin day is not newly written on any key, marked or not, and is named in `withheld_days` by the SF2-03 gap rule when no stored record exists.
2. Not changed: the R2-IN items, the marks carve-out for csv and USD, the DQ-02 terminus.

## Gates (topic E)

Run from `analytics-service/` in the isolated worktree with the main checkout's venv interpreter. No PROD access, no Docker.
- Touched file plus `tests/test_okx_transfer_flows*.py`, `tests/test_unit_switch*.py`, `tests/test_okx_unit_switch*.py`, `tests/test_job_worker.py`: `536 passed, 1 skipped`.
- mypy strict, the CI invocation: `Success: no issues found in 151 source files` at `bf54ee2ce`.
- Full suite at `bf54ee2ce` (source and tests; this record is docs only): `18 failed, 18495 passed, 104 skipped, 2 xfailed, 889 warnings in 564.19s`. The 18 failures are the known baseline (17 in `tests/test_metrics.py`, plus `tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false`); the job07 timing flake did not fire. Nothing else failed.


# Round F (SFH3-M1 and R3-WR-01), past the three-round review limit

**Branch:** `phase-264-keybase-fixF` (from `phase-264-keybase` at `149a78653`). **Code commit:** `50baa74db`. Two MEDIUM findings, both logic changes: fixed, requires human verification on the semantics. Authority: the founder's ruling recorded in `264-CONTEXT.md` ("Fourth fixer round, past the three-round review limit"). Findings in scope: 2. Fixed: 2. Skipped: 0.

## What changed (`services/job_worker.py`)

- **SFH3-M1 (hunter's variant).** `_unit_segments_payload` takes a keyword `unfloored_returns`, and both call sites (the key-mode epilogue and the strategy pre-stamp) pass `returns`, the headline before the write floor cut it. After the carry and the R2-03 seed, `if not usd_points and unfloored_returns is not None:` the USD segment is built from the unfloored headline, and `final_returns` is set to that same series. Nothing else moves: the coin floor (`coin_floor`) is untouched, the csv write bound is untouched, and a derive whose floored series has any USD point behaves exactly as before.
- **R3-WR-01.** The estimated and withheld labels are carried up to the first fresh USD point, the seam the points use: `fresh_usd_start = max(fresh_usd_start, fresh_usd_points[0]["date"] if fresh_usd_points else write_floor)`, in the existing `if write_floor is not None:` block. This is the reviewer's one line, with the names at head.

## Which SFH3-M1 variant, and why

I tried the simpler variant first: on a first derive with no stored record of this switch, pass the unfloored `returns` instead of `_segment_returns` (condition `_stored_unit_switch(_stored_segments) != _unit_switch`). It cured the empty segment, and the new arms passed under it. It did not hold against the code base: it turned topic C's committed arm `TestSwitchedSegmentsHonourTheArchiveFloor::test_no_band_point_is_newly_written_and_a_stored_one_survives_unchanged[key]` and `[strategy]` RED (`2 failed, 37 passed`). That arm's night one is a first derive whose S (today-14) is far newer than the band, and topic C's rule is that no funding-only band day is newly written there. The simple variant dropped that rule for every first derive, not only for the one whose segment would be empty. So I fell back to the hunter's version, which acts only when the segment would otherwise have no point; topic C's arm passes unchanged. The simple variant's diff is not kept.

## Deviation from the hunter's snippet, stated

The snippet rebuilt `usd_points` only. I also set `final_returns` to the unfloored series, because `final_days` (the days the headline has a figure for) is read from `final_returns` and filters `unpriced_days`, `withheld_days` and the fresh estimated labels. Left floored, a day written as a USD point would not be in `final_days`, so an estimated day in the band would get its point and lose its label. The effect of the reassignment is confined to the fallback path (`usd_points` empty), and `final_days` then holds every unfloored day, including days after S. Those feed only the filters above. Nothing else reads `final_returns` after the reassignment. It is load-bearing: neutering only that line (the points still built from the unfloored series) turns the two `floor-today-6` estimated-label arms RED (`AssertionError: None`, the `estimated_days` key absent).

## Disclosure lists agree with the points written

Measured in both modes on the real harness:
- Floors today-12 and today-8, S today-14, no marks, no record: the USD segment equals what a floor at today-200 writes (the `main` behaviour, 5 points ending at S), `from_day` is its first point, `to_day` is S, no USD point day is also in `unpriced_days` or `withheld_days`, the band coin days stay unwritten and named in `withheld_days` (the coin floor stays).
- Mixed fixture (S today-8, estimated days today-13 .. today-8): at floor today-6 (every USD day older than the floor) all six USD points are written and all six labels are listed. At floor today-10 (USD days from the floor on exist) the three days from the floor on are written and labelled, today-13 .. today-11 are neither, exactly as before. In both, `estimated_days` equals the mixed days that have a USD point, and no written day is withheld or unpriced.
- Two topic D pins already sit on the fallback geometry and stayed green: `TestBandDaysTheBuilderNamesAreNamedInTheDisclosureLists::test_a_band_day_with_no_close_is_named_unpriced` (founder fixture, S today-14, floor today-8) and `::test_a_band_mixed_day_is_named_withheld_and_not_unpriced` (mixed fixture, S today-8, floor today-7). With the floor-today-6 arm that is one arm per list.

## Tests (`tests/test_okx_transfer_flows_switched.py`, 10 new arms, key and strategy through `run_switched_derive`)

- `TestAFirstSwitchedDeriveInTheBandStoresItsUsdSegment::test_a_first_derive_with_s_older_than_the_floor_stores_a_non_empty_usd_segment[floor-today-12|floor-today-8 x key|strategy]` (4): no stored record, no marks.
- `...::test_the_estimated_labels_are_listed_exactly_for_the_usd_days_written[floor-today-10|floor-today-6 x key|strategy]` (4).
- `TestTheFirstMarkDayOfAnEstimatedKeyKeepsItsLabel::test_the_first_mark_days_estimated_label_survives_the_second_night[key|strategy]` (2): marks from today-10 (a mixed day) to today-4, two nights, the second with `OKX_BILLS_REACH_DAYS` patched to 12 and the floor at today-200. A chain probe over reaches 93, 20, 14, 12, 10, 8, 6 showed the unfixed source keeps the label at 14 and loses it from 12 on, in both modes. A jump straight to a reach of 6 does not reproduce it (it passed on the unfixed source), so 12 is the value the arm uses.

## RED to GREEN (PROOF-01: byte copy of the fixed `job_worker.py` with `cp`, the pre-fix file written over it, run, the fixed copy `cp`ed back, silent `cmp`, rerun)

- Pre-fix `job_worker.py` (the head `149a78653` file): `8 failed, 33 passed` on the whole file. The RED lines:
  - `AssertionError: the reader drops the whole record on an empty USD segment` (floor today-12 and today-8, key and strategy: 4 arms)
  - `AssertionError: []` at the `estimated_days` assertion (floor today-6, key and strategy: 2 arms; the pre-fix record holds no USD point and no label)
  - `AssertionError: the first-mark day lost its estimated label: ['2026-11-23', '2026-11-24', '2026-11-25']` (key and strategy: 2 arms; the day `2026-11-26` is the first mark, its point carries and its label is lost)
- Fixed source: `41 passed` (whole file), silent `cmp` after the restore, `41 passed` again.
- The two `floor-today-10` estimated-label arms pass pre-fix: they are pins on the unchanged non-fallback behaviour, not RED.
- Neuter, `final_returns` reassignment only: `2 failed, 39 passed` (the floor-today-6 arms, above), restored with a silent `cmp`.

## Decisions and residuals for the orchestrator

1. **The fallback writes USD points for days older than the floor, and the csv does not.** The csv write stays bounded at `_okx_write_floor`, so on a fallback derive the segment holds points (funding-only band-age days, the same days `main` writes) with no csv row behind them. Once stored they are frozen by the carry, like any stored band point. This is inherent to building the segment from the unfloored headline; the alternative (an empty segment, refused whole by the reader) is the defect.
2. **The fallback also fires on a later night** when a stored matching record carries an empty USD segment and the fresh floored series is empty; it then builds from the unfloored headline, which heals such a record when the derive still reads USD days, and changes nothing when it does not. This is by reading, not tested. No record with an empty USD segment has shipped (the defect was introduced in this phase), so this is not a migration.
3. **Not changed:** the coin floor, the csv write bound, R3-IN-01 to R3-IN-07, SFH3-L1 to L3 and IN-E (LOW and INFO, recorded in the review only).

## Gates (round F)

Run from `analytics-service/` in the isolated worktree with the main checkout's venv interpreter (the worktree has no venv of its own). No PROD access, no Docker.
- Touched file plus `tests/test_okx_transfer_flows*.py`, `tests/test_unit_switch*.py`, `tests/test_okx_unit_switch*.py`, `tests/test_job_worker.py`, `tests/test_okx_reach_guard.py`: `562 passed, 1 skipped`.
- mypy strict, the CI invocation (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 151 source files` at `50baa74db`.
- Full suite at `50baa74db` (clean tree, so bound to that commit; this record is docs only), `pytest tests -q`: `18 failed, 18505 passed, 104 skipped, 2 xfailed, 889 warnings in 616.56s`. The 18 failures are exactly the baseline: the 17 `tests/test_metrics.py` ids plus `tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false`. The job07 timing flake did not fire. Nothing else failed.

## Round 4, R4-WR-01 (test only, orchestrator, 2026-12-06)

R4-WR-01 is a MEDIUM test gap, not user-facing. The code at head is correct, so there is no fixer round. The reviewer's measured arm was added as `TestAFirstSwitchedDeriveInTheBandStoresItsUsdSegment::test_the_fallback_waits_for_the_carry_and_the_seed` (key and strategy). Night 1 takes the fallback. The stored USD values are then overwritten with 0.777, and night 2 must carry them all. A first derive with stored csv rows through S must store exactly the two seeded rows.

PROOF-01, with a byte backup of `services/job_worker.py`; each neuter was restored by `cp`, and a silent `cmp` confirmed the file:
- Head: 2 passed.
- Fresh-only condition (`not fresh_usd_points`): RED. Night 2 holds rebuilt values (`assert {-0.000716..., 4.75e-05, ...} == {0.777}`).
- Always-fire (`if unfloored_returns is not None`): RED, 2 failed.
- The reviewer measured the seed-order neuter RED in round 4; it was not re-run here.
- After restore, the whole file: 43 passed.

mypy is unaffected: the CI scope is `services/ routers/ models/ main*.py sentry_init.py`, and no source changed.

Round 4 LOW and INFO stay in 264-REVIEW.md only (R4-L1, R4-L2, R4-IN-01, SFH4-L1, SFH4-L2, SFH4-IN-1, SFH4-IN-2). Review is closed after round 4.
