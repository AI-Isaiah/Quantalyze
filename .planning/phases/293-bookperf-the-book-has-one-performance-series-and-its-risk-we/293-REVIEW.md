---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
reviewed: 2026-12-21T19:41:25Z
depth: standard
files_reviewed: 10
files_reviewed_list:
  - analytics-service/services/allocator_equity_compose.py
  - analytics-service/tests/test_allocator_equity_contributions.py
  - analytics-service/tests/test_allocator_equity_writer_basis.py
  - src/__tests__/book-performance-literal-pin.test.ts
  - src/app/(dashboard)/allocations/lib/book-glance.test.ts
  - src/app/(dashboard)/allocations/lib/book-glance.ts
  - src/lib/book-asset-class.test.ts
  - src/lib/book-asset-class.ts
  - src/lib/book-performance.test.ts
  - src/lib/book-performance.ts
findings:
  critical: 0
  warning: 2
  info: 5
  total: 7
  necessity: 1
status: issues_found
---

# Phase 293: Code Review Report

**Reviewed:** 2026-12-21T19:41:25Z
**Depth:** standard
**Files Reviewed:** 10
**Status:** issues_found

## Summary

Scope: PR-A of Phase 293 (plans 01 to 03), diff `90cd312c..e22f9f07`. That covers the compose's `key_contributions` and `return_legs`, the TS readers `readKeyContributions` and `readReturnLegs`, the leg clock `bookAssetClass`, and the glance helper `bookGlanceFigures`. Plans 04 to 09 are unbuilt and gated, so nothing being unwired is a finding.

Verified at HEAD `e22f9f071`:

- **Stored `returns` and `curve` cannot move.**
  - The only changes inside `portfolio_returns` are a `day_terms` dict, filled on the same branch as `numer` and `denom`, and the `contributions.append` on the same branch as `rows.append`. Neither feeds back into `numer`, `denom`, `value` or any guard.
  - `test_the_contribution_fields_are_the_only_new_bytes` still hashes to `_FIELDLESS_STITCHED_SHA256` with the new fields set aside.
  - `pytest tests/test_allocator_equity_*.py`: 702 passed.
  - `mypy --strict services/allocator_equity_compose.py`: clean.
  - No code unpacks `PortfolioReturns` by position. Its only construction sites are `allocator_equity_compose.py:331,427`, and the new sixth field has a default.
- **The sum identity holds on every arm.**
  - The window is built from `owner_days`, which is index-aligned with `book_returns.rows`, and its `r` is the stored `r` (`stored_r[d]`).
  - Skipped (non-positive denominator), non-finite, all-excluded and undefined-return days emit neither a row nor a term.
  - Carried keys (r = 0) give a 0.0 term.
  - Joins have no prior level, so they give no term.
  - Hole segments fold through `parent.get(unit, unit)`.
  - The Carino identity `Σ_t k_t r_t = ln(1+R) = K·R` makes the linked sum equal `R` exactly, and `K > 0` for every finite `R > -1`.
  - The YTD start `"{last_year}-01-01"`, with `>=` on ISO strings, picks the same rows as `compute.ts`'s `ytdCutoff`: Dec 31 of the prior year, with a strict `>`.
  - `extractTrustworthyDerivedSeries` (`src/lib/queries.ts:4540-4556`) passes `payload.returns` through unchanged, so the TS factsheet compounds the same rows the contributions are linked over.
  - A mid-year book stores contributions while the glance's YTD is `—`. The UI-SPEC assigns that gate to the UI (OI-17), so it is not a finding here.
- **The refusal arm.** A day with `1 + r <= 0`, a non-finite day, an `expm1`/`fsum` overflow, or `1 + R <= 0` (reachable when `expm1` rounds to -1.0) gives `[]`. One counts-only warning is logged, and nothing else in the payload moves.
- **The leg roster** matches its docstring: owners with a prior-level term on any emitted day of the whole record, departed keys included, `#hole` units never named, and fell-back no-capital candidates excluded.
- **The TS readers** keep absent (`null`), empty or malformed (`[]`) and entries apart. `readReturnLegs` never filters by ownership. `bookAssetClass` reads an unknown or absent leg as crypto, including prototype keys such as `constructor`, through `typeof` and `assetClassForExchange`.
- **Logging is counts-only** on both sides. `report()` discarding the `captureToSentry` promise matches its siblings `readFailingKeyExits` and `readUnpricedNativeAccounts` in `src/lib/queries.ts`, so it is not a finding.
- **vitest:** the four TS files ran 49 tests, all passing.

Two MEDIUM findings:

