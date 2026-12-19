---
phase: 268-allocbook-an-allocator-s-book-is-composed-from-honest-inputs
reviewed: 2026-12-09T16:02:35Z
round: 3
depth: deep
files_reviewed: 21
files_reviewed_list:
  - analytics-service/services/allocator_positions.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/fixtures/departed_anchor_payloads.json
  - analytics-service/tests/test_allocator_equity_departed.py
  - analytics-service/tests/test_allocator_equity_writer_basis.py
  - analytics-service/tests/test_allocator_positions.py
  - analytics-service/tests/test_allocator_positions_non_ccxt.py
  - analytics-service/tests/test_persist_holdings_conflict_target.py
  - docs/runbooks/marksource-okx-history-correction.md
  - src/__tests__/holdings-history-reader-census.test.ts
  - src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.test.tsx
  - src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx
  - src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.withheld.test.tsx
  - src/app/(dashboard)/allocations/widgets/lib/chart-gaps.test.tsx
  - src/app/(dashboard)/allocations/widgets/lib/chart-gaps.tsx
  - src/lib/departed-history.test.ts
  - src/lib/departed-history.ts
  - src/lib/okx-cash-cutoff.ts
  - src/lib/portfolio-exposure.test.ts
  - src/lib/portfolio-exposure.ts
  - supabase/migrations/down/20261011120000-rollback.sql
findings:
  critical: 0
  warning: 0
  info: 5
  total: 5
  necessity: 0
round_2_findings:
  critical: 0
  warning: 1
  info: 5
  total: 6
round_1_findings:
  critical: 1
  warning: 2
  info: 8
  total: 11
status: issues_found
---

# Phase 268: Code Review Report

**Reviewed:** 2026-12-07T20:57:37Z
**Depth:** deep
**Files Reviewed:** 18 (TODOS.md is in the diff but is a ledger, not source)
**Status:** issues_found

Severity mapping used in the frontmatter: HIGH maps to `critical`, MEDIUM to `warning`, and LOW and INFO to `info`. Each finding carries its project severity in its title.

## Summary

I reviewed the 19-file source diff `5633b72da..HEAD` (excluding `.planning`) against `268-CONTEXT.md`, the ROADMAP Phase 268 success criteria and the plan SUMMARYs. I read every changed file, traced the compose-job changes through `read_native_key_inputs`, `hole_segment_ends`, `stitch_shared_account`, `_stitch_owned_window`, the compose segment loop and the `stitch_sources` selection, and traced the TS change through `fetchHoldings`, `oneKeyPerAccountDay` and the chart-gaps renderer.

Verification run (read-only):

- `npx vitest run` on the census, `portfolio-exposure.test.ts` and `allocations/widgets`: 54 files, 554 tests passed.
- Scratch pytest arms, kept outside the tree and run from `analytics-service/` with `-p tests.conftest`, reuse the phase's own fixtures. They proved CR-01 and WR-01 empirically and settled IN-01. Their output lines are quoted in the findings.

**Clean, by reading and by test:**

- **DEBT-01 withheld-day logic.** The boundary is inclusive and correct: a string compare on `YYYY-MM-DD` treats 2026-10-28 as withheld and 2026-10-29 as measured. The venue match is lower-cased. Withheld days are taken from `fetchHoldings`' counted rows, after D-11, so a non-counted key's row neither withholds nor shows. A withheld day goes into `covered` for the plain detector, so plain and withheld spans never overlap. `withheldSpans` merges consecutive days, and the merged list is sorted by start. A withheld day on a domain edge stays in `observed`, so its band is still drawn.
- **DEBT-08.** The partly empty stitched account keeps HEAD's outcome. The new all-empty block only reads `empty_basis_keys`, and the join and `writer_basis_mismatch` path are untouched. No counter double counts. All members in `empty_basis_keys` means every member is registered, so `_members_with_basis == len(source_ids)+1` and the absent trigger cannot fire for the same account. `empty_nonstitched_keys` excludes every stitch source and every joined kept key, so it is disjoint from the stitched counters. `writer_basis_absent_stitched` and `writer_basis_empty` appear nowhere in `src/`, so no closed TS flag set breaks.
- **DEBT-13.** The constant, the 42P10 branch and the `APIError` import are all gone, with no stray reference (`git grep PRE_D10` hits only the test that asserts absence). The down-migration header orders the writer first.
- **The census can fail.** Its self-tests plant an unclassified reader, a count change, a stale row, a bad class and a series reader that only imports the constant, and each one goes red. I spot-checked the files that name `allocator_holdings` but are not censused (`unit_switch.py`, `account_identity.py`, `allocator_equity_derive.py`, `live-holdings-summary.ts`, `scope-ref.ts`, `scenario/commit/route.ts` and others). Each mentions the table only in a comment, a docstring or a log string, or reads through a helper that is censused.

**Not clean:**

- **CR-01 (HIGH).** The DEBT-09 stitch-source refusal fires on holes in days the source does not own in the joined series. The book turns `key_inputs_mismatch`/untrustworthy while the curve stays byte-equal.
- **WR-01 (MEDIUM).** A malformed or non-positive native field on a departed or stitch-source row now refuses the whole book permanently as INPUT_CORRUPT. The same field on a counted key leaves only that key out by name, and the book stays trustworthy. The writers can store a value this reader rejects.
- **WR-02 (MEDIUM).** CONTEXT chose "its own band title" as the way to name a withheld span. When the chart renders, that title is not perceivable, so neither the reason nor the cutoff day can be seen. Spans under 5 days look identical to "No data".

What was run and what rests on reading only: CR-01's refusal and equal curve, WR-01's departed/counted contrast and IN-01 were run. The two Fix snippets were not run (they are sketches, and their acceptance arms are given). The exits in IN-03 were traced by reading. The pointer-events behaviour in WR-02 is read from the SVG/DOM semantics, not checked in a browser.

Necessity: I read `necessity-review.md`. No finding qualifies: every new guard sits on worker-written JSONB, which is a trust boundary, or on a real state.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01 (HIGH): The stitch-source hole refusal fires on holes the joined series never contains

**File:** `analytics-service/services/job_worker.py:20381-20389` (detection), `:20687-20692` (narrowing), `:21250-21253` (blocking)