1. The glance's `Max DD 12m` misses a loss on the first day of the trailing window. This is inherited from `windowView`, but it is a displayed risk figure, and no test can catch it.
2. The hole-segment arm the caller asked about is not really exercised. In the fixture the re-entered segment never contributes, so the fold across two contributing units of one key is untested.

The necessity rubric (`~/.claude/gsd-core/references/necessity-review.md`) was read and applied.

## Narrative Findings (AI reviewer)

## Warnings

### WR-01: `Max DD 12m` ignores a loss on the trailing window's first day (MEDIUM, money/risk figure)

**File:** `src/app/(dashboard)/allocations/lib/book-glance.ts:95-101`. The cause is in `src/lib/factsheet/compute.ts:133-134,550-558,606-613`, reached through `windowView` in `src/app/factsheet/[id]/v2/basis-context.ts:665-666`.

**Issue:**
- `bookGlanceFigures` takes the trailing-year drawdown as `windowView(payload, start, last).strategyMetrics.max_dd`.
- `windowView` slices the returns from `start` and re-runs `compute()`. `cumEq` starts at `c = 1` and stores `out[0] = 1 + r[start]`, and `drawdowns` sets its running peak from `eq[0]`. The window's opening capital (1.0, the level before the first return) is never a peak.
- So if the first day after `last − 365` has r = −0.20 and the rest of the window is flat, `maxDd12m` is `0`, not `−0.20`. More generally, any drawdown measured from the window's opening level is understated by the first day's loss.
- The whole record has the same convention (inception day), but there it is one day in the record's life. For a rolling 12-month window, the first day moves every day, and a real loss enters and leaves the reported figure as the window rolls.
- No arm in `book-glance.test.ts` can catch this. The hand literal at lines 76-93 puts its peak (+0.10 on 2025-07-10) inside the window, after its first day.
- The glance does equal the factsheet's own ranged figure for the same window, which was the "one series" intent. The defect is in the shared derive, so fixing only the glance would make the two disagree.

**Fix:** Decide the convention once, in the shared derive, not in the glance. Either:
- seed the geometric peak at the opening level for a windowed derive, for example `drawdowns([1, ...eq]).slice(1)` in the `windowView` path, or the equivalent `let peak = 1` when the slice does not start at inception; or
- record that "Max DD 12m excludes the window's first day" as an explicit founder-visible convention.

Either way, add an arm to `book-glance.test.ts` whose trailing window opens with the loss:

```ts
it("counts a loss on the trailing window's first day", () => {
  const payload = build(calendarSeries("2025-01-01", "2026-06-30", { "2025-07-01": -0.2 }));
  // the first trailing day is 2025-07-01 (> 2026-06-30 minus 365 days)
  expect(Math.abs(bookGlanceFigures(payload).maxDd12m as number)).toBeCloseTo(0.2, 12);
});
```

This moves a displayed figure on a book holding MT5 keys, so it falls under the same P-12 hold as plans 04 to 09.

### WR-02: The hole-segment arm never has the re-entered segment contribute, so folding two contributing units into one key is untested (MEDIUM, test intent on a money-figure arm)

**File:** `analytics-service/tests/test_allocator_equity_contributions.py:302-320` (`_hole_book`, `test_a_hole_segment_is_folded_into_its_key`) and `:504-507`. The code under test is `analytics-service/services/allocator_equity_compose.py:1281-1288` and `:1294-1295`.

**Issue:** In `_hole_book`, key B's last segment, unit `B`, has a single priced day, d5. That day is its join day, so it has no prior level and no term. I wrapped `portfolio_returns` on this fixture and printed `day_contributions`:

```
2026-06-07 (('A', ...), ('B#hole0', 0.007593975679835629))
2026-06-08 (('A', 0.01),)
2026-06-09 (('A', 0.01),)
2026-06-10 (('A', 0.01),)
```

So the only unit of B that ever contributes is `B#hole0`. The fold is exercised only as a rename (`B#hole0` to `B`). B's contribution is never the sum of terms from two contributing segments.

The following regressions would all stay green:
- dropping the terms of re-entry units (`j > 0`);
- folding by overwrite instead of append;
- keying the fold on `unit` for the last segment only.

The sum oracle cannot catch them, because the units that would be dropped contribute zero in this fixture. The test asserts ids, `return_legs` and the sum, but no per-key value for B. This is the "multi-segment" arm the phase brief singles out.

**Fix:** Give B's last segment at least two priced days with non-zero returns, for example `"B": _series([0.0, 0.02, 0.0, 0.03, 0.01], [d1, d2, d5, d6, d7])`, with `DAYS` extended and the hole on d3 and d4. Then assert:
1. `portfolio_returns(...).day_contributions` holds terms for both `B#hole0` and `B`.
2. `_assert_sums_to_the_stored_ytd(payload)`, which now bites, because the re-entered segment's terms are non-zero.
3. `_by_id(payload)["B"]` equals an independent Carino sum of B's two segments' per-day terms. Compute it in the test from the replayed levels, as the hand literal does, not from `_link_ytd_contributions`.

Run the PROOF-01 neuter once: `folded.setdefault(...).append(term)` changed to `folded[parent.get(unit, unit)] = [term]` must go RED.

**Status (re-review 2026-12-21, commits `53e7107d4..e008f403a`): RESOLVED.**
- **The neuter suggested above was wrong.** The per-day append→overwrite change is an equivalent mutant: it can never change the result. `B#hole0` rotates out at its terminal and has no level after it, and `B` starts after the hole, so no day carries terms from two units of one key. The sum across segments happens across days, in the linking, and the test now covers that.
- **What the new fixture gives B's re-entered segment.** `_hole_book` now has seven days. `B` has non-zero terms on d6 and d7, its join day d5 has none, and `B#hole0` has a term on d2.
- **The new test is independent of the compose.** `test_a_key_folded_from_two_contributing_segments_carries_both_in_its_contribution` rolls back the prior levels by hand from the anchors and terminals, builds each day's terms from them, and checks they match each stored `r` to 1e-12. It then writes out the Carino sum from the stored returns without calling `_link_ytd_contributions`, and asserts that B's stored value equals it (rel 1e-9) and differs from the pre-hole segment alone.
- **Neuter run by the reviewer, outside the tree.** I wrapped `portfolio_returns` to drop unit `B`'s terms. Both `test_a_hole_segment_is_folded_into_its_key` and the new test went RED. With it restored, the file passes (31 tests).
- **Nothing new at MEDIUM or above.** The diff touches only the test file and docs. Source is unchanged.

## Info

### IN-01: `KEY_CONTRIBUTION_ENTRY_KEYS` is pinned but the reader never uses it

**File:** `src/lib/book-performance.ts:29,69` and `src/__tests__/book-performance-literal-pin.test.ts:70-72`

**Issue:** `readKeyContributions` destructures the literals `api_key_id` and `contribution_ytd` (line 69). It does not read `KEY_CONTRIBUTION_ENTRY_KEYS`. The pin's "reader side" therefore checks a constant the reader does not use. A rename of the destructure is caught only by the tracer in `book-performance.test.ts:35-42`, not by the pin. Plan 03's truth ("a test … fails when either side is renamed") holds only through that other test.

**Fix:** Destructure through the constant, for example `const [ID, AMOUNT] = KEY_CONTRIBUTION_ENTRY_KEYS; const id = rec[ID]; const amount = rec[AMOUNT];`. Alternatively, drop the export and let the tracer be the reader-side pin.

### IN-02: A refused window can log `out_of_domain_days=0`

**File:** `analytics-service/services/allocator_equity_compose.py:467-470,1296-1303`

**Issue:** When the window is refused because `expm1`/`fsum` overflowed or `1 + R <= 0`, the helper returns `_LinkRefused(0)`. The warning then reads "left the linking domain (out_of_domain_days=0)": a refusal that reports zero offending days, which misleads whoever triages the log.

**Fix:** Carry the cause as a closed token beside the count (for example `_LinkRefused(out_of_domain_days, cause="compounded")`) and log `cause=%s`. That is still counts and tokens only.

### IN-03: The "every payload" claim excludes derive's refusal row

**File:** `analytics-service/services/allocator_equity_compose.py:720,732` (docstring) and `analytics-service/services/allocator_equity_derive.py:335-345`

**Issue:** The docstring and the header of `book-performance.ts` say both fields are "present on EVERY payload". The compose-refused record built in `allocator_equity_derive.py` carries neither field (nor `key_terminals`). The readers return `null` there anyway, through `is_trustworthy: false`, so no figure is affected. The contract wording still overstates.

**Fix:** Say "every payload `compose_allocator_equity` writes; a refusal row carries neither", or add `[]` for both to the refusal row.

### IN-04: The "cross-language hand literal" TS test does not read anything Python produced

**File:** `src/app/(dashboard)/allocations/lib/book-glance.test.ts:63-74`

**Issue:** The test checks that TS compounds 0.10 and 0.05 to 0.155, against the sum of two Python constants copied into the test. If the Python literal changed, or the compose drifted, this test would stay green. It pins TS compounding, not the cross-language agreement its title claims. The real Python-side pin is `test_hand_literal_two_day_link_is_exact`.