**Issue:** `stitch_source_hole_candidates` judges `hole_segment_ends` over the source's whole row: every return, flow and dropped-P&L day. `stitch_shared_account` takes only the days the source owns (`_stitch_owned_window`, `allocator_equity_derive.py:785-804`), which is `[own first return day, next member's first return day)`. A source whose row runs past the next member's first day has holes there that never reach the stitched series. Those days come from the next member. The book is still refused as blocking `key_inputs_mismatch`.

**Evidence (run):** In the phase's fixture (`_STITCH_WINDOWS`, `_member_rows`), key-B's row runs to day 12 and key-M's first return day is 11, so key-B does not own day 11. Marking key-B's `_iso(11)` unpriced (return dropped, via the phase's own `_source_with_unpriced_day`) gives:

```
BASE [] None
HOLE@11 ['key_inputs_mismatch'] 1 False
CURVE_EQUAL True
```

The curve is equal on every day, but the book goes from trustworthy with no reasons to untrustworthy with `key_inputs_mismatch` and `stitch_source_hole_keys == 1`.

**Reachability:** `stitch_sources` (`job_worker.py:19920-19940`) are members whose first return day is earlier than the kept key's, and they are not in the working pool. In practice that is the account's former kept key after it failed or was marked. Its frozen row covers history up to the failure, which overlaps the new kept key's window. The two keys read the same account, so a missing BTC close in that overlap is a hole on both. The kept key splits it correctly, and the source's copy then refuses the whole book.

This reachability is traced by reading. How often it happens on PROD is not measured.

The refusal lasts as long as the source stays eligible and non-working (IN-03 lists the exits). The new log line (`:21177-21182`) tells the owner that removing the key is "the only exit". None of the tests cover a hole outside the owned window: the negative arms only test holes before the first event or after the last.

**Fix (minimal):** Judge the source's holes inside its owned window only, so the check matches what the stitch actually sums. The snippet below is an unrun sketch:

- `_stitch_owned_window` and `_owns_day` are private to `allocator_equity_derive.py`. Export them or add a small public helper there.
- Keep the source's dropped-P&L days in the event set, as the current check does.

The acceptance condition is the pair of arms that follows the sketch.

```python
# in the stitch loop, after `stitched_kept.add(kept_id)`:
firsts = [min(str(d) for d in source_returns[k].index) for k in source_ids] + [
    min(str(d) for d in kept_series.index)
]
for i, k in enumerate(source_ids):
    native = source_native_by_key.get(k)  # saved from the ki_rows loop instead of a bool
    if native is None or not native.unpriced_days:
        continue
    window = _stitch_owned_window(firsts, i)
    owned_unpriced = [d for d in native.unpriced_days if _owns_day(window, d)]
    # events = the joined series' own days, so a boundary hole (source's last owned
    # day -> next member's first day) is still caught
    events = {str(d) for d in stitched[0].index} | {f.utc_day_iso for f in stitched[1]}
    events |= set(dropped_pnl_by_key.get(kept_id, {}))  # the stitched dropped-day P&L
    if owned_unpriced and hole_segment_ends(events, owned_unpriced):
        stitch_source_hole_keys.add(k)