**Fix:** Rename it to what it proves (TS YTD compounding of the shared literal). If a true cross-language check is wanted, have one fixture file that both suites read.

### IN-05: Impossible-state guard: `not math.isfinite(total)` after `expm1(fsum(log1p(...)))`

**File:** `analytics-service/services/allocator_equity_compose.py:469`
**Category:** necessity

**Issue:** Before this point, `bad_days` guarantees every `r_t` is finite with `1 + r_t > 0`, so each `log1p(r_t)` is finite. `math.fsum` and `math.expm1` raise `OverflowError` on overflow rather than return `inf` (Python `math` docs), and lines 467-468 already catch that. So `total` cannot be non-finite at line 469. The `1.0 + total <= 0.0` half is needed: it is reachable when `expm1` rounds to -1.0.

**Fix:** Drop `not math.isfinite(total) or`, or keep it with a comment that it is belt-and-braces. Removing it is a scope call, not a defect fix.

---

_Reviewed: 2026-12-21T19:41:25Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## WR-01 routing (orchestrator, 2026-12-21)

Measured after the review: the Python metrics seed the running peak at the 1.0 baseline (`_max_drawdown_from_wealth` in `analytics-service/services/metrics.py`, `wealth.cummax().clip(lower=1.0)`), so they count a loss on a range's first day. The TypeScript `drawdowns` in `src/lib/factsheet/compute.ts` seeds the peak at `-Infinity`, so the first point becomes the peak. WR-01 is therefore a TypeScript-only divergence, not a house convention. It is not fixed in PR-A (#1565), because a fix moves displayed drawdowns on every factsheet range, MT5 books included (P-12). It is routed to plan 05 (PR-B, held), where the glance's trailing-year Max DD would show it; the fix is to seed the TS peak at the range's opening level, as Python does, with an arm whose window opens on the loss.

# Review of plans 04-09 (2026-12-23)

Reviewers: gsd-code-reviewer and silent-failure-hunter on each PR slice, read-only at fixed commits, then a re-review of each fix.

## PR-B (plans 04, 05, 06, 09), reviewed at ae6ff5636

| Id | Severity | Finding | Outcome |
|---|---|---|---|
| MD-01 | MEDIUM | The factsheet payload cache key did not move with the first-day drawdown rule, so a cached page could mix both rules for an hour | fixed `9c8e68b7d` (v35 to v40) |
| MD-02 | MEDIUM | MT5 series are calendar-filled, so 252 periods over 7 rows a week reads an all-MT5 Sharpe and volatility about 17% low | founder question; the same convention already governs stored MT5 strategy figures (155.2-RULINGS) |
| M1 | MEDIUM | Between Jan 1 and the first return of the year, the S2 Total printed last year's return under this year's day | fixed `9848988ed` |
| M2 | MEDIUM | The glance's YTD dash gave no reason | fixed `9848988ed` |
| M3 | MEDIUM | The caption printed a compute time while the series was withheld | fixed `9848988ed` |

Re-review: clean. LOW, not fixed: a day-one drawdown prints one date as peak and trough; the all-MT5 Sharpe gate falls back to 90 calendar days; the Contribution reader reports to Sentry on every read; `liveBaselineMetrics.drawdown` keeps the old seed and has no mounted reader; "for this year yet" is loose for a book that began mid-year. Exception to UI-SPEC S2 ("the Total equals the glance"): in the cross-year window of M1 the Total is a dash while the glance prints last year's figure, dated by its own stamp.

## PR-C (plans 07, 08), reviewed at f57a2d89e

| Id | Severity | Finding | Outcome |
|---|---|---|---|
| (orchestrator) | MEDIUM | A revoked key with capital and returns was told it has no daily returns; the one-strategy caption printed for an allocation of two | fixed `f57a2d89e` |
| HIGH-1 / MR-01 | HIGH | One key with a short history turned every risk contribution into 0.0% or 2-day noise | fixed `97fbe1324`: dash and reason below 10 shared days; a key with no capital no longer narrows the window |
| MR-02 | MEDIUM | One strategy with flat or one-day returns read 0.0% of the risk | fixed `97fbe1324` |
| MEDIUM-1 / MR-03 | MEDIUM | Capital unknown, two keys held, returns on one: shown as 100% of the capital | fixed `97fbe1324` |

The 10-day floor is the shipped `MIN_PAIRED_OBSERVATIONS` (Alpha/Beta). Its sentence is new copy for the founder to confirm.