```

Acceptance:

- **(a)** A key-B hole on `_iso(11)` (a day key-B does not own) leaves `degrade_reasons` and the curve equal to the base.
- **(b)** A key-B hole on a day it owns, between two owned events, still refuses as today's `test_a_joined_stitch_source_with_an_interior_hole_blocks_the_book` does.
- **(c)** Optionally, a boundary hole between key-B's last owned day and key-M's first day still refuses.

## Warnings

### WR-01 (MEDIUM): A malformed or non-positive native field on a departed or stitch-source row refuses the whole book permanently. On a counted key, the same field leaves out one key

**File:** `analytics-service/services/job_worker.py:20346` (departed), `:20381` (stitch source), `:20536-20537` (handler); writers at `:5911` and `:6128`

**Issue:** Both new `read_native_key_inputs` calls are deliberately left unwrapped, so any `ValueError`, `TypeError` or `KeyError` reaches `_permanent_corrupt_input`. That handler persists an `INPUT_CORRUPT` refusal over the stored curve and ends the job `permanent`. The counted branch (`:20440-20457`) catches the same exception and leaves only that key out by name (`native_unpriced`).

The SUMMARY points to `read_writer_basis` as the precedent, but that reader only raises on a shape fault: one field without the other, a repeated day, a bad day. `read_native_key_inputs` also rejects semantic values the writers can store:

- A `segment_terminals` level that is not positive (`allocator_equity_compose.py:179-180`). Both writers store `float(levels_to_end.iloc[-1]) * end_close` (`job_worker.py:5911`, `:6128`) with no positivity or finiteness guard. A native NAV level of 0 on the day before a hole (an emptied coin account that is refunded later) is stored as `0.0`. Whether this has happened on PROD is not measured.
- A malformed `priced_through`, `unpriced_close_day` or `native_unit`. The departed branch never read these before this phase.
- A missing `utc_day_iso` or `level_usd`, which raises `KeyError`.

**Evidence (run):** The same `level_usd: 0.0` segment terminal on the departed fixture versus the counted control (`test_allocator_equity_departed.py` shapes) gives:

```
DEPARTED_LEVEL0 FAILED permanent derive_allocator_equity: corrupt persisted input — key_inputs segment_terminals: level is not a positive number
COUNTED_LEVEL0 DONE None
COUNTED_LEVEL0_BOOK [] True
```

This is a regression from HEAD, where the departed row composed. A departed key is never re-derived (`:19950-19956`), so its row is frozen. The owner's whole book stays a refusal until that key is deleted. The trigger is rare, but the impact is user-facing and the failure is permanent.

**Fix (requirement, placement traced by reading, not run):** Use a per-key disposition, never a whole-book refusal. That is what ROADMAP SC-3's "exactly like counted keys" asks for.

- **Departed.** Do NOT null the anchor inside the `ki_rows` loop. The WR-R2-02 comment (`:19947-19953`) records that deciding levellability after the D-09 rule let an unlevellable key "cover or bound" a levellable one, so its days "counted nowhere on a curve shown as ready". The departed branch is also "anchored by construction".
  - Validate the native fields in the `departed_anchored` pre-pass (`:19958-19974`) with `try: read_native_key_inputs(payload) except (ValueError, TypeError, KeyError)`.
  - On failure, do not add the key to `departed_anchored`, and record `departed_null_anchor_reasons[k] = "native_unpriced"`.
  - The existing rule then lists it in `departed_unavailable` (`:19997-20001`): left out under a benign flag, before D-09 runs. Log the class name and field only.
- **Stitch source.** Catch the same three exceptions and add the key to `stitch_source_hole_candidates`. The joined account then blocks as `key_inputs_mismatch`, which names the cause, rather than being refused as corrupt.

Update the two T-268-11 arms to match. Separately, consider a `> 0` guard in the two writers so they never store a level the reader rejects. That is the root cause, but it is outside this diff.

### WR-02 (MEDIUM): When the chart renders, the withheld band's reason and cutoff day cannot be seen. Short withheld spans look the same as "No data"

**File:** `src/app/(dashboard)/allocations/widgets/lib/chart-gaps.tsx:120-138`, `src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx:200-205`

**Issue:** CONTEXT recommended "a closed gap kind and its own band title" as the way to name a withheld span. That band title is the decided mechanism, and it is not perceivable. The only place the explanation appears, "OKX cash balances read on these days counted open profit twice", is the band's SVG `<title>`. That `<title>` sits inside `<g pointerEvents="none">` (`chart-gaps.tsx:125`), so hovering never targets it and no tooltip shows (read from the SVG/DOM semantics, not checked in a browser). The chart wrapper is `role="img"` with a fixed `aria-label` (`AllocationOverTime.tsx:204`), so assistive technology does not read the children either.

When points exist, which is the normal PROD case because every OKX key has post-fix days, the visible signal is a hatch identical to "No data". A band of 5 days or more adds the label "Nd — withheld". A band of 4 days or fewer has no label, so it cannot be told apart from a plain gap. The cutoff day and the reason appear only in the empty-points card.

DESIGN.md Voice says "State limitations with the threshold attached. Don't hide a gap — name it and give the number." The tests assert the `<title>` text, which passes in jsdom but is not what a user perceives. The "No data" title has the same pointer-events limit; that part is pre-existing.

**Fix (minimal):** When `points.length > 0` and any gap is `withheld_okx_cash_open_profit`, render the same caption below the chart. Reuse the empty-card sentence with the count and `formatDay(OKX_CASH_DOUBLE_COUNT_LAST_DAY)`. Assert it with `getByText` in the "points present + a withheld span" arm.

## Info

### IN-01 (INFO): A departed key with a hole and no stored terminal now blocks the book for good. Before this phase it composed

**File:** `analytics-service/services/job_worker.py:20346-20351`; compose `allocator_equity_compose.py:766-790`

**Issue:** The writer deliberately stores holes without terminals: the timed-flow withhold at `job_worker.py:10756-10769` and the `continue` at `:5909`/`:6126`. A departed key in that state now raises blocking `key_inputs_mismatch` on a row nothing rewrites. Run: `DEPARTED_NOTERM_BOOK ['classified_rotation', 'key_inputs_mismatch', 'window_truncated'] False` versus `DEPARTED_NOFIELDS_BOOK ... True`.

This matches the decision "exactly like counted keys", and the old unsplit roll was the defect. Record the permanence in the SUMMARY so it is a known consequence, not a surprise.

### IN-02 (LOW): `writer_basis_empty` counts keys the no-history rule removes from the book

**File:** `analytics-service/services/job_worker.py:20720-20726`, `:21095-21118`

**Issue:** `empty_nonstitched_keys` is built before the no-history rule. That rule pops `withheld_by_key` and `stamp_mismatch_days_by_key` for removed keys ("must not block it") but never `empty_basis_keys`. A failing key with inputs and no returns is therefore counted in `writer_basis_empty_keys` and logged as composing "on the legacy roll", even though it is not composed at all. The flag is non-blocking and counts only. Fix: subtract the keys the rule drops.

### IN-03 (LOW): The new warning says removing the source key is "the only exit", which is wrong

**File:** `analytics-service/services/job_worker.py:21177-21182`

**Issue:** Traced by reading, not run. If the source key starts working again, it becomes the kept key (it has the earliest working first day, `:19920-19930`), and its hole is then split as a counted key's. If it is disconnected, it leaves `eligible_ids`, so the group has fewer than two members and no stitch, and it takes the departed path, which now splits holes. Deleting it is the one exit that drops its early history.

So the CR-01 block is not strictly permanent, but nothing tells the owner which key causes it: the payload and the log give counts only. Reword the warning, or drop the clause.

### IN-04 (LOW): The empty-points withheld card drops the plain-gap days

**File:** `src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx:142-156`

**Issue:** When the window holds both withheld and plain zero-gross gaps, the card counts only the withheld days and does not mention the others. This is minor and the copy stays true.

### IN-05 (LOW): Copy nits against DESIGN.md

**File:** `src/app/(dashboard)/allocations/widgets/lib/chart-gaps.tsx:122`, `AllocationOverTime.tsx:152`

**Issue:** A 1-day band's title reads "(1 days)". This existed before for "No data", and the new title copies it. The caption "so those days are not shown as measured" is passive, while DESIGN.md asks for active voice ("We validate every row"). A possible rewrite: "…counted open profit twice, so we do not show those days as measured."

### IN-06 (LOW): The census `pinnedBy` check accepts any test that contains the literal day

**File:** `src/__tests__/holdings-history-reader-census.test.ts:443-457`

**Issue:** A pinning test passes if it contains `2026-10-28` anywhere, even in a comment, so the check proves a file exists, not behaviour. This is acknowledged in "WHAT THIS CENSUS DOES NOT PROVE". The real proof is the behaviour arms, which I confirmed pass. Other limits the census states itself: readers reached through a variable table name, through `.rpc()` into SQL not carried into `supabase/schema/functions`, or through views.

### IN-07 (INFO): The census calls `_resolve_unit_switch` "presents nothing", but its output feeds a presented derive

**File:** `src/__tests__/holdings-history-reader-census.test.ts:193-199`; `analytics-service/services/job_worker.py:7201-7319`

**Issue:** That read takes pre-fix OKX USDT `value_usd` into the coin shares that pick the switch, which then drives the switched key's whole-history USD series. This is a recorded non-change (RESEARCH A4, unmeasured), not a defect of this diff. The class reason should say "feeds the switch decision" rather than "presents nothing".

### IN-08 (INFO): Withholding whole days also hides OKX cash rows that were never doubled

**File:** `src/lib/portfolio-exposure.ts:386-392`, `:497`

**Issue:** CONTEXT measured 301 pre-fix OKX cash rows, of which 199 have a same-day derivative row. The other 102 most likely had `upl = 0`, so `eq == cashBal`, and they are withheld anyway. Founder-ruled ("Withhold") and conservative, so no change is needed. The cutoff's deploy-instant assumption is also recorded in `okx-cash-cutoff.ts`.

## Fixes applied

Fixer round 1, scope CR-01, WR-01, WR-02. IN-01 to IN-08 were not touched.

### CR-01: fixed in `4955cc114`

`analytics-service/services/job_worker.py`: the stitch loop now judges a source's unpriced days only inside the days that source owns (`_stitch_owned_window`, `_owns_day`), against the joined series' own events (returns, flows, dropped-day P&L). The reworded warning also fixes IN-03.

- RED (new arm against the unfixed tree, `test_a_stitch_source_hole_on_a_day_its_successor_owns_does_not_block`): `assert ['key_inputs_mismatch'] == []`.
- Neuter (joined events cut back to owned days only, arm `test_a_stitch_source_hole_on_its_last_owned_day_still_blocks`): `FAILED`, `1 failed, 9 passed`. Restored from a byte backup and checked with `cmp`.
- GREEN: `-k "hole or stitch_source"` gave `13 passed, 160 deselected`; the allocator-equity set gave `532 passed`; mypy 2.4.0 strict at CI's command gave `Success: no issues found in 151 source files`.

### WR-01: fixed in `98259fa03`

`analytics-service/services/job_worker.py`:

- A stitch source whose native field cannot be read (`ValueError`, `TypeError`, `KeyError`) goes into `source_native_unreadable`. The stitch loop adds it to `stitch_source_hole_keys` for joined accounts only. The book is blocked as `key_inputs_mismatch` and the job ends DONE.
- A departed key whose native field cannot be read is left out of `departed_anchored` in the pre-pass, under the existing `native_unpriced` token. It lands in `departed_unavailable` before the D-09 rule, and the book carries `departed_history_unavailable`.
- Logs carry counts only.

Tests: the two old "disposes the job as corrupt input" tests are replaced by 3-case parametrized arms (non-ISO day, non-positive level, terminal missing its level), one set per branch. This is a deliberate change of the pinned behaviour, from permanent refusal of the whole book to naming the key.

- RED (re-measured at HEAD `1970ea551`, before the code change), all 6 new arms:
  - Stitch source: `AssertionError: (<DispatchOutcome.FAILED: 'failed'>, 'derive_allocator_equity: corrupt persisted input — key_inputs unpriced_days: not an ISO day')`. The other two cases report the `segment_terminals: level is not a positive number` and `'level_usd'` variants.
  - Departed key: `AssertionError: ('permanent', 'derive_allocator_equity: corrupt persisted input — key_inputs unpriced_days: not an ISO day')`, with the same two variants.
- GREEN: the allocator-equity set (writer_basis, departed, native_unpriced, no_capital_exit, derive_allocator_equity_job) gave `536 passed, 3 warnings`; mypy 2.4.0 strict gave `Success: no issues found in 151 source files`; `vitest run src/__tests__/holdings-history-reader-census.test.ts` gave `13 passed`.
- The `key-R` log assertion needed no loosening.

### WR-02: fixed in `fe1b6b549`, merged at `1970ea551`

`AllocationOverTime.tsx` and `AllocationOverTime.test.tsx` only: a visible withheld caption under the allocation chart.

- The RED line belongs to the fixer of that commit and was not re-measured here.
- GREEN: `vitest run .../allocation/AllocationOverTime.test.tsx` gave `23 passed (23)`.

---

_Reviewed: 2026-12-07T20:57:37Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 2

**Reviewed:** 2026-12-07T22:17:41Z
**Depth:** deep
**Scope:** the fix diff `git diff eacbaf140..HEAD -- . ':!.planning'` (5 files: `job_worker.py`, `test_allocator_equity_departed.py`, `test_allocator_equity_writer_basis.py`, `AllocationOverTime.tsx`, `AllocationOverTime.test.tsx`). I also re-scanned the full phase diff `5633b72da..HEAD` (the 18 files listed in the frontmatter) for anything new at MEDIUM or above.
**Status:** issues_found. 1 MEDIUM, 3 LOW, 2 INFO.

Severity mapping is the same as round 1: MEDIUM maps to `warning`, and LOW and INFO map to `info`. The frontmatter counts are round 2's, and the round-1 counts are kept under `round_1_findings`.

### Round-2 summary

**Verdict on the three round-1 findings:**

- **CR-01: resolved.** The stitch loop now takes each source's unpriced days only inside its `_stitch_owned_window`, and judges them against the joined series' own events: the stitched return days, the owned flows and the stitched dropped-day P&L. The index into `_link_firsts` follows the `stitch_links` order (sources first, then the kept key), which is the order `stitch_shared_account` uses. The check runs only after `stitched_kept.add`, so a truncated account never reaches it. The old post-loop narrowing is gone, and nothing else read `stitch_source_hole_candidates`. IN-03's wording is fixed as well: the new warning names "works again or leaves the account", which matches the exits traced in round 1.
- **WR-01: resolved for the book, with one regression in its TypeScript twin (R2-WR-01).** The departed pre-pass now runs `read_native_key_inputs` before `departed_anchored.add`. A key whose fields cannot be read stays out of `departed_anchored`, so `departed_history_inclusion` sees it as `anchored: False`, and it lands in `departed_unavailable` before the D-09 rule runs. That is the WR-R2-02 placement. The compose branch's unwrapped read is safe: only keys in `departed_end_by_key` reach it, and that set is a subset of `departed_anchored`. On a stitch source, the `except` does not `continue`, so `read_writer_basis` and `empty_basis_keys` still run for that source. The DEBT-08 partly-empty pin (`test_a_partly_empty_stitched_account_keeps_todays_blocking_refusal`) is therefore untouched, and it passes.
- **WR-02: resolved.** The caption renders whenever `withheldDays > 0` and points exist, including a 1-day band. `formatDay` reads UTC (`getUTCMonth`/`getUTCDate`), so the asserted "Oct 28, 2026" does not depend on the runner's timezone.

**Interactions checked:**

- **D-09 (run).** In a scratch arm, an unreadable departed key-A (non-positive terminal level) shares `acct-9` with a good departed key-B, the same shape as `test_an_unanchored_departed_key_does_not_zero_the_key_it_would_have_covered`. Result: `OUTCOME DONE None`, `departed_history_unavailable_no_anchor_keys: 1`, `B_DAYS_COUNTED True`, `is_trustworthy True`. Key-A neither covers nor bounds key-B in the book.
- **No-capital rule (by reading).** Its candidates come only from the counted branch, and its revert snapshot (`no_capital_stored`) covers neither `departed_null_anchor_reasons` nor the stitch sets. The fix writes only those, so the two cannot interfere.
- **Stitch loop (by reading).** `dropped_pnl_by_key[kept_id]` is assigned earlier in the same iteration, so the new read cannot raise `KeyError`. Every member series is non-empty past `stitched is None`, so `min()` cannot raise.
- **Logs.** The only new log text is the reworded stitch warning, which carries one count. The departed pre-pass logs nothing itself. Its key reaches the existing `departed_history_unavailable` warning as a count under a token. All six new arms assert that no stored value or key id appears in the logs.

**Can the tests fail? Neuters run on an exported copy (`git archive HEAD analytics-service`), never on the worktree:**

| Neuter | Result |
|---|---|
| Drop the `_owns_day` filter | 3 failed: `..._hole_on_a_day_its_successor_owns_does_not_block`, plus both `..._hole_outside_its_events_does_not_block` cases |
| Cut the joined events back to owned days only | 2 failed: `..._hole_on_its_last_owned_day_still_blocks` and `test_a_joined_stitch_source_with_an_interior_hole_blocks_the_book` |
| Replace `if _k in source_native_unreadable` with `if False` | 3 of 3 `..._unreadable_native_field_blocks_the_book_by_name` cases failed |
| Remove the departed pre-pass `try` | 3 of 3 `..._unreadable_native_field_is_left_out_by_name` cases failed |

WR-02's RED rests on reading only. Without the caption, `getByText` throws. A caption rendered when `withheldDays` is 0 would print "0 days … withheld." and fail the plain-gap arm.

**Green at HEAD `c8c3ad69c`:**

- `pytest tests/test_allocator_equity_departed.py tests/test_allocator_equity_writer_basis.py` gave `305 passed`.
- `vitest run src/app/(dashboard)/allocations/widgets src/lib/departed-history.test.ts` gave `53 files, 560 tests passed`.

**Full-diff re-scan.** I found nothing new at MEDIUM or above outside the fix diff. The round-1 "clean" readings of DEBT-01, DEBT-08, DEBT-13 and the census still hold: the fix commits touch none of those code paths.

Necessity: `necessity-review.md` was read in round 1. No round-2 finding qualifies.

### Round-2 Warnings

#### R2-WR-01 (MEDIUM): The departed-key card's TypeScript twin still calls an unreadable key anchored. Its card and its siblings' cards contradict the book

**File:** `src/lib/departed-history.ts:381-389` (`departedAnchorOf`), `src/components/exchanges/AllocatorExchangeManager.tsx:810,879`. Python side: `analytics-service/services/job_worker.py:19969-19977` (pre-pass) and `:19987-19991` (the comment that claims the overview reads the same inputs).

**Issue:** WR-01 changed what "anchored" means in the derive. A departed row with a finite `anchor_usd` but a native field `read_native_key_inputs` rejects is now NOT anchored. `departedAnchorOf` still returns `{ state: "anchored" }` on `anchor_usd` alone. The Exchanges manager feeds that into `departedHistoryInclusion` as `anchored` and into `departedHistoryCard`. The two sides now disagree, in two ways:

1. **The key's own card.** It reads "History included until …" with a live switch. The derive leaves the key out under `departed_history_unavailable`. `departedHistoryCard`'s own contract is broken: a key the derive leaves out "names that cause instead of inviting a change that cannot take effect".
2. **Same-account siblings.** In TypeScript the key still covers and bounds the siblings. That is the WR-R2-02 defect class, now in the overview only.

**Evidence (run, scratch):** I called `departed_history_inclusion`, which `departed_history_inclusion.json` pins byte-for-byte to the TS rule, on the key-A/key-B shape above:

```
A_ANCHORED False A included=True until='2026-06-15'  B included=True until='2026-06-10' reason='distinct_account'
A_ANCHORED True  A included=True until='2026-06-15'  B included=False until=None reason='same_account_as_earlier_key'
```

The book is the first line, because the derive passes `anchored: False`. The Exchanges page computes the second line, because `departedAnchorOf` says anchored. So key-B's card says an earlier key read its days while the book counts key-B on every one of them. Key-A's card says included while the book leaves key-A out. The shared fixture takes `anchored` as an input, so the parity test stays green. Nothing pins how `anchored` is derived.

**Severity bar:** MEDIUM, because it is a user-facing false statement about what the book holds, in the same class as WR-R2-02, which this repo fixed. It is not HIGH: the book itself is correct, and the trigger is rare (a malformed or non-positive native field on a departed row; round 1 traced one path through the writers' unguarded `level_usd` at `job_worker.py:5911`/`:6128`). `marksIncludedKeys` (`queries.ts:3934`) passes no `anchored` and fails closed on the flag, so it is not affected.

**Fix:** Make both sides derive "anchored" from the same validation, and give the cause its own token.

- **Python:** stamp a distinct reason in the pre-pass, for example `departed_null_anchor_reasons[k] = "native_fields_unreadable"`, not `native_unpriced`. `native_unpriced`'s card sentence ("no BTC close is stored for this account's last day") names the wrong cause, and so does the log's "whose last balance read gave no anchor".
- **TypeScript:** in `departedAnchorOf`, return `{ state: "unusable", reason: "native_fields_unreadable" }` when the row's native fields fail the same checks `read_native_key_inputs` makes:
  - `native_unit` is null or a non-empty string;
  - `unpriced_days` is a list of strict ISO days;
  - each `segment_terminals` row has a strict ISO `utc_day_iso` and a finite, non-boolean, positive numeric `level_usd`, with no repeated day;
  - `priced_through` and `unpriced_close_day` are null or strict ISO days.
- Add an `unavailableSentence` case for the new token.
- Pin the parity with one fixture that both suites read. It should hold the three malformed cases the new Python arms use, plus one readable control, and assert Python's pre-pass verdict equals `departedAnchorOf`'s.
- Correct the comment at `job_worker.py:19987-19991`.

### Round-2 Info (LOW and INFO, not actionable this round)

#### R2-IN-01 (LOW): An unreadable departed key is counted and logged as a failed balance read

**File:** `analytics-service/services/job_worker.py:19976`, `:21050-21080`

**Issue:** The key has a saved anchor, but it is counted in `departed_history_unavailable_no_anchor_keys`, and the warning says "1 whose last balance read gave no anchor (native_unpriced=1)". Both are false for this key. The departed test pins the miscount (`..._no_anchor_keys == 1`). R2-WR-01's distinct token fixes the token. The "no anchor" bucket wording needs its own line.

#### R2-IN-02 (LOW): An unreadable stitch source blocks even when all its holes sit outside the days it owns

**File:** `analytics-service/services/job_worker.py:20395-20398`, `:20707-20710`

**Issue:** `read_native_key_inputs` raises for the whole row, so a bad `segment_terminals` level blocks the joined book even when every `unpriced_days` entry falls outside the source's owned window. That is the CR-01 false positive, kept for the unreadable subcase. A stitch source's terminals are never used, because a joined series is not split at a source's hole. The block is reported and not permanent. Reading `unpriced_days` on its own, through `_strict_iso_day`, would narrow it.

#### R2-IN-03 (LOW): The caption hedges where the card and the band title do not

**File:** `src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx:155` and `:270`; `chart-gaps.tsx:122`

**Issue:** The new caption says OKX cash balances "may have counted open profit twice". The empty-points card and the band `<title>` state it flatly: "counted open profit twice". The hedge is more accurate (IN-08: about 102 of 301 rows were likely never doubled). Pick one wording for all three. The caption also keeps IN-05's passive "is not shown as measured".

#### R2-IN-04 (INFO): The counted branch still turns a `KeyError` into a whole-book refusal

**File:** `analytics-service/services/job_worker.py:20450-20452`

**Issue:** The counted branch catches `(ValueError, TypeError)` only. A counted key whose terminal lacks `level_usd` still escapes to `_permanent_corrupt_input`, while the departed and stitch branches now leave that same row out by name. This predates the phase. It is not permanent, because the writer rewrites a counted key's row on its next derive. It is recorded for consistency only.

#### R2-IN-05 (INFO): No arm pins that an unreadable source on a truncated account does not block

**File:** `analytics-service/tests/test_allocator_equity_writer_basis.py` (WR-01 arms)

**Issue:** Correct by reading: the `source_native_unreadable` check runs only inside the joined branch, after `stitched is None`. But if a later edit moved it back to the pre-loop, nothing would go red.

---

_Round 2 reviewed: 2026-12-07T22:17:41Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 2 fixes applied

Fixer round 2, scope: R2-WR-01 and the three MEDIUM silent-failure findings (SFH-R2 M1, M2, M3). R2-IN-01 to R2-IN-05 were not touched, except that R2-IN-01's miscount is gone as a consequence of R2-WR-01's own bucket.

| Finding | Commit | RED | GREEN |
|---|---|---|---|
| R2-WR-01 (card and book disagree) | `03260dbac` | Python, 3 malformed cases of both new arms on the unfixed tree: `KeyError: 'departed_history_unavailable_unreadable_keys'` (`6 failed, 7 passed`; the readable control passes on both sides, as it must). TypeScript, same fixture: `AssertionError: expected { state: 'anchored' } to deeply equal { state: 'unusable', ... }` for the three malformed cases, plus the card-sentence arm (`Tests  4 failed | 57 passed (61)`). | `test_allocator_equity_departed.py`: `134 passed`. `vitest run src/lib/departed-history.test.ts src/components/exchanges src/__tests__/copy-census.test.ts src/__tests__/holdings-history-reader-census.test.ts`: `11 files, 382 tests passed`. `npm run typecheck` clean, `npm run lint` exit 0. |
| SFH-R2 M1 (departed site) | `03260dbac` | Same arm: no `cannot be read` log record existed. | Same run. One record per case, `(ValueError: ...)` or `(KeyError: ...)`, no key id, allocator id or stored value. |
| SFH-R2 M2 (mislabelled as a failed balance read) | `03260dbac` | Same arm: the key was counted in `departed_history_unavailable_no_anchor_keys` under `native_unpriced`. | The key carries `native_fields_unreadable`, is counted in `departed_history_unavailable_unreadable_keys` (new), and the warning reads `0 whose last balance read gave no anchor ... 1 whose saved inputs could not be read`. |
| SFH-R2 M1 (stitch site) and M3 | `05e7934ff` | On the unfixed tree, 4 arms: `KeyError: 'stitch_source_unreadable_keys'` (3 unreadable cases) and `assert 'derives again' in "... lasts until that key works again or leaves the account"` (the proven-hole arm). | `test_allocator_equity_writer_basis.py`: `175 passed`. Neuter (`or bool(stitch_source_unreadable_keys)` replaced by `or False`, restored by `cp` from a byte backup and checked with `cmp`): `assert 'key_inputs_mismatch' in []`, `3 failed`. |

Whole set after both commits: `test_allocator_equity_writer_basis.py`, `_departed.py`, `_native_unpriced.py`, `_no_capital_exit.py`, `test_derive_allocator_equity_job.py` gave `540 passed, 3 warnings`. mypy 2.4.0 strict at CI's command: `Success: no issues found in 151 source files`.

Notes for the next reader:

- **The shared fixture.** `analytics-service/tests/fixtures/departed_anchor_payloads.json` holds the three malformed rows plus one readable control. The Python arm drives the derive and reads the new bucket. The TypeScript arm calls `departedAnchorOf`. Both read the one file. It is a new file and not a case in `departed_history_inclusion.json`, because the SQL census replays that file's cases against a different input (`anchored` as a given).
- **No closed set holds the reason.** `anchor_null_reason` tokens are not declared in `closed_sets.py` or `closed-sets.ts`; `departedAnchorOf` passes the stored token through and `unavailableSentence` switches on it with a default. The card sentence for `native_fields_unreadable` is the only place a new token needs naming.
- **What clears a stitch-source block.** The finding said a stitch source's row is never rewritten. By reading, a stitch source is an ELIGIBLE (live, not departed) member of a shared account, and `derive_broker_dailies` writes `key_inputs:<id>` whole on that key's each derive, so the row changes when that key next derives, and is frozen while it does not (a source in an error state, for instance). The two warnings now say exactly that: the block lasts until a derive stores a row with no such stretch in the days the source owns (or a readable row), or the key leaves the account. They no longer say the key "works again". A DEPARTED key's row, by contrast, really is never rewritten, and the departed card sentence says nothing about it clearing.
- **Not done.** R2-IN-02 (an unreadable source blocks even when every hole sits outside its owned window), R2-IN-04 (the counted branch still turns a `KeyError` into a whole-book refusal) and R2-IN-05 (no arm for an unreadable source on a truncated account) are LOW or INFO and were left alone by instruction.

## Round 3

**Reviewed:** 2026-12-09T16:02:35Z
**Depth:** deep
**Scope:** the round-2 fix diff `git diff e53fa5229..HEAD -- . ':!.planning'`. It covers 6 files: `job_worker.py`, `tests/fixtures/departed_anchor_payloads.json` (new), `test_allocator_equity_departed.py`, `test_allocator_equity_writer_basis.py`, `src/lib/departed-history.ts` and `src/lib/departed-history.test.ts`. I also re-scanned the full phase diff `5633b72da..HEAD`. `git diff c8c3ad69c..e53fa5229 -- . ':!.planning'` is empty, so the only source change since round 2's re-scan is the fix diff above.
**Status:** issues_found. 0 HIGH, 0 MEDIUM, 3 LOW, 2 INFO. Nothing is actionable this round.

Severity mapping is the same as rounds 1 and 2. The frontmatter counts are round 3's. Round 2's counts are kept under `round_2_findings`.

### Round-3 summary

**Verdict on the four round-2 findings:**

- **R2-WR-01: resolved.**
  - The departed pre-pass stamps `native_fields_unreadable` (`job_worker.py:19985`).
  - `departedAnchorOf` returns `{ state: "unusable", reason: "native_fields_unreadable" }` for a finite anchor whose native fields fail `nativeFieldsReadable` (`departed-history.ts:438-441`). The Exchanges manager feeds that into `anchored` (`AllocatorExchangeManager.tsx:810`), so the key no longer covers or bounds its same-account siblings in the overview, which matches the derive.
  - The card takes the `anchor.state !== "anchored"` branch and shows the new sentence with the switch disabled. The manager selects the whole `payload` (`kind,payload`), so the native fields really reach the mirror and the fix is not a no-op in production.
- **SFH-R2 M1: resolved.**
  - Both `except` blocks log `type(exc).__name__` and the message.
  - I collected every distinct message `read_native_key_inputs` raised over 8,000 fuzzed payloads, plus 12 planted ones carrying sentinel strings and amounts. That gave 21 distinct strings. Each names a field or is a stdlib type text, such as `'int' object is not subscriptable` or `KeyError: 'level_usd'`. None echoes a stored day, amount or sentinel (`LEAKS []`).
  - Neither new line logs a key id or the allocator id. The departed warning repeats on every derive for a frozen departed row. That is noise, not a leak.
- **SFH-R2 M2: resolved.** `null_anchor_counts.pop("native_fields_unreadable", 0)` takes the key out of the "no anchor" bucket. `departed_no_inputs_total` subtracts both totals, so the three buckets still sum to `departed_history_unavailable_keys`. `_SC7_KEYS` carries the new key, and `test_healthy_derive_writes_no_departed_count` loops over `_SC7_KEYS` to assert that each one is absent. Nothing in `src/` or the migrations reads these `inputs` keys (`git grep`), so no closed set breaks.
- **SFH-R2 M3: resolved, and the fixer's claim holds.** I checked it by reading:
  - **The upsert.** `run_derive_broker_dailies_job` writes `key_inputs:<id>` with a whole-payload upsert, `on_conflict="allocator_id,kind"` (`job_worker.py:12832-12844`).
  - **No gate skips a stitch source.** That function has no `account_share_kind`, `account_shared_with_api_key_id`, `SHARED_ACCOUNT_KINDS` or `counted_ids` gate anywhere in `:6678-12900`. The enqueue side has none either: I grepped the non-test enqueuers for those names and for a duplicate marker, and none filters on them. They are `routers/cron.py:1413`, the `sync_trades` follow-on (`job_worker.py:3769`), `routers/process_key.py`, `services/ingestion/long_fetch.py` and `scripts/phase35_backfill_enqueue.py`, which filters on eligibility only. A stitch source is an eligible member (`members = [row for row in group if row["id"] in eligible_ids]`), and `eligible_key_predicate` keeps an `error`-state key eligible. So a source in an error state really does keep a frozen row.
  - **The native fields are recomputed.** `unpriced_days` and `segment_terminals` come from `_usd_key` (`:10774`) or `_switched_key` (`:11603`). Both are computed from this derive's closes, by their call sites: `_convert_native_key_to_usd(closes=_btc_closes, native_returns=returns, …)` at `:10708` and `_switched_key_usd(…, closes=closes)` at `:11548`. They are not carried from the stored `key_inputs` row. The `carried_unpriced` list at `:6568` belongs to the unit-switch record, not to `key_inputs`.

  The two new warnings therefore say what clears the block. The unreadable sources now have their own set, payload count and warning, and they still raise `KEY_INPUTS_MISMATCH` (`:21324`).

**Mirror parity (run).** I generated 8,000 adversarial payloads. Each carried `anchor_usd: 500` and a mix of these fields:
- bad and good ISO days, including `2026-02-30`, `0000-01-01`, a trailing newline and full-width digits;
- non-list values that are falsy and truthy in Python;
- non-dict terminal rows, boolean, string, zero and negative levels, and duplicate days;
- malformed `native_unit`, `priced_through` and `unpriced_close_day`.

I ran each payload through `read_native_key_inputs` and through `departedAnchorOf`. Result: `py { bad: 7047, ok: 953 } ts { bad: 7047, ok: 953 }`, **0 diffs**, and no Python exception outside the caught tuple. The mirror is exact today. It is neither stricter nor looser, including `pyTruthy` on `0`, `""`, `{}` and `false`.

**Can the tests fail?**

- **Python.** I ran six neuters on an exported copy (`git archive HEAD analytics-service`), restoring from a byte backup checked with `filecmp`. Every one went RED:

  | Neuter | Result |
  |---|---|
  | Departed reason back to `native_unpriced` | 6 failed (both departed arms × 3 malformed cases) |
  | `unreadable_total = 0` (drop the pop) | 6 failed (the same arms) |
  | Departed cause log reworded | 3 failed |
  | Unreadable stitch source put back in `stitch_source_hole_keys` | 3 failed |
  | Stitch cause log reworded | 3 failed |
  | Proven-hole remedy back to "works again" | 1 failed (`test_a_joined_stitch_source_with_an_interior_hole_blocks_the_book`) |

- **TypeScript.** I ran single-check neuters of `nativeFieldsReadable` on scratch copies against the fixture's four cases. Removing the whole function goes RED, and so do the ISO-day check on `unpriced_days` and the positive-level check. Nine other checks can be removed with the fixture arm still green (R3-IN-01).

**Green at HEAD `d54fae0e7`:**
- `pytest tests/test_allocator_equity_departed.py tests/test_allocator_equity_writer_basis.py` gave `309 passed`.
- `vitest run src/lib/departed-history.test.ts src/components/exchanges src/__tests__/holdings-history-reader-census.test.ts src/__tests__/copy-census.test.ts` gave `11 files, 382 tests passed`.

**No regressions:**
- **D-09.** The derive still passes `anchored: False` for an unreadable key, and the overview now does the same. Both feed the same pinned rule.
- **DEBT-08.** The source branch still runs `read_writer_basis` and `empty_basis_keys` after the `except`, and the partly-empty pin passes in the 309.
- **The census.** `holdings-history-reader-census.test.ts` passes. No new reader of `allocator_holdings` was added.

**Card copy against DESIGN.md.** The new sentence keeps the siblings' pattern: a sentence-case declarative "History not available: <cause>, so <consequence>." It has two passive clauses (R3-IN-03). It hits nothing on the AI-Slop Ban: no marketing verb, no adjective standing in for a number, and no glyph.

**Full-diff re-scan.** Nothing new at MEDIUM or above. Round 1's clean readings of DEBT-01, DEBT-08, DEBT-13 and the census still hold, and so do round 2's interaction checks. The fix diff touches none of their code paths except the two `except` blocks and the count block reviewed above.

Necessity: `necessity-review.md` was read in round 1. No round-3 finding qualifies. `pyTruthy` and the `typeof level` check are both needed: the first for exact Python parity, the second for TypeScript narrowing.

### Round-3 Info (LOW and INFO, not actionable)

#### R3-IN-01 (LOW): The parity fixture pins 3 of the mirror's 12 reject paths

**File:** `analytics-service/tests/fixtures/departed_anchor_payloads.json`, `src/lib/departed-history.test.ts:264-276`, `src/lib/departed-history.ts:399-430`

**Issue:** The docstring promises "the same checks as `read_native_key_inputs` … in the same order, so a row it rejects is the row this rejects". The shared fixture exercises only three of those checks: a bad day in `unpriced_days`, a non-positive level, and a missing level. I removed one check at a time from a scratch copy, and these stayed green against the fixture arm:
- the `native_unit` type check;
- non-list `unpriced_days`;
- non-list `segment_terminals`;
- the terminal row shape;
- the `typeof level` check;
- the duplicate day;
- `priced_through`;
- `unpriced_close_day`;
- the calendar round-trip in `isStrictIsoDay`.

The fuzz shows the two sides agree today. Nothing in the repo keeps them agreeing. `toHaveLength(3)` also makes adding a case a test edit.

**Fix:** Add one malformed case per remaining branch to the fixture: `native_unit: ""`, `unpriced_days: "x"`, `segment_terminals: {}`, a non-dict row, a boolean level, a duplicate day, a bad `priced_through`, a bad `unpriced_close_day` and `2026-02-30`. Both suites pick them up unchanged. Drop the exact-count assertion, or assert `>= 3`.

#### R3-IN-02 (LOW): The stitch-source rationale still says the row is never rewritten

**File:** `analytics-service/services/job_worker.py:20402-20403`, `analytics-service/tests/test_allocator_equity_writer_basis.py:2479-2480`

**Issue:** The comment reads "a stitch source's row is never rewritten … would refuse the whole book for good". The test docstring reads "reads the native hole fields from a row nothing rewrites". Both contradict the corrected warnings at `job_worker.py:21233-21255` and the M3 trace above: the row is rewritten on that key's next derive. The block behaviour is right. Only the stated rationale is stale, and it is the same false premise M3 removed from the log.

**Fix:** Reword both to say the row changes only when that key derives again, so an unreadable field is reported and blocks by name rather than ending the job.

#### R3-IN-03 (LOW): The new card sentence is passive and names nothing that clears it

**File:** `src/lib/departed-history.ts:475-478`

**Issue:** "a day or an amount saved with this key's history could not be read, so its history cannot be measured from its last balance". It has two passive clauses, while DESIGN.md asks for active voice. It follows the `flow_drop` sibling's wording, so it matches the file's convention. A departed row is never rewritten, so the condition is permanent while the key stays departed, and the card does not say so.

**Fix (optional):** "History not available: we cannot read a day or an amount saved with this key's history, so we cannot measure its history from its last balance."

#### R3-IN-04 (INFO): The anchor gate in front of the mirror still differs between the two sides

**File:** `analytics-service/services/job_worker.py:19968`, `src/lib/departed-history.ts:438`

**Issue:** Python calls a departed row anchored when `anchor_usd is not None`. TypeScript requires a finite number. A string or boolean `anchor_usd` is "anchored" to the derive and `unusable` (default sentence) to the card. Neither line is in the fix diff, so this predates round 2. The new comment at `job_worker.py:19999-20003` ("applies the same checks to the same key_inputs row") reads wider than that. Writers store a Python float or `None`, so this is not reachable from this repo's writers.

#### R3-IN-05 (INFO): A JSON integer above float range escapes the caught tuple in Python

**File:** `analytics-service/services/allocator_equity_compose.py:179`

**Issue:** `float(level)` on an integer larger than about 1.8e308 raises `OverflowError`, which neither `except (ValueError, TypeError, KeyError)` catches. TypeScript parses the same text to `Infinity` and rejects it. A Python writer cannot produce such a value, because its floats cap below that, so this is not reachable today.

---

_Round 3 reviewed: 2026-12-09T16:02:35Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
